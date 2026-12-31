import fs from 'node:fs';
import path from 'node:path';
import { PKG_ROOT, findProjectsDir, getDefaultSysLib } from './bridge.mjs';
import { loadPacks, signalsOfPack, deriveVerifiedLevel } from './packs.mjs';
import { validateWiringTable, computeLayout } from './wiring.mjs';
import { SCH_BUILD_BODY, PCB_BUILD_BODY, PING_EDA_BODY } from './edaScripts.mjs';
import { runPcbVerification } from './pcbVerify.mjs';
import { evaluateAutoRoute } from './routeResult.mjs';

async function waitSessionBridgeReady(bridge, sid) { // @内部 等待无头会话的 eda 扩展通信桥就绪，避免长脚本被丢弃
  let lastErr = '';
  for (let i = 0; i < 15; i++) {
    try {
      const pong = await bridge.invoke({ sessionId: sid, scriptBody: PING_EDA_BODY, args: {}, timeoutMs: 15000 });
      if (pong && (pong.ok || pong.sys)) return true;
      lastErr = 'pong=' + JSON.stringify(pong).slice(0, 120);
    } catch (e) { lastErr = String(e.message || e).slice(0, 160); }
    await new Promise((r) => setTimeout(r, 2000));
  }
  throw new Error('EDA 会话通信桥预热超时: ' + lastErr);
}

export function parsePlanArg(a) {
  if (a.plan) {
    if (typeof a.plan === 'string') {
      const t = a.plan.trim();
      if (t.startsWith('{')) return JSON.parse(t);
      return JSON.parse(fs.readFileSync(a.plan, 'utf8'));
    }
    return a.plan;
  }
  if (a.planPath) return JSON.parse(fs.readFileSync(a.planPath, 'utf8'));
  throw new Error('请提供连线表：plan（JSON 对象或 JSON 字符串）或 planPath（连线表 JSON 文件路径）');
}

function findProjectDirOnDisk(projectsDir, projectName, projectUuid) {
  const direct = path.join(projectsDir, projectName);
  if (fs.existsSync(direct)) return direct;
  try {
    for (const d of fs.readdirSync(projectsDir)) {
      const full = path.join(projectsDir, d);
      if (!fs.statSync(full).isDirectory()) continue;
      for (const f of fs.readdirSync(full)) {
        if (f.endsWith('.eprj3')) {
          try {
            const meta = JSON.parse(fs.readFileSync(path.join(full, f), 'utf8'));
            const s = JSON.stringify(meta);
            if (s.includes(projectUuid) || d === projectName || f === projectName + '.eprj3') return full;
          } catch {}
          if (d === projectName) return full;
        }
      }
    }
  } catch {}
  return null;
}

