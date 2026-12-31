import fs from 'node:fs';
import path from 'node:path';
import { EdaBridge, findProjectsDir, getDefaultSysLib, PKG_ROOT } from './bridge.mjs';
import { packsCatalog, buildCarrierPcb, parsePlanArg } from './build.mjs';
import { loadPacks } from './packs.mjs';
import { loadBlockPacks, materializeBlockPlan } from './blocks.mjs';
import { validateWiringTable } from './wiring.mjs';
import { buildIR } from './ir.mjs';
import { AUTO_ROUTE_BODY } from './edaScripts.mjs';
import { runPcbVerification } from './pcbVerify.mjs';
import { getSharedPanelBridge } from './panelBridge.mjs';
import { evaluateAutoRoute } from './routeResult.mjs';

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
    description: '【第1步：体检】检查嘉立创EDA专业版 exe 路径、工程保存目录、当前在线会话（含可见窗口会话 headless=false）、已加载的卡槽模块包数量与电路区块包数量，以及坏掉的包文件（invalidPackFiles）。只读检查，不改动任何工程。接入新环境或报错排障时先调它。若用户想看着 AI 在眼前嘉立创窗口里实时画板：轻量做法是 build_carrier_pcb 传 headless:false + keepSessionOpen:true 新开独立可见窗口；住进嘉立创面板的做法是传 startPanelBridge:true 开启本机面板桥接并在 build_carrier_pcb / run_eda_js 传 viaPanel:true。', // @接口
    inputSchema: {
      type: 'object',
      properties: {
        exePath: { type: 'string', description: '可选：显式指定 lceda-pro.exe 全路径（也可设环境变量 LCEDA_PRO_EXE）' },
        blockPacksDirs: { type: 'array', items: { type: 'string' }, description: '可选：额外区块包目录' },
        startPanelBridge: { type: 'boolean', description: '可选：立即启动本机面板 AI 直连桥接（只绑 127.0.0.1 回环端口、需令牌配对），并在返回 panelBridgeAuth 里给出要填进嘉立创面板「AI 直连」里的地址与令牌；默认 false 只查看桥接状态不启动' }
      }
    },
    handler: async (a) => {
      const b = getBridge(a);
      let sessions = [], err = null;
      try { sessions = await b.listSessions(); } catch (e) { err = e.message; }
      const { list, invalidFiles } = loadPacks(a.packsDirs || []);
      const bp = loadBlockPacks(a.blockPacksDirs || []);
      const pb = getSharedPanelBridge(); // @处理 本机面板桥接仅查看或按需启动，未开启时绝不主动占端口
      if (a.startPanelBridge === true) {
        try { await pb.ensureStarted(); } catch (e) {}
      }
      return {
        ok: !err,
        mcpName: 'lceda-carrier-mcp',
        nodeVersion: process.version,
        exePath: b.exePath,
        projectsDir: findProjectsDir(),
        defaultSysLibUuid: getDefaultSysLib(),
        aliveSessions: sessions.filter((s) => s && s.status === 'alive').map((s) => ({ sessionId: s.sessionId, title: s.title, headless: s.headless, origin: s.origin || null })),
        sessionListError: err,
        packCount: list.length,
        invalidPackFiles: invalidFiles,
        blockPackCount: bp.list.length,
        invalidBlockPackFiles: bp.invalidFiles,
        panelBridge: pb.getStatus(), // @接口
        ...(a.startPanelBridge === true && pb.getStatus().running ? { panelBridgeAuth: pb.getAuthInfo() } : {}) // @接口 令牌仅在本机显式启动时返回，供用户填入自家面板
      };
    }
  },
  {
    name: 'list_slot_packs',
    description: '【第2步A：查货架-插排卡槽】列出全部可复用的卡槽模块包（板子上焊插座排母、外插现成模块的方案）。做插排板前必调：直接挑这里已有的 pack id 用，不要从零编排母封装。看清每个包的 pinoutVerified（针序是否经实物照片核实）、mechanicsVerified（孔数是否核实）、signals 和各实例 pinMapByPinNumber（脚号→信号名）。引用脚写 "槽位id.信号名"（同名信号如 GND 一次全连）或 "槽位id.子件key.脚号"。',
    annotations: { readOnlyHint: true }, // @接口 纯本地只读，允许客户端安全并行调用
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
    annotations: { readOnlyHint: true }, // @接口 纯本地只读，允许客户端安全并行调用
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
    description: '【第3步：校验，不碰EDA】纯本地校验连线表（支持纯插排 slots、纯电路区块 blocks、或两者混拼）。不打开嘉立创、不建工程。通过后才调 build_carrier_pcb。支持两种 nets 写法：数组 [{name,pins:[...]}] 或更短的对象简写 {"GND":["主控.GND",...]}。若 ok=false，读 errors（人话）和 issues（结构化自纠：path=出错字段位置，code=错误类型，options=可选正确信号名，hint=修改建议），只改出错字段后重试，最多 3 轮；不要把 B+/B-/M+/M- 大电流接进卡槽。未实测针序/区块默认拦截，须向用户说明风险并得到同意后才在连线表 plan 对象内加 allowUnverifiedPinout:true（注意放在 plan 里面，不是本工具的顶层参数）。校验通过（ok:true）还会做布局与端口净空几何检查（端口前方插拔走廊遮挡、USB/DC 母座缩在板内、实例外框重叠、布局松散），结果放在 warnings（人话文案）和 layoutChecks（结构化 code/slotId/hint 数组）里，只提醒不阻断 ok；AI 出板前应处理或用 originMm 调整，处理不了要向用户解释。blocks 实例另支持 omitGroups（只从该包 removableGroups 白名单选支路整组省掉）和 partShiftMm（单轴≤20mm 微调内部零件位置不改连线）；电压/电流等需求超范围时按该包 designGuide 新建派生区块包，不要死搬或乱改功率主件。校验还会做电气核算：电压匹配（VOLTAGE_MISMATCH，电压对不上或接进地线）、电流预算（CURRENT_BUDGET_EXCEEDED，用电口电流合计超过电源口）、输入窗口（INPUT_WINDOW_EXCEEDED，输入电压超出端口建议窗口 voltageRangeV）、线性稳压发热（THERMAL_DISSIPATION，满载发热超 thermalModel 上限），结果放在 electricalChecks（结构化）和 warnings（人话）里，只提醒不阻断 ok，options.electricalCheck:false 可关闭；看到提醒按 hint 改接法或降额，不要硬接。连线意图核对结果在 wiringChecks（每条 code/severity/blocking/message/hint）：默认严格模式下 POWER_NOT_CONNECTED 漏接电源、GND_NOT_CONNECTED 没共地、UART_TX_TX_CONNECTED、I2C_SDA_SCL_SHORTED、SPI_MISO_MOSI_SHORTED、LOGIC_OVERVOLTAGE 3.3V 脚接 5V、NC_PIN_CONNECTED、PACK_PINMAP_DATASHEET_MISMATCH 会直接阻断 ok，必须补线/改接法，不要关检查；故意不接的脚写进连线表 nc:["主控.5V","主控.RST"]（或槽位级 slots[i].nc）；PIN_UNDECLARED_UNCONNECTED、I2C_BUS_INCOMPLETE 只提醒。options.strictWiring:false 可把阻断降为提醒，options.intentCheck:false 整体关闭。需要超参数（别的电压/更大电流/不同接口）的区块时，先让用户在命令行跑 node carrier-mcp/cli.mjs derive-block --from <区块id> --id <新id> 生成派生草稿与核对清单（放 _draft，改好并核实 LCSC/脚序后移到自定义目录用 blockPacksDirs 加载）。', // @接口
    inputSchema: {
      type: 'object',
      properties: {
        plan: { anyOf: [{ type: 'object' }, { type: 'string' }], description: '连线表 JSON 对象（或 JSON 字符串 / JSON 文件路径字符串）。含 slots（卡槽）和/或 blocks（电路区块），以及 nets（数组或对象简写）；经用户同意的放行开关 allowUnverifiedPinout 也写在此对象内' },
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
        const wiringChecks = Array.isArray(r.wiringChecks) ? r.wiringChecks : []; // @接口 连线意图核对（电源/地漏接、nc 声明矛盾、TX 对 TX、SDA/SCL 同网、逻辑电平超压），blocking=true 的已阻断 ok
        const allWarnings = [...(prep.blockWarnings || []), ...(r.warnings || [])]; // @内部
        const hasLayoutWarn = allWarnings.some((w) => /PORT_FRONT_BLOCKED|PORT_EDGE_SETBACK|INSTANCE_BOX_OVERLAP|LAYOUT_SPRAWL/.test(String(w))); // @内部
        const layoutNote = (r.ok && (layoutChecks.length > 0 || hasLayoutWarn)) // @内部
          ? '；提醒：存在布局/端口净空提醒（见 layoutChecks/warnings），建议先调整 originMm 消除再 build_carrier_pcb（不影响 ok，若保留请向用户说明）'
          : ''; // @内部
        const electricalNote = (r.ok && electricalChecks.length > 0) // @接口
          ? '；电气提醒：electricalChecks 有 ' + electricalChecks.length + ' 条（电压不匹配/电流超预算/输入超窗口/线性稳压发热），按 hint 改接法或降额，不要硬接（不影响 ok，options.electricalCheck:false 可关闭）'
          : ''; // @接口
        const intentWarn = wiringChecks.filter((c) => c && c.blocking === false); // @内部
        const intentNote = intentWarn.length // @接口
          ? '；接线意图提醒：wiringChecks 有 ' + intentWarn.length + ' 条需复查（功能脚空着未声明 nc / I2C 只接了一根），按 hint 补接或在连线表 nc 里显式声明“故意不接”'
          : ''; // @接口
        const out = {
          ok: r.ok,
          errors: r.errors,
          warnings: allWarnings,
          layoutChecks, // @接口
          electricalChecks, // @接口
          wiringChecks, // @接口
          issues: r.issues || [],
          summary: r.summary,
          blockSummary: prep.blockSummary,
          note: r.ok ? 'ok=true 表示校验通过，可以调用 build_carrier_pcb 生成（或用 includeIr=true 取中间格式 IR）' + layoutNote + electricalNote + intentNote : 'ok=false：请按 issues 里的 path/code/options/hint 精准修改对应字段后重新校验（最多3轮），不要整份推倒重写' // @接口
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
    description: '【第4步：出板】把校验通过的连线表（插排 slots 和/或电路区块 blocks）自动变成嘉立创EDA完整工程：新建工程→原理图放器件并按网络连线→非交互导入PCB(importChanges)→按位号摆位→画板框和丝印（未核实针序印“针序待核”，参考图区块印“参考图未实测”）→自动布线→逐焊盘回读核对网络→存盘并输出 PNG 截图。默认独立隐藏会话，不碰用户当前打开的窗口；若用户想亲眼看着 AI 在嘉立创界面里自己操作，有两种方式：(A) 零插件改动传 headless:false + keepSessionOpen:true，新开一个看得见的独立窗口现场画并保留窗口；(B) 传 viaPanel:true 走已连接的嘉立创界面内扩展面板直接执行（不经逐条 CLI，强制新建工程不动当前已打开工程；需先在面板开启 AI 直连，可用 check_environment startPanelBridge:true 开启本机桥接）。隐藏/可见独立会话默认完整验收标准：stage==="done" 且 ok===true 且 netVerification.ok===true（mismatches 为空）且 autoRouting.success===true 且 failedNets 为空（即返回的 autoRouteCheck.ok===true）且 verification.ok===true（viaPanel 通道跑面板 runBuild 流程，verification 为 null，会另附说明，未跑完整几何/DRC 自动核对前不得宣称四重核对已全过）。验收字段 verification 含 drcState/drcTotal/noConnectionCount/netlistMismatches/geometryShorts/geometryOpens/powerRailShorts/m3Violations/silkLabels（丝印脚号与焊盘对应核对：MISALIGNED 错位/MISSING 缺失/FAR 过远/OVER_PAD 压焊盘，已计入 ok）/bridgedSegments/ok。出板后仍要打开 screenshotPath 复核并提醒用户按实物丝印照片核对针序。未达标绝不向用户谎称“已做好”。结果里的 warnings 可能包含端口前方净空受阻、插座缩在板内、布局松散等端口净空/布局提醒，汇报时要如实转述，并提醒用户在 3D 预览里核对接口插拔方向与外壳开孔、按需手动加 M3 安装孔（本工具不自动放孔）和微调板框（如让 USB/DC 母座前嘴探出板边 0.5~1mm）。blocks 支持 omitGroups（限 removableGroups 白名单）与 partShiftMm（单轴≤20mm，只挪位置不改电气连线），出板前同样看 layoutChecks 和 electricalChecks（电压不匹配/电流超预算/输入超窗口/线性稳压发热四类电气核算提醒，只提醒不阻断，按 hint 改接法或降额，options.electricalCheck:false 可关闭）；超电压/电流能力请按 designGuide 派生新区块包（可用命令行 node carrier-mcp/cli.mjs derive-block --from <id> --id <新id> 生成草稿脚手架，改好核实 LCSC/脚序后移到自定义目录用 blockPacksDirs 加载）而非硬改现成包。多块板并行出板：可同时发起多个默认（isolatedSession 默认 true）build_carrier_pcb，各自开独立隐藏会话、各自只关自己的会话；严禁两个并发任务共用同一 sessionId 或同一工程，也不要指定同一个 screenshotPath；viaPanel 通道同一面板由单飞队列串行执行。', // @接口
    inputSchema: {
      type: 'object',
      properties: {
        plan: { anyOf: [{ type: 'object' }, { type: 'string' }], description: '连线表 JSON 对象（也可传 JSON 字符串或 JSON 文件路径字符串），支持 slots、blocks、nets 简写；plan.options 可传 verifyPcb/autoBridgeVias 等开关' },
        planPath: { type: 'string', description: '连线表 JSON 文件路径' },
        sessionId: { type: 'string', description: '可选：指定在已有嘉立创会话中执行（默认新建独立会话）' },
        headless: { type: 'boolean', description: '独立会话是否隐藏窗口，默认 true；若要界面可见、让用户看着画布一步步画出来并保留窗口，传 headless:false 且 keepSessionOpen:true（会新开独立窗口，不动用户现有窗口）' },
        keepSessionOpen: { type: 'boolean', description: '独立会话构建完成后是否保留会话不关闭（默认 false，工程已写盘；headless:false 演示模式建议传 true）' },
        viaPanel: { type: 'boolean', description: '可选：传 true 改由嘉立创界面内已开启 AI 直连的扩展面板直接执行建板（外部大脑实时看着眼前窗口里的画布变化，不经逐条 CLI invoke；强制新建工程，支持 blocks 展开后的 slots 计划并随任务下发虚拟模块包）。默认 false 走独立会话通道' },
        panelConnectWaitMs: { type: 'number', description: '可选：viaPanel 通道等待面板连线的毫秒数，默认 6000；超时未连上返回 PANEL_NOT_CONNECTED 提示，不碰任何窗口' },
        timeoutMs: { type: 'number', description: '可选：viaPanel 通道面板建板总超时毫秒数，默认 480000' },
        autoRoute: { type: 'boolean', description: '是否执行自动布线，默认 true' },
        verifyPcb: { type: 'boolean', description: '可选：自动布线后自动核对（DRC + 原理图逐脚网络比对 + 纯铜皮几何短路/断路 + 5V 电源支路混并 + M3 安装孔净距），默认 true。只读取数据不额外改铜皮（autoBridgeVias 除外），结果看 verification 字段；传 false 跳过' },
        autoBridgeVias: { type: 'boolean', description: '可选：对同网络且靠近铜线的过孔自动补一段搭接铜线（严格在原线内部、孔心前后各 1.5mm，只消除点接触 No Connection，不外扩新铜），再复查 DRC。默认在 verifyPcb 且 autoRoute 开启时为 true，传 false 关闭' },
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
        if (a.viaPanel === true) { // @处理 面板直连建板：先做与独立会话一致的离线校验与模块包核对，再派给眼前窗口里的面板
          const panelPlan = JSON.parse(JSON.stringify(prep.plan)); // 深拷贝避免污染后续缓存或原始入参
          const popts = { ...(panelPlan.options || {}) };
          for (const k of ['autoRoute', 'silk', 'allowUnverifiedPinout', 'allowProvisionalMechanics']) {
            if (a[k] !== undefined) popts[k] = a[k];
          }
          panelPlan.options = popts;
          const { byId } = loadPacks(prep.extraDirs);
          const v = validateWiringTable(panelPlan, byId);
          if (!v.ok) {
            return { ok: false, stage: 'validate', viaPanel: true, errors: v.errors, warnings: v.warnings || [], issues: v.issues || [], layoutChecks: v.layoutChecks || [], electricalChecks: v.electricalChecks || [], wiringChecks: v.wiringChecks || [], summary: v.summary, hint: '连线表离线校验未通过，未向面板派发任何画布操作。请按 issues 的 code/path/hint 修正后重试。' };
          }
          const usedPackIds = new Set((panelPlan.slots || []).map((s) => s && s.pack).filter(Boolean));
          const packMap = {};
          for (const pid of usedPackIds) {
            if (byId.has(pid)) {
              const copy = { ...byId.get(pid) };
              delete copy.__file;
              packMap[pid] = copy;
            }
          }
          const pb = getSharedPanelBridge();
          const r = await pb.submitJob('build', {
            plan: panelPlan,
            packs: packMap,
            options: {
              mode: 'new', // 安全红线：MCP 面板通道只新建工程，绝不在用户当前打开工程追加
              autoRoute: popts.autoRoute !== false,
              allowUnverifiedPinout: popts.allowUnverifiedPinout === true,
              allowProvisionalMechanics: popts.allowProvisionalMechanics === true
            }
          }, { timeoutMs: a.timeoutMs || 480000, connectWaitMs: a.panelConnectWaitMs !== undefined ? Number(a.panelConnectWaitMs) : 6000 });

          if (r && r.screenshotDataUrl && typeof r.screenshotDataUrl === 'string' && r.screenshotDataUrl.startsWith('data:image/png;base64,')) {
            const outFile = a.screenshotPath || path.join(PKG_ROOT, 'work', 'screenshots', String(panelPlan.projectName || 'carrier').replace(/[^\w一-龥-]/g, '_') + '-panel-' + Date.now() + '.png');
            fs.mkdirSync(path.dirname(outFile), { recursive: true });
            fs.writeFileSync(outFile, Buffer.from(r.screenshotDataUrl.split(',')[1], 'base64'));
            r.screenshotPath = outFile;
          }
          if (r && typeof r === 'object') {
            r.viaPanel = true;
            const mm = Array.isArray(r.mismatches) ? r.mismatches : [];
            const netOk = Boolean(r.netOk) && mm.length === 0;
            r.netVerification = { checked: r.netChecked || 0, ok: netOk, mismatches: mm };
            const arOff = popts.autoRoute === false;
            const arCheck = evaluateAutoRoute(r.autoRouting, { autoRouteEnabled: !arOff });
            r.autoRouteCheck = arCheck;
            const arOk = arOff ? true : arCheck.ok === true;
            r.verification = null;
            r.ok = Boolean(r.ok && netOk && arOk && r.stage === 'done');
            r.session = { viaPanel: true, windowKeptVisible: true, isolated: false };
            r.selfCheck = {
              passed: Boolean(r.ok),
              netChecked: r.netVerification.checked,
              mismatchesCount: mm.length,
              autoRouteSuccess: arOff ? null : arOk,
              verificationOk: null,
              bridgedSegments: 0
            };
            r.warnings = [...(Array.isArray(r.warnings) ? r.warnings : []), '本次走面板直连 runBuild：已做逐焊盘网络核对，但未自动跑 MCP 的完整 verification（官方 DRC/纯铜皮几何短路断路/M3 净距硬检查），汇报时不能宣称四重核对已全过，请提醒用户在嘉立创里复核 DRC。'];
            if (!arOff && !arOk) r.warnings.push('自动布线未全部布通：' + (arCheck.reason || '未知原因') + (arCheck.failedNets.length ? '（未布通网络：' + arCheck.failedNets.slice(0, 20).join(', ') + '）' : '') + '，本次 ok=false。');
            r.note = '已在当前可见嘉立创窗口内由扩展面板直接新建工程并绘制（窗口保持打开）；未改动你原先打开的工程。' + (r.note || '');
          }
          return r;
        }
        const out = await buildCarrierPcb({ ...a, plan: prep.plan, packsDirs: prep.extraDirs }, getBridge(a));
        if (prep.blockWarnings && prep.blockWarnings.length) {
          out.warnings = [...(out.warnings || []), ...prep.blockWarnings];
        }
        if (prep.blockSummary) out.blockSummary = prep.blockSummary;
        out.electricalChecks = Array.isArray(out.electricalChecks) ? out.electricalChecks : []; // @接口 电气核算提醒透传（build 内部校验产生；无则空数组），只提醒不阻断
        out.wiringChecks = Array.isArray(out.wiringChecks) ? out.wiringChecks : []; // @接口 连线意图核对透传（功能脚空着未声明 nc 等提醒；阻断项不会走到这里）
        if (out && typeof out === 'object') {
          out.selfCheck = {
            passed: Boolean(out.ok && out.netVerification && out.netVerification.ok && (!out.autoRouteCheck || out.autoRouteCheck.ok !== false) && (!out.verification || out.verification.ok)),
            netChecked: out.netVerification ? out.netVerification.checked : 0,
            mismatchesCount: out.netVerification && Array.isArray(out.netVerification.mismatches) ? out.netVerification.mismatches.length : 0,
            autoRouteSuccess: out.autoRouteCheck ? out.autoRouteCheck.ok : (out.autoRouting ? Boolean(out.autoRouting.success) : null),
            verificationOk: out.verification ? out.verification.ok : null,
            bridgedSegments: out.verification ? out.verification.bridgedSegments || 0 : 0
          }; // @接口
          out.nextSteps = [
            '向用户汇报 projectFile（工程路径）、screenshotPath（截图路径）、各器件位号归属 designators、netVerification 核对结果、autoRouting 结果与 verification（DRC/网表/几何连通/过孔搭接核对）。',
            '把所有 warnings 如实转告用户；丝印上有“针序待核/顺序待核/参考图未实测”的地方，明确说明下单前必须拍实物丝印照片核对或打样实测。',
            '提醒用户：若 verification.ok 为 false（含 DRC 未清零、断路/短路岛、网表不一致或电源支路混并），绝不能向用户宣称板子已做好；即使核对通过也不等于实物已打板验证，下单前仍需人工复核电源电压与大电流走线。'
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
    description: '【补充工具】对嘉立创EDA中指定的（或当前活动的）PCB 单独重跑自动布线并保存（用于手动改过布局后补布线）。返回嘉立创布线结果（成功网络数/失败网络列表/耗时）。默认不额外做全板核对；传 verifyPcb:true 可做布线后核对（DRC/原理图网表/铜皮几何/M3 净距），传 autoBridgeVias:true 可自动补过孔搭接子段并复查 DRC。注意只动指定 PCB，不要对用户未授权的工程调用。', // @接口
    inputSchema: {
      type: 'object',
      properties: {
        sessionId: { type: 'string', description: '嘉立创会话 id（建议显式传；不传时仅在唯一 CLI 非用户会话在线时自动选用，绝不自动选 origin=user 用户窗口）' },
        pcbUuid: { type: 'string', description: '可选：PCB 文档 uuid；不传则对当前打开的 PCB 布线' },
        netNames: { type: 'array', items: { type: 'string' }, description: '可选：只布这些网络；不传则布所有未布网络' },
        verifyPcb: { type: 'boolean', description: '可选：布线后做全板核对（DRC + 原理图逐脚网表 + 铜皮几何短路/断路 + M3 净距），默认 false（因支持只布部分 netNames，避免未完成网络造成误报）；传 true 开启，结果在 verification' },
        autoBridgeVias: { type: 'boolean', description: '可选：自动补同网络过孔搭接子段（只在原铜线内部补画，不外扩铜皮）并复查 DRC，默认 false；传 true 时若未显式传 verifyPcb:false 会一并返回完整 verification' }
      }
    },
    handler: async (a) => { // @接口
      const b = getBridge(a);
      const sid = await b.resolveSession({ sessionId: a.sessionId });
      const arRes = await b.invoke({ sessionId: sid, scriptBody: AUTO_ROUTE_BODY, args: { pcbUuid: a.pcbUuid || null, netNames: a.netNames || null }, timeoutMs: 300000 });
      const arCheck = evaluateAutoRoute(arRes && arRes.autoRouting, { autoRouteEnabled: true });
      if (a.verifyPcb !== true && a.autoBridgeVias !== true) {
        return {
          ...arRes,
          ok: arCheck.ok === true,
          autoRouteCheck: arCheck,
          ...(arCheck.ok === false ? { warning: '自动布线未全部布通：' + arCheck.reason + (arCheck.failedNets.length ? '（未布通网络：' + arCheck.failedNets.join(', ') + '）' : '') } : {})
        };
      }
      try {
        const verification = await runPcbVerification(b, sid, {
          pcbUuid: a.pcbUuid || null,
          verifyPcb: a.verifyPcb !== false,
          autoBridgeVias: a.autoBridgeVias === true
        });
        return { ...arRes, autoRouteCheck: arCheck, verification, ok: Boolean(verification.ok && arCheck.ok !== false) };
      } catch (e) {
        const msg = String(e && e.message || e);
        return { ...arRes, autoRouteCheck: arCheck, ok: false, verification: { ok: false, error: msg, drcState: null, drcTotal: null, netlistMismatches: [], geometryShorts: [], geometryOpens: [], bridgedSegments: 0, warnings: ['布线后核对执行异常：' + msg] } };
      }
    }
  },
  {
    name: 'run_eda_js',
    description: '【逃生口】在指定（或未指定时唯一的 CLI 独立）嘉立创EDA会话中执行一段 EDA API JS 代码（不会自动操作用户 origin=user 窗口，多会话或仅用户窗口在线时须显式传 sessionId）（async 函数体写法，用 __CLI__.args 读入参，支持顶层 await 与 return，须 return 可 JSON 序列化结果）。仅当上面的标准流水线覆盖不了时才用（例如导出 Gerber/BOM 四件套、微调某器件角度、查库器件信息）。脚本内对关键失败要主动 throw，否则 ok:true 只代表代码没崩。自开的新会话用完必须销毁（session close --destroy true）。传 viaPanel:true 时改由已连接 AI 直连的界面内扩展面板直接在眼前可见窗口执行（不走 lceda-pro CLI 子进程）。',
    inputSchema: {
      type: 'object',
      properties: {
        code: { type: 'string', description: 'JS async 函数体源码（用 __CLI__.args 读取传入参数）' },
        args: { type: 'object', description: '传给脚本 __CLI__.args 的 JSON 对象' },
        sessionId: { type: 'string', description: '可选：指定会话 id；不传时仅当唯一 CLI 非用户会话在线才自动选用，绝不自动选用户窗口；传 "eext-panel" 等价于 viaPanel:true' },
        viaPanel: { type: 'boolean', description: '可选：true 时交给嘉立创界面内已开启 AI 直连的扩展面板直接执行（在用户眼前可见窗口实时生效；需先开启本机面板桥接并让面板连上，默认 false）' },
        panelConnectWaitMs: { type: 'number', description: '可选：viaPanel 等待面板连接的毫秒数，默认 6000' },
        timeoutMs: { type: 'number', description: '可选：超时毫秒，默认 180000' },
        exePath: { type: 'string', description: '可选：显式指定 lceda-pro.exe 路径（默认读 LCEDA_PRO_EXE 或内置路径）' }
      },
      required: ['code']
    },
    handler: async (a) => {
      if (a.viaPanel === true || a.sessionId === 'eext-panel') { // @处理 面板直连执行 JS：与 CLI 相同的 __CLI__.args 约定，直接调 window.eda
        const res = await getSharedPanelBridge().submitJob('runJs', { code: a.code, args: a.args || {} }, { timeoutMs: a.timeoutMs || 180000, connectWaitMs: a.panelConnectWaitMs !== undefined ? Number(a.panelConnectWaitMs) : 6000 });
        return { ...res, viaPanel: true };
      }
      const b = getBridge(a);
      const sid = await b.resolveSession({ sessionId: a.sessionId });
      const value = await b.invoke({ sessionId: sid, scriptBody: a.code, args: a.args || {}, timeoutMs: a.timeoutMs || 180000 });
      return { ok: true, sessionId: sid, value };
    }
  }
];
