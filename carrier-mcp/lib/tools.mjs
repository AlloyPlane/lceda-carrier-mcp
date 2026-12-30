import fs from 'node:fs';
import path from 'node:path';
import { EdaBridge, findProjectsDir, getDefaultSysLib, PKG_ROOT } from './bridge.mjs';
import { packsCatalog, buildCarrierPcb, parsePlanArg } from './build.mjs';
import { loadPacks } from './packs.mjs';
import { loadBlockPacks, materializeBlockPlan } from './blocks.mjs';
import { validateWiringTable } from './wiring.mjs';
import { buildIR } from './ir.mjs';
import { AUTO_ROUTE_BODY } from './edaScripts.mjs';

const bridgeSingleton = new EdaBridge();
function getBridge(a = {}) {
  if (a.exePath) return new EdaBridge({ exePath: a.exePath });
  return bridgeSingleton;
}

// Expand optional plan.blocks into virtual slot packs on a temp dir so the proven slot pipeline handles everything.
async function preparePlan(a) {
  const rawPlan = parsePlanArg(a);
  const extraDirs = [...(a.packsDirs || [])];
  const hasBlocks = (Array.isArray(rawPlan.blocks) && rawPlan.blocks.length > 0) || (rawPlan.blocks !== undefined && !Array.isArray(rawPlan.blocks));
  if (!hasBlocks) return { plan: rawPlan, extraDirs, blockSummary: null, blockWarnings: [], cleanupDir: null };

  const { byId: blockMap } = loadBlockPacks(a.blockPacksDirs || []);
  const mp = materializeBlockPlan(rawPlan, blockMap);
  if (!mp.ok) {
    return {
      expandError: {
        ok: false,
        stage: 'block-expand',
        errors: mp.errors,
        warnings: mp.warnings,
        issues: [],
        blockSummary: mp.blockSummary || [],
        hint: '电路区块展开失败，未触碰嘉立创EDA。先调 list_block_packs 查区块包 id 和端口名；blocks 每项写 { "id": "实例名", "pack": "区块包id" }，外部连线写 "实例名.端口名"。若报 omitGroups 错误，只能从 list_block_packs 返回的 removableGroups 白名单里选组名。' // @接口
      }
    };
  }
  const dir = path.join(PKG_ROOT, 'work', 'virtual-packs', 'run-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8));
  fs.mkdirSync(dir, { recursive: true });
  for (const vp of mp.virtualPacks) {
    const fname = String(vp.id).replace(/[^\w.-]/g, '_') + '.json';
    fs.writeFileSync(path.join(dir, fname), JSON.stringify(vp, null, 2), 'utf8');
  }
  extraDirs.push(dir);
  return { plan: mp.plan, extraDirs, blockSummary: mp.blockSummary, blockWarnings: mp.warnings, cleanupDir: dir };
}

function cleanupTempDir(dir) {
  if (!dir) return;
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
}

export const TOOLS = [
  {
    name: 'check_environment',
    description: '【第1步：体检】检查嘉立创EDA专业版 exe 路径、工程保存目录、当前在线会话、已加载的卡槽模块包数量与电路区块包数量，以及坏掉的包文件（invalidPackFiles）。只读检查，不改动任何工程。接入新环境或报错排障时先调它。',
    inputSchema: {
      type: 'object',
      properties: {
        exePath: { type: 'string', description: '可选：显式指定 lceda-pro.exe 全路径（也可设环境变量 LCEDA_PRO_EXE）' },
        blockPacksDirs: { type: 'array', items: { type: 'string' }, description: '可选：额外区块包目录' }
      }
    },
    handler: async (a) => {
      const b = getBridge(a);
      let sessions = [], err = null;
      try { sessions = await b.listSessions(); } catch (e) { err = e.message; }
      const { list, invalidFiles } = loadPacks(a.packsDirs || []);
      const bp = loadBlockPacks(a.blockPacksDirs || []);
      return {
        ok: !err,
        mcpName: 'lceda-carrier-mcp',
        nodeVersion: process.version,
        exePath: b.exePath,
        projectsDir: findProjectsDir(),
        defaultSysLibUuid: getDefaultSysLib(),
        aliveSessions: sessions.filter((s) => s && s.status === 'alive').map((s) => ({ sessionId: s.sessionId, title: s.title, headless: s.headless })),
        sessionListError: err,
        packCount: list.length,
        invalidPackFiles: invalidFiles,
        blockPackCount: bp.list.length,
        invalidBlockPackFiles: bp.invalidFiles
      };
    }
  },
  {
    name: 'list_slot_packs',
    description: '【第2步A：查货架-插排卡槽】列出全部可复用的卡槽模块包（板子上焊插座排母、外插现成模块的方案）。做插排板前必调：直接挑这里已有的 pack id 用，不要从零编排母封装。看清每个包的 pinoutVerified（针序是否经实物照片核实）、mechanicsVerified（孔数是否核实）、signals 和各实例 pinMapByPinNumber（脚号→信号名）。引用脚写 "槽位id.信号名"（同名信号如 GND 一次全连）或 "槽位id.子件key.脚号"。',
    inputSchema: {
      type: 'object',
      properties: {
        packsDirs: { type: 'array', items: { type: 'string' }, description: '可选：额外的模块包目录列表（也可设环境变量 LCEDA_PACKS_DIR，用分号分隔）' }
      }
    },
    handler: async (a) => packsCatalog(a.packsDirs || [])
  },
  {
    name: 'list_block_packs',
    description: '【第2步B：查货架-电路区块】列出可复用的电路区块包（直接把现成芯片+外围电容电阻焊在主板上的成熟小电路，如 LDO=低压差线性稳压器，靠把多余电压变成热量来稳压 电源区块）。优先复用现成电路区块，但不是把整块板死搬硬套：先读每个区块的 `designGuide`（原理、每个零件为什么存在、绝不能省的功率回路、超范围怎么派生改型）和 `removableGroups`（允许整组省掉的功能支路）。连线表 `blocks` 实例除 `originMm`/`rotation` 外，还支持 `omitGroups:[组名]` 安全省掉非必要支路（如指示灯、用不到的 USB 口），`partShiftMm:{零件ref:[dx,dy]}`（单位mm，单轴≤20mm）微调内部零件位置适配外壳且不改电气连线；若需求超出现成电压/电流/接口能力，按 `designGuide.adaptScenarios` 的原理新建派生区块包 JSON 用 `blockPacksDirs` 加载，不要乱改功率主件或硬套型号。元器件选型/极性/电平匹配常识可通过 MCP resources 读取 lceda-carrier://guide/component-basics。', // @接口
    inputSchema: {
      type: 'object',
      properties: {
        blockPacksDirs: { type: 'array', items: { type: 'string' }, description: '可选：额外区块包目录（也可设环境变量 LCEDA_BLOCK_PACKS_DIR）' }
      }
    },
    handler: async (a) => {
      const { list, invalidFiles } = loadBlockPacks(a.blockPacksDirs || []);
      return {
        count: list.length,
        blockPacksDirsNote: '默认加载内置 block-packs/ 目录，外加环境变量 LCEDA_BLOCK_PACKS_DIR 与调用参数 blockPacksDirs',
        invalidFiles,
        blockPacks: list.map((bp) => ({
          id: bp.id,
          name: bp.name,
          description: bp.description || '',
          silkTitle: bp.silkTitle || bp.id,
          verifiedLevel: bp.verifiedLevel || 'L0-reference',
          lcscVerified: bp.lcscVerified !== false,
          verifiedNote: ['L2-board-tested', 'L3-pilot-batch'].includes(bp.verifiedLevel) ? '已声明实物打板验证' : '参考电路未打板实测（L0/L1），生成前需用户同意放行，板上会印提醒丝印',
          unverifiedNote: bp.unverifiedNote || '参考图未实测',
          parts: (bp.parts || []).map((p) => ({ ref: p.ref, lcsc: p.lcsc || null, pinCount: p.pinCount, partDesc: p.partDesc || '', connector: p.connector || null })), // @接口
          ports: (bp.ports || []).map((p) => ({ name: p.name, type: p.type || null, direction: p.direction || null, voltage: p.voltage ?? null, maxCurrentA: p.maxCurrentA ?? null, voltageRangeV: Array.isArray(p.voltageRangeV) ? p.voltageRangeV : null })), // @接口 voltageRangeV=端口建议输入电压窗口 [min,max]
          thermalModel: bp.thermalModel || null, // @接口 linear{maxDissipationW}=线性稳压发热上限 / switching{efficiency}=开关电源效率
          derivedFrom: bp.derivedFrom || null, // @接口 派生来源区块 id（派生草稿用）
          designGuide: bp.designGuide || null, // @接口
          removableGroups: bp.removableGroups || null, // @接口
          howToReference: '先看 designGuide 懂原理与可裁剪边界，再按需用 omitGroups/partShiftMm/originMm。blocks 里写 { "id": "实例id", "pack": "' + bp.id + '" }；nets 里写 "实例id.' + ((bp.ports && bp.ports[0] && bp.ports[0].name) || '端口名') + '" 形式引用端口（地线网络名写全 GND）' // @接口
        }))
      };
    }
  },
  {
    name: 'validate_wiring_table',
    description: '【第3步：校验，不碰EDA】纯本地校验连线表（支持纯插排 slots、纯电路区块 blocks、或两者混拼）。不打开嘉立创、不建工程。通过后才调 build_carrier_pcb。支持两种 nets 写法：数组 [{name,pins:[...]}] 或更短的对象简写 {"GND":["主控.GND",...]}。若 ok=false，读 errors（人话）和 issues（结构化自纠：path=出错字段位置，code=错误类型，options=可选正确信号名，hint=修改建议），只改出错字段后重试，最多 3 轮；不要把 B+/B-/M+/M- 大电流接进卡槽。未实测针序/区块默认拦截，须向用户说明风险并得到同意后才设 allowUnverifiedPinout:true。校验通过（ok:true）还会做布局与端口净空几何检查（端口前方插拔走廊遮挡、USB/DC 母座缩在板内、实例外框重叠、布局松散），结果放在 warnings（人话文案）和 layoutChecks（结构化 code/slotId/hint 数组）里，只提醒不阻断 ok；AI 出板前应处理或用 originMm 调整，处理不了要向用户解释。blocks 实例另支持 omitGroups（只从该包 removableGroups 白名单选支路整组省掉）和 partShiftMm（单轴≤20mm 微调内部零件位置不改连线）；电压/电流等需求超范围时按该包 designGuide 新建派生区块包，不要死搬或乱改功率主件。校验还会做电气核算：电压匹配（VOLTAGE_MISMATCH，电压对不上或接进地线）、电流预算（CURRENT_BUDGET_EXCEEDED，用电口电流合计超过电源口）、输入窗口（INPUT_WINDOW_EXCEEDED，输入电压超出端口建议窗口 voltageRangeV）、线性稳压发热（THERMAL_DISSIPATION，满载发热超 thermalModel 上限），结果放在 electricalChecks（结构化）和 warnings（人话）里，只提醒不阻断 ok，options.electricalCheck:false 可关闭；看到提醒按 hint 改接法或降额，不要硬接。需要超参数（别的电压/更大电流/不同接口）的区块时，先让用户在命令行跑 node carrier-mcp/cli.mjs derive-block --from <区块id> --id <新id> 生成派生草稿与核对清单（放 _draft，改好并核实 LCSC/脚序后移到自定义目录用 blockPacksDirs 加载）。', // @接口
    inputSchema: {
      type: 'object',
      properties: {
        plan: { description: '连线表 JSON 对象（或 JSON 字符串 / 文件路径）。含 slots（卡槽）和/或 blocks（电路区块），以及 nets（数组或对象简写）' },
        planPath: { type: 'string', description: '连线表 JSON 文件路径（与 plan 二选一）' },
        packsDirs: { type: 'array', items: { type: 'string' }, description: '可选：额外卡槽模块包目录' },
        blockPacksDirs: { type: 'array', items: { type: 'string' }, description: '可选：额外电路区块包目录' },
        includeIr: { type: 'boolean', description: '可选：true 时同时返回规范化中间格式 ir（含自动分配的位号、每个网络的精确器件脚和 PCB 目标坐标，供存档或换执行引擎）' }
      }
    },
    handler: async (a) => { // @接口
      const prep = await preparePlan(a);
      if (prep.expandError) return prep.expandError;
      try {
        const { byId } = loadPacks(prep.extraDirs);
        const r = validateWiringTable(prep.plan, byId);
        const layoutChecks = Array.isArray(r.layoutChecks) ? r.layoutChecks : []; // @内部
        const electricalChecks = Array.isArray(r.electricalChecks) ? r.electricalChecks : []; // @接口 电气核算提醒（电压匹配/电流预算/输入窗口/线性稳压发热），只提醒不阻断 ok
        const allWarnings = [...(prep.blockWarnings || []), ...(r.warnings || [])]; // @内部
        const hasLayoutWarn = allWarnings.some((w) => /PORT_FRONT_BLOCKED|PORT_EDGE_SETBACK|INSTANCE_BOX_OVERLAP|LAYOUT_SPRAWL/.test(String(w))); // @内部
        const layoutNote = (r.ok && (layoutChecks.length > 0 || hasLayoutWarn)) // @内部
          ? '；提醒：存在布局/端口净空提醒（见 layoutChecks/warnings），建议先调整 originMm 消除再 build_carrier_pcb（不影响 ok，若保留请向用户说明）'
          : ''; // @内部
        const electricalNote = (r.ok && electricalChecks.length > 0) // @接口
          ? '；电气提醒：electricalChecks 有 ' + electricalChecks.length + ' 条（电压不匹配/电流超预算/输入超窗口/线性稳压发热），按 hint 改接法或降额，不要硬接（不影响 ok，options.electricalCheck:false 可关闭）'
          : ''; // @接口
        const out = {
          ok: r.ok,
          errors: r.errors,
          warnings: allWarnings,
          layoutChecks, // @接口
          electricalChecks, // @接口
          issues: r.issues || [],
          summary: r.summary,
          blockSummary: prep.blockSummary,
          note: r.ok ? 'ok=true 表示校验通过，可以调用 build_carrier_pcb 生成（或用 includeIr=true 取中间格式 IR）' + layoutNote + electricalNote : 'ok=false：请按 issues 里的 path/code/options/hint 精准修改对应字段后重新校验（最多3轮），不要整份推倒重写' // @接口
        };
        if (a.includeIr) out.ir = buildIR(prep.plan, { byId });
        return out;
      } finally {
        cleanupTempDir(prep.cleanupDir);
      }
    }
  },
  {
    name: 'build_carrier_pcb',
    description: '【第4步：出板】把校验通过的连线表（插排 slots 和/或电路区块 blocks）自动变成嘉立创EDA完整工程：新建工程→原理图放器件并按网络连线→强制导入PCB(importChanges true)→按位号摆位→画板框和丝印（未核实针序印“针序待核”，参考图区块印“参考图未实测”）→自动布线→逐焊盘回读核对网络→存盘并输出 PNG 截图。默认独立隐藏会话，不碰用户当前打开的窗口。验收标准：stage==="done" 且 netVerification.ok===true（mismatches 为空）且 autoRouting.success===true。未达标绝不向用户谎称“已做好”。结果里的 warnings 可能包含端口前方净空受阻、插座缩在板内、布局松散等端口净空/布局提醒，汇报时要如实转述，并提醒用户在 3D 预览里核对接口插拔方向与外壳开孔、按需手动加 M3 安装孔（本工具不自动放孔）和微调板框（如让 USB/DC 母座前嘴探出板边 0.5~1mm）。blocks 支持 omitGroups（限 removableGroups 白名单）与 partShiftMm（单轴≤20mm，只挪位置不改电气连线），出板前同样看 layoutChecks 和 electricalChecks（电压不匹配/电流超预算/输入超窗口/线性稳压发热四类电气核算提醒，只提醒不阻断，按 hint 改接法或降额，options.electricalCheck:false 可关闭）；超电压/电流能力请按 designGuide 派生新区块包（可用命令行 node carrier-mcp/cli.mjs derive-block --from <id> --id <新id> 生成草稿脚手架，改好核实 LCSC/脚序后移到自定义目录用 blockPacksDirs 加载）而非硬改现成包。', // @接口
    inputSchema: {
      type: 'object',
      properties: {
        plan: { description: '连线表 JSON 对象（也可传 JSON 字符串或文件路径），支持 slots、blocks、nets 简写' },
        planPath: { type: 'string', description: '连线表 JSON 文件路径' },
        sessionId: { type: 'string', description: '可选：指定在已有嘉立创会话中执行（默认新建独立会话）' },
        headless: { type: 'boolean', description: '独立会话是否隐藏窗口，默认 true；若要界面可见并保留窗口可传 false 且 keepSessionOpen=true' },
        keepSessionOpen: { type: 'boolean', description: '独立会话构建完成后是否保留会话不关闭（默认 false，工程已写盘）' },
        autoRoute: { type: 'boolean', description: '是否执行自动布线，默认 true' },
        allowUnverifiedPinout: { type: 'boolean', description: '显式放行未核实针序模块包/未实测电路区块（默认 false 拦截；须用户同意后开启，下单前仍须照片核实）' },
        allowProvisionalMechanics: { type: 'boolean', description: '显式放行孔数/封装尚未核实的模块包（如音频暂定10P卡槽）' },
        screenshotPath: { type: 'string', description: 'PNG 截图保存路径（默认保存在 MCP 目录 work/screenshots 下）' },
        packsDirs: { type: 'array', items: { type: 'string' }, description: '可选：额外卡槽模块包目录' },
        blockPacksDirs: { type: 'array', items: { type: 'string' }, description: '可选：额外电路区块包目录' },
        exePath: { type: 'string', description: '可选：显式指定 lceda-pro.exe 路径（默认读 LCEDA_PRO_EXE 或内置路径）' }
      }
    },
    handler: async (a) => {
      const prep = await preparePlan(a);
      if (prep.expandError) return prep.expandError;
      try {
        const out = await buildCarrierPcb({ ...a, plan: prep.plan, packsDirs: prep.extraDirs }, getBridge(a));
        if (prep.blockWarnings && prep.blockWarnings.length) {
          out.warnings = [...(out.warnings || []), ...prep.blockWarnings];
        }
        if (prep.blockSummary) out.blockSummary = prep.blockSummary;
        out.electricalChecks = Array.isArray(out.electricalChecks) ? out.electricalChecks : []; // @接口 电气核算提醒透传（build 内部校验产生；无则空数组），只提醒不阻断
        if (out && typeof out === 'object') {
          out.selfCheck = {
            passed: Boolean(out.ok && out.netVerification && out.netVerification.ok),
            netChecked: out.netVerification ? out.netVerification.checked : 0,
            mismatchesCount: out.netVerification && Array.isArray(out.netVerification.mismatches) ? out.netVerification.mismatches.length : 0,
            autoRouteSuccess: out.autoRouting ? Boolean(out.autoRouting.success) : null
          };
          out.nextSteps = [
            '向用户汇报 projectFile（工程路径）、screenshotPath（截图路径）、各器件位号归属 designators、netVerification 核对结果与 autoRouting 结果。',
            '把所有 warnings 如实转告用户；丝印上有“针序待核/顺序待核/参考图未实测”的地方，明确说明下单前必须拍实物丝印照片核对或打样实测。',
            '提醒用户：自动布线和逐焊盘核对通过 ≠ 实物已打板验证；下单前还需人工跑 DRC（设计规则检查）并确认电源电压匹配。'
          ];
        }
        return out;
      } finally {
        cleanupTempDir(prep.cleanupDir);
      }
    }
  },
  {
    name: 'auto_route_pcb',
    description: '【补充工具】对嘉立创EDA中指定的（或当前活动的）PCB 单独重跑自动布线并保存（用于手动改过布局后补布线）。返回嘉立创布线结果（成功网络数/失败网络列表/耗时）。注意只动指定 PCB，不要对用户未授权的工程调用。',
    inputSchema: {
      type: 'object',
      properties: {
        sessionId: { type: 'string', description: '嘉立创会话 id（不传则用第一个在线会话）' },
        pcbUuid: { type: 'string', description: '可选：PCB 文档 uuid；不传则对当前打开的 PCB 布线' },
        netNames: { type: 'array', items: { type: 'string' }, description: '可选：只布这些网络；不传则布所有未布网络' }
      }
    },
    handler: async (a) => {
      const b = getBridge(a);
      const sid = await b.resolveSession({ sessionId: a.sessionId });
      return b.invoke({ sessionId: sid, scriptBody: AUTO_ROUTE_BODY, args: { pcbUuid: a.pcbUuid || null, netNames: a.netNames || null }, timeoutMs: 300000 });
    }
  },
  {
    name: 'run_eda_js',
    description: '【逃生口】在指定（或第一个在线）嘉立创EDA会话中执行一段 EDA API JS 代码（async 函数体写法，用 __CLI__.args 读入参，支持顶层 await 与 return，须 return 可 JSON 序列化结果）。仅当上面的标准流水线覆盖不了时才用（例如导出 Gerber/BOM 四件套、微调某器件角度、查库器件信息）。脚本内对关键失败要主动 throw，否则 invoke 的 ok:true 只代表代码没崩。自开的新会话用完必须销毁（session close --destroy true）。',
    inputSchema: {
      type: 'object',
      properties: {
        code: { type: 'string', description: 'JS async 函数体源码（用 __CLI__.args 读取传入参数）' },
        args: { type: 'object', description: '传给脚本 __CLI__.args 的 JSON 对象' },
        sessionId: { type: 'string', description: '可选：指定会话 id；不传则选第一个在线会话' },
        timeoutMs: { type: 'number', description: '可选：超时毫秒，默认 180000' },
        exePath: { type: 'string', description: '可选：显式指定 lceda-pro.exe 路径（默认读 LCEDA_PRO_EXE 或内置路径）' }
      },
      required: ['code']
    },
    handler: async (a) => {
      const b = getBridge(a);
      const sid = await b.resolveSession({ sessionId: a.sessionId });
      const value = await b.invoke({ sessionId: sid, scriptBody: a.code, args: a.args || {}, timeoutMs: a.timeoutMs || 180000 });
      return { ok: true, sessionId: sid, value };
    }
  }
];