export async function buildCarrierPcb(a, bridge) {
  const plan = parsePlanArg(a);
  if (a.sessionId) plan.sessionId = a.sessionId;
  const optsIn = { ...(plan.options || {}) };
  for (const k of ['autoRoute', 'silk', 'isolatedSession', 'keepSessionOpen', 'headless', 'allowUnverifiedPinout', 'allowProvisionalMechanics', 'verifyPcb', 'autoBridgeVias']) {
    if (a[k] !== undefined) optsIn[k] = a[k];
  }
  plan.options = optsIn;
  const extraDirs = a.packsDirs || [];
  const { byId } = loadPacks(extraDirs);
  const v = validateWiringTable(plan, byId);
  if (!v.ok) {
    return { ok: false, stage: 'validate', errors: v.errors, warnings: v.warnings, layoutChecks: v.layoutChecks || [], electricalChecks: v.electricalChecks || [], wiringChecks: v.wiringChecks || [], issues: v.issues || [], summary: v.summary, hint: '连线表未通过校验，未对嘉立创EDA做任何修改。请按 issues 的 path/code/options/hint 只改出错字段后重试（最多3轮），或先调 list_slot_packs / list_block_packs 核对货架。' };
  }
  const { opts, slotResolved } = v.resolved;
  const projectsDir = findProjectsDir(a.projectsDir || plan.projectsDir);
  const sysLib = a.sysLib || plan.sysLib || getDefaultSysLib();
  const layout = computeLayout(plan, slotResolved, opts);

  // Assign designators and schematic positions
  const usedDes = new Set();
  const placements = layout.placementsOut;
  for (const [i, p] of placements.entries()) {
    const sp = slotResolved.find((x) => x.index === p.slotIndex).plan;
    let des = sp.designators && sp.designators[p.subKey] ? sp.designators[p.subKey] : 'J' + (i + 1);
    if (usedDes.has(des)) throw new Error('位号重复: ' + des);
    usedDes.add(des);
    p.designator = des;
    p.schX = 1800 + (i % 5) * 1800;
    p.schY = 1200 + Math.floor(i / 5) * 900;
  }

  const desOf = (slotId, subKey) => placements.find((p) => p.slotId === slotId && p.subKey === subKey).designator;
  const wires = [];
  const expectedNets = [];
  const netSummaryForOut = [];
  for (const n of v.resolved.resolvedNets) {
    netSummaryForOut.push({ net: n.name, pinCount: n.pins.length });
    for (const rp of n.pins) {
      const designator = desOf(rp.slotId, rp.subKey);
      wires.push({ designator, pinNumber: rp.pinNumber, net: n.name });
      expectedNets.push({ designator, pinNumber: rp.pinNumber, net: n.name });
    }
  }

  const components = placements.map((p) => ({
    refKey: p.slotId + '#' + p.subKey,
    slotId: p.slotId,
    subKey: p.subKey,
    designator: p.designator,
    lcsc: p.lcsc,
    deviceUuid: p.deviceUuid,
    libraryUuid: p.libraryUuid,
    pinCount: p.pinCount,
    rotation: p.rotation || 0,
    schX: p.schX,
    schY: p.schY
  }));

  const friendly = plan.projectName;
  const internal = 'carrier_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7);
  let sid = null, ownedSession = false;
  try {
    if (plan.sessionId) {
      sid = await bridge.resolveSession({ sessionId: plan.sessionId });
    } else if (opts.isolatedSession !== false) {
      sid = await bridge.openSession({ headless: opts.headless !== false });
      ownedSession = true;
      await waitSessionBridgeReady(bridge, sid);
    } else {
      sid = await bridge.resolveSession({ preferTitle: friendly });
    }

    const schRes = await bridge.invoke({
      sessionId: sid,
      scriptBody: SCH_BUILD_BODY,
      args: { projectName: friendly, projectInternalName: internal, projectDesc: plan.description || '由 lceda-carrier-mcp 根据连线表自动生成', projectsDir, sysLib, components, wires },
      timeoutMs: 240000
    });

    const fixedBoard = plan.boardOutlineMm && plan.boardOutlineMm.widthMm && plan.boardOutlineMm.heightMm ? { widthMm: Number(plan.boardOutlineMm.widthMm), heightMm: Number(plan.boardOutlineMm.heightMm) } : null;

    const pcbRes = await bridge.invoke({
      sessionId: sid,
      scriptBody: PCB_BUILD_BODY,
      args: {
        projectUuid: schRes.projectUuid,
        schematicUuid: schRes.schematicUuid,
        pcbUuid: schRes.pcbUuid,
        placements,
        expectedCompCount: components.length,
        expectedNets,
        marginMm: layout.marginMm,
        fixedBoardMm: fixedBoard,
        silk: opts.silk !== false,
        autoRoute: opts.autoRoute !== false,
        wantScreenshot: opts.screenshot !== false,
        guardMarginMm: opts.guardMarginMm !== undefined ? Number(opts.guardMarginMm) : 1.5,
        frameAllFromSizeMm: opts.frameAllFromSizeMm === true,
        showBoardSizeSilk: opts.showBoardSizeSilk !== false
      },
      timeoutMs: 420000
    });

    let screenshotPath = opts.screenshotPath || a.screenshotPath || null;
    if (pcbRes.b64) {
      if (!screenshotPath) {
        const dir = path.join(PKG_ROOT, 'work', 'screenshots');
        fs.mkdirSync(dir, { recursive: true });
        screenshotPath = path.join(dir, friendly.replace(/[^\w一-龥-]/g, '_') + '-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8) + '.png');
      }
      fs.mkdirSync(path.dirname(screenshotPath), { recursive: true });
      fs.writeFileSync(screenshotPath, Buffer.from(pcbRes.b64, 'base64'));
    }

    const projectDir = findProjectDirOnDisk(projectsDir, friendly, schRes.projectUuid);
    let projectFile = null;
    if (projectDir && fs.existsSync(projectDir)) {
      const ep = fs.readdirSync(projectDir).find((f) => f.endsWith('.eprj3'));
      if (ep) projectFile = path.join(projectDir, ep);
    }

    const netOk = pcbRes.mismatches.length === 0 && pcbRes.netChecked === expectedNets.length;
    const autoRouteCheck = evaluateAutoRoute(pcbRes.autoRouting, { autoRouteEnabled: opts.autoRoute !== false });
    const arOk = autoRouteCheck.ok;
    const wantVerify = opts.verifyPcb !== false;
    const wantBridge = opts.autoBridgeVias !== undefined ? Boolean(opts.autoBridgeVias) : Boolean(wantVerify && opts.autoRoute !== false);
    let verification = null;
    if (wantVerify || wantBridge) { // @处理 自动布线完成后做 DRC/网表/铜皮几何核对，并按开关自动补过孔搭接子段
      try {
        verification = await runPcbVerification(bridge, sid, {
          pcbUuid: schRes.pcbUuid,
          pageUuid: schRes.pageUuid,
          schematicUuid: schRes.schematicUuid,
          verifyPcb: wantVerify,
          autoBridgeVias: wantBridge,
          powerDomains: plan.powerDomains || opts.powerDomains || null,
          // 丝印脚号核对期望表：按布局时的 padNames 生成（关丝印则传空表 = 跳过）
          silkExpect: opts.silk === false ? [] : placements.flatMap((p) => Object.entries(p.padNames || {})
            .filter(([, v]) => v !== null && v !== undefined && String(v).trim() !== '')
            .map(([num, label]) => ({ designator: p.designator, pinNumber: String(num), label: String(label) }))),
          silkMaxDistMm: Number(opts.pinLabelOffsetMm || 3.5) + 4.5 // @内部 标签离本行焊盘 3.5mm，留足斜向余量
        });
      } catch (e) {
        const msg = String(e && e.message || e);
        verification = { ok: false, error: msg, drcState: null, drcTotal: null, netlistMismatches: [], geometryShorts: [], geometryOpens: [], m3Violations: [], powerRailShorts: [], silkLabels: { ok: true, skipped: true, checked: 0, mismatches: [], missing: [], overPads: [] }, bridgedSegments: 0, warnings: ['布线后自动核对执行异常：' + msg] };
      }
    }
    const keepOpen = opts.keepSessionOpen === true;
    const warnings = [...v.warnings];
    if (pcbRes.outOfBoard && pcbRes.outOfBoard.length) warnings.push('有焊盘超出板框，请放大 boardOutlineMm 或缩小槽位间距: ' + pcbRes.outOfBoard.join(','));
    if (!pcbRes.b64 && opts.screenshot !== false) warnings.push('截图未生成（隐藏会话或无渲染画布时可能发生），工程与连线数据已正常保存');
    if (verification && Array.isArray(verification.warnings)) warnings.push(...verification.warnings);
    if (arOk === false) {
      warnings.push('自动布线未全部布通：' + (autoRouteCheck.reason || '未知原因') + (autoRouteCheck.failedNets.length ? '（未布通网络：' + autoRouteCheck.failedNets.slice(0, 20).join(', ') + (autoRouteCheck.failedNets.length > 20 ? ' 等' : '') + '）' : '') + '。autoRouting.success 仅代表流程走完，本次 ok=false，不能当作布线完成。');
    }

    return {
      ok: Boolean(netOk && (arOk === null || arOk === true) && (!verification || verification.ok)),
      stage: 'done',
      projectName: friendly,
      projectUuid: schRes.projectUuid,
      schematicUuid: schRes.schematicUuid,
      pcbUuid: schRes.pcbUuid,
      boardName: schRes.boardName,
      projectDir,
      projectFile,
      session: { sessionId: keepOpen || plan.sessionId ? sid : null, isolated: ownedSession, keptOpen: keepOpen, closedAfterBuild: ownedSession && !keepOpen },
      componentsPlaced: pcbRes.importedCount,
      wiresDrawnOnSchematic: schRes.wireCount,
      designators: placements.map((p) => ({ slotId: p.slotId, subKey: p.subKey, designator: p.designator, targetCenterMm: p.targetCenterMm })),
      netVerification: { checked: pcbRes.netChecked, ok: netOk, mismatches: pcbRes.mismatches },
      autoRouting: pcbRes.autoRouting,
      autoRouteCheck,
      autoRouteError: pcbRes.autoRouteError,
      verification,
      silkStringsCreated: pcbRes.silkCreated,
      screenshotPath,
      boardOutlineMil: pcbRes.outline,
      warnings,
      layoutChecks: v.layoutChecks || [],
      electricalChecks: v.electricalChecks || [],
      wiringChecks: v.wiringChecks || [], // @接口 连线意图核对结果透传（阻断项已在 validate 阶段拦下，这里只剩 warn 级提醒）
      summary: v.summary,
      howToOpen: '人工查看：在嘉立创EDA专业版里通过 文件→打开→工程 选择 ' + (projectFile || projectDir || '对应工程目录') + '。AI/脚本重开并继续调用 API：lceda-pro.exe open --path "' + (projectFile || '') + '" --headless true（拿到 sessionId 后用 invoke / run_eda_js；不要对未打开该工程的会话直接调 openProject(旧工程uuid)，实测会返回 false 并导致随后 openDocument 挂起超时）',
      note: (verification ? (verification.ok ? '布线后自动核对通过（DRC/原理图逐脚网络/铜皮几何连通/M3 净距/丝印脚号）；' : '警告：布线后自动核对未通过（verification.ok=false），详见 verification 字段，不能把当前结果当成已合格板子；') : '') + '连线网络已逐个焊盘核对；未核实针序的卡槽已用丝印注明 针序待核。下单前请检查 DRC 与大电流走线（大电流线不在本插排上）' + ((v.layoutChecks && v.layoutChecks.length) ? '；注意：warnings 中有 ' + v.layoutChecks.length + ' 条端口净空/布局几何提醒（详见 layoutChecks），请人工核对插口朝向、板边距离与元件间距后再下单' : '') + ((v.electricalChecks && v.electricalChecks.length) ? '；注意：warnings 中有 ' + v.electricalChecks.length + ' 条电气核算提醒（详见 electricalChecks），请人工核对电压匹配、电流预算与稳压器散热后再下单' : '')
    };
  } finally {
    if (ownedSession && sid && !opts.keepSessionOpen) {
      await bridge.closeSession(sid, true);
    }
  }
}

export function packsCatalog(extraDirs) {
  const { list, invalidFiles } = loadPacks(extraDirs);
  return {
    count: list.length,
    packDirs: ['内置 packs 目录' + (process.env.LCEDA_PACKS_DIR ? '；外加环境变量 LCEDA_PACKS_DIR: ' + process.env.LCEDA_PACKS_DIR : ''), '也可在调用时传 packsDirs 参数追加自定义目录'],
    invalidPackFiles: invalidFiles,
    packs: list.map((p) => ({
      id: p.id,
      name: p.name,
      description: p.description || '',
      packVersion: p.packVersion || null,
      applicableModule: p.applicableModule || null,
      verifiedLevel: {
        level: (p._verified || deriveVerifiedLevel(p)).level,
        source: (p._verified || deriveVerifiedLevel(p)).source,
        note: (p._verified || deriveVerifiedLevel(p)).source === 'derived'
          ? '由旧标签推导（电路实测维度落 L0，针序/机械核实结论见 pinoutVerified / mechanicsVerified 原字段）；填 verifiedLevel + testEvidence 可声明实测等级'
          : '由模块包 verifiedLevel 字段显式声明'
      },
      license: p.license || null,
      datasheetUrl: p.datasheetUrl || null,
      pinoutVerified: p.pinoutVerified !== false,
      mechanicsVerified: p.mechanicsVerified !== false,
      pinoutNote: p.pinoutNote || null,
      mechanical: p.mechanical || null,
      signals: signalsOfPack(p),
      instances: p.instances.map((i) => ({
        subKey: i.subKey,
        label: i.label || i.subKey,
        lcsc: i.lcsc || null,
        pinCount: i.pinCount || Object.keys(i.pinMap || {}).length,
        footprintName: i.footprintName || null,
        padLayoutNote: i.padLayoutNote || null,
        pinMapByPinNumber: i.pinMap
      })),
      howToReferencePins: [
        '按信号名: 槽位id.信号名（如 主控.GPIO4 或 陀螺仪.SDA；GND 等同名信号会一次连到该槽所有 GND 脚）',
        '按脚号: 槽位id.脚号（单器件模块包，如 陀螺仪.1）；多器件模块包写 槽位id.子件key.脚号（如 主控.A.19）'
      ]
    }))
  };
}
