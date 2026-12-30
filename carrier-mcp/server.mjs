#!/usr/bin/env node
// lceda-carrier-mcp: zero-dependency MCP stdio server (JSON-RPC 2.0).
// Supports both newline-delimited JSON and Content-Length framed messages.

import { TOOLS } from './lib/tools.mjs';
import { listComponentResources, readComponentResource, CORE_COMPONENT_RULES } from './lib/componentGuide.mjs';

const PROTOCOL_VERSION_FALLBACK = '2024-11-05';
const toolMap = new Map(TOOLS.map((t) => [t.name, t]));

const SERVER_INSTRUCTIONS = [ // @接口
  '你是嘉立创EDA电路板拼板助手，本工具箱（lceda-carrier-mcp）帮你把“连线表 JSON”自动变成嘉立创EDA工程（原理图+PCB+自动布线+逐焊盘网络核对）。',
  '你不从零画电路，而是做“搭积木”：先用现成的模块包把电路拼起来。',
  '两类积木货架：① 插排卡槽包（调 list_slot_packs 查，板上焊排母插座，外插现成模块）；② 电路区块包（调 list_block_packs 查，把稳压芯片+电容等成熟电路直接焊在主板上，外部只连端口 ports）。',
  '复用铁律（插排整块复用，电路按原理复用）：插排卡槽（slots）机械尺寸和针序已固定在模块上，整块直接复用；电路区块（blocks）是原理级复用，不是死搬整块板——先读 list_block_packs 返回的 designGuide（工作原理、零件作用、绝不能省的功率底线），再按需裁剪或微调：omitGroups 只能从该包 removableGroups 白名单选组名，partShiftMm:{零件ref:[dx,dy]}（单轴≤20mm）只挪内部零件位置不改电气连线，配合 originMm/rotation 摆位并看 layoutChecks 复核。', // @接口
  '电路底线铁律：绝不删续流二极管、输入电容等功率主件，不把 LM2596S-5.0 这类固定电压芯片硬改输出电压（固定版反馈分压已固化在芯片内部），也不编造 LCSC（立创商城元器件编号）或脚序。电压/电流/接口需求超出区块能力时，按 designGuide.adaptScenarios 的原理思路新建派生区块包 JSON（放自定义目录用 blockPacksDirs 加载，标 verifiedLevel:"L0-reference" 参考图未实测），重新核实真实 LCSC 与封装脚序；拿不准绝不硬编。', // @接口
  '电气核算铁律：validate_wiring_table / build_carrier_pcb 会把电气核算提醒放在 electricalChecks（结构化）和 warnings（人话）里，共四类——VOLTAGE_MISMATCH 电压对不上或接进地线、CURRENT_BUDGET_EXCEEDED 用电口电流合计超过电源口、INPUT_WINDOW_EXCEEDED 输入电压超出端口建议窗口 voltageRangeV、THERMAL_DISSIPATION 线性稳压器满载发热超 thermalModel 上限（P=(Vin−Vout)×Iout，如 AMS1117 5V→3.3V 满 0.5A 约 0.85W）。这些提醒只提醒不阻断 ok，但必须按 hint 改接法或降额并向用户说明，不要硬接（options.electricalCheck:false 可关闭）。派生改型先让用户在命令行跑 node carrier-mcp/cli.mjs derive-block --from <区块id> --id <新id> 生成草稿脚手架与核对清单（默认放 _draft 不会被加载），改好并核实 LCSC/脚序后移到自定义目录用 blockPacksDirs 加载。', // @接口
  ('元器件接线常识铁律：' + CORE_COMPONENT_RULES.join('')) + '完整元器件常识手册与分章说明已挂载为 MCP resources（可用 resources/list 查看，整本 URI 为 lceda-carrier://guide/component-basics，也可按分章 URI 只读需要的主题）。', // @接口
  '标准流程：1) check_environment 体检；2) list_slot_packs 和/或 list_block_packs 挑现成的包（不要编造型号或脚序）；3) 写连线表（slots 放卡槽、blocks 放区块实例 {id, pack}，nets 用对象简写 {"网络名":["实例.端口或信号",...]} 最省事）调 validate_wiring_table；4) 若 ok=false，按 issues 里的 path/code/options/hint 只改出错字段重试（最多3轮，别整份重写）；5) 调 build_carrier_pcb 出板（默认独立隐藏会话，绝不占用或改动用户当前打开的工程窗口）。',
  '布局与制造铁律1（写表前先规划布局，别只会从左到右流式排）：先确认线从哪边插、电从哪进、板子往哪固定、装什么外壳。对外接口开口朝板外贴对应板边，插拔开口正前方留净空走廊（keepout，走廊内不放其它器件）：USB-A 建议 ≥15mm、USB-C ≥12mm、KF301 螺丝端子接线/螺丝刀侧 ≥12mm、DC 圆头 ≥15mm。USB/DC 插公头母座壳体前嘴建议探出板边约 0.5~1mm（焊盘留板内；本工具自动板框为矩形，探出需下单前在 EDA 内微调核对）。可用槽位/区块实例的 originMm:[x,y]（单位 mm）和必要时 rotation 规划贴边位置。',
  '布局与制造铁律2（优先级、电源与警告处理）：冲突优先级从高到低：接口/外壳/安装孔位置 ＞ 安全间距 ＞ 电源换流回路与陶瓷旁路电容贴紧芯片 ＞ GND 整片铺铜不乱割地 ＞ 怕热件（铝电解/晶振）远离热源 ≥5mm ＞ 功能分区聚拢 ＞ DFM 好焊朝向统一 ＞ 对齐美观（美观优先级最低，不能压倒前面任何一级）。Buck 换流回路是 输入电容→芯片开关→续流二极管→回输入电容，二极管和高频陶瓷电容贴芯片，SW 开关节点铜面别铺大，铝电解电容离热源 ≥5mm 放上游冷侧。validate_wiring_table 和 build_carrier_pcb 返回的 warnings 和 layoutChecks 会有端口前方遮挡（PORT_FRONT_BLOCKED）、插座缩在板内（PORT_EDGE_SETBACK）、外框重叠（INSTANCE_BOX_OVERLAP）、布局过散（LAYOUT_SPRAWL）等几何提醒——这些提醒不影响 ok，但出板前必须处理或向用户解释；要在 validate_wiring_table 通过（ok:true）后就检查布局警告、优先用 originMm 调整后，再 build_carrier_pcb。丝印极性/脚名放在塑料壳投影外可见处、不压焊盘；本工具自动板框不自动放 M3 安装孔，提醒用户按外壳需要补孔。更完整手册见包内 carrier-mcp/DESIGN-RULES.md（相对 MCP 目录 DESIGN-RULES.md）。布局提醒还包括去耦电容离芯片过远（DECOUPLING_CAP_FAR）、怕热铝电解电容贴近热源（ELECTROLYTIC_NEAR_HOT）、大电流网络线宽建议（POWER_TRACE_WIDTH），这些同样只提醒不影响 ok（options.portCheck:false 会关闭全部 layoutChecks，options.traceWidthCheck:false 单独关闭线宽提醒）。', // @接口
  '安全红线：B+/B-/M+/M- 大电流线永不进卡槽（代码硬拦）；同一物理脚不能进两个不同网络；针序未核实或参考图未实测（L0/L1）被拦截时，必须先向用户说明风险，得到同意后再设 allowUnverifiedPinout:true（板上会自动印“针序待核”或“参考图未实测”丝印）。',
  '验收诚实：只有 stage==="done"、netVerification.ok===true（mismatches 为空）、autoRouting.success===true 才算自动出板成功；自动布线通过不等于实物打板实测通过，下单前必须提醒用户核对丝印照片、跑 DRC、确认电压。'
].join('\n');

const PROMPTS = [ // @接口
  {
    name: 'carrier-board-workflow',
    description: '插排扩展板（焊排母插座、插现成模块）的标准拼板流程：查货架→布局规划与端口净空→写连线表→自纠校验并处理布局警告→独立隐藏会话出板→核对与端口净空汇报', // @接口
    arguments: [
      { name: 'requirement', description: '用户想要的板子需求或接线说明（哪些模块、谁连谁）', required: true }
    ],
    build: (args) => [ // @接口
      '请用 lceda-carrier-mcp 帮我做一块插排扩展板（板上只焊插座/端子座，不画模块内部电路）。',
      '严格按以下步骤：',
      '1. 调 check_environment 确认环境 ok:true。',
      '2. 调 list_slot_packs 查现有卡槽包，把需求里的模块映射到现成 pack id，记下每个包的 pinoutVerified / mechanicsVerified 和 signals。若没有对应模块包，不要编造脚序，告诉我缺哪个模块包以及需要孔数/间距/实物丝印照片。',
      '3. 布局规划与端口净空（写表前先做，不要只会从左到右流式排）：先让我确认或向我说明：线从哪边插、电从哪进、板子往哪固定、装什么外壳。规划每个对外接口开口朝哪条板边（必须朝板外，不能朝板心），插拔开口正前方净空走廊留多少（建议 USB-A ≥15mm、USB-C ≥12mm、KF301 螺丝端子接线/螺丝刀侧 ≥12mm 且无高件挡螺丝刀、DC 圆头 ≥15mm、排针杜邦线上方 ≥10~15mm；走廊内不放其它器件，相邻插头外廓不重叠）。',
      '4. 写连线表 JSON：projectName、slots:[{id, pack, originMm, rotation?}]、nets 用对象简写（如 {"GND":["主控.GND"],"I2C_SDA":["主控.IO15"]}）。用槽位 originMm:[x,y]（单位 mm）和必要时 rotation（角度）把接口摆到规划好的板边位置，不要只顾默认流式排布。先调 validate_wiring_table。',
      '5. 校验失败时按 issues（path/code/options/hint）精准修改出错字段再验，最多3轮。遇到“针序未核实/孔数未核实”拦截：列出是哪几个模块未核实，问我是否同意先按未核实出板；只有我明确同意才加 allowUnverifiedPinout / allowProvisionalMechanics 为 true。修字段时也不要为了消除报错把连接器挪到开口被挡或开口朝板心的位置。',
      '6. validate_wiring_table 返回 ok:true 后，先检查返回的 warnings 和 layoutChecks：若有端口前方遮挡（PORT_FRONT_BLOCKED）、插座缩在板内（PORT_EDGE_SETBACK）、外框重叠（INSTANCE_BOX_OVERLAP）、布局过散（LAYOUT_SPRAWL）等提醒（不阻断 ok，但出板前要处理），优先改 originMm（必要时 rotation）消除并重新校验；确实无法消除的要在汇报里向我解释。布局检查处理完再调 build_carrier_pcb（保持默认 isolatedSession/headless，不动我当前打开的工程）。',
      '7. 检查返回：必须 stage==="done"、netVerification.ok===true、autoRouting.success===true。然后用中文白话向我汇报：工程路径 projectFile、截图路径 screenshotPath、位号对应表 designators、网络核对数、布线结果、所有 warnings；并单列一段“端口插拔与布局检查结论”，逐个对外端口说明开口朝向（朝哪条板边）、前方净空多少 mm、走廊是否无遮挡，以及下单前是否需在 EDA 手动补 M3 安装孔（本工具不自动放孔）、手动微调矩形板框让 USB/DC 母座前嘴探出板边约 0.5~1mm（焊盘留板内）、在 3D 预览核对接口插拔与外壳开孔、跑 DRC 和核对丝印极性/脚名在塑料壳外可见不压焊盘。',
      '',
      '我的需求：',
      args.requirement || '（未填写，请先问我要插哪些模块、怎么接线）'
    ].join('\n')
  },
  {
    name: 'block-board-workflow',
    description: '电路区块集成板（把芯片和外围元件直接焊在主板上，无插针模块）的拼板流程：优先复用区块包→布局规划与端口净空→只连对外端口并用 originMm 规划贴边→自纠校验并处理布局警告→出板与端口净空汇报', // @接口
    arguments: [
      { name: 'requirement', description: '想要的功能和电源/信号需求', required: true }
    ],
    build: (args) => [ // @接口
      '请用 lceda-carrier-mcp 帮我拼一块电路区块集成板（现成芯片和外围元件直接贴在主板上，焊插座的部分用卡槽包也可以混拼）。',
      '步骤：',
      '1. check_environment 体检。',
      '2. 调 list_block_packs 看有哪些现成电路区块包：先读每个区块的 designGuide（summary/principle 原理、partsWhy 零件为什么存在、nonNegotiable 功率底线、flexibleNotes 可变通的点）和 removableGroups（允许整组省掉的功能支路白名单），再看 parts、ports、verifiedLevel；如需插现成模块也调 list_slot_packs（插排卡槽机械与针序固定，整块直接复用）。优先复用区块原理，不死搬整块板，也不要从零乱配功率件。', // @接口
      '3. 布局规划与端口净空（写表前先做，不要只会流式默认排布）：先让我确认或向我说明线从哪边插、电从哪进、板子往哪固定、装什么外壳；规划对外端口/接口开口朝哪条板边（朝板外不朝板心）以及正前方净空走廊（USB-A ≥15mm、USB-C ≥12mm、KF301 螺丝端子螺丝刀/接线侧 ≥12mm、DC 圆头 ≥15mm，走廊内不放高件）。冲突优先级记住：接口/外壳/安装孔位置 ＞ 安全间距 ＞ 电源换流回路与陶瓷旁路电容贴紧芯片 ＞ GND 整片铺铜不乱割地 ＞ 铝电解/晶振等怕热件离热源 ≥5mm ＞ 功能分区聚拢 ＞ DFM 好焊朝向统一 ＞ 对齐美观（美观最低，不压倒前面任何一级）。',
      '4. 写连线表：blocks:[{ "id": "实例名", "pack": "区块包id", "originMm": [x, y] }]，可按原理在边界内加 omitGroups:["led-indicator"] 这类白名单支路裁剪、partShiftMm:{"JUSB":[dx,dy]}（单位 mm，单轴≤20mm，只挪位置不改电气连线）适配外壳，再用 originMm/rotation 规划贴边与朝向；slots 可空或放卡槽。nets 用对象简写，区块只连对外端口名（例如 "电源1.OUT_3V3"），不要引用区块内部未暴露的脚。含电源区块时守住 Buck（降压型开关电源，靠开关管高速通断加电感储能平均出低电压）换流回路最短、续流二极管和高频陶瓷电容贴芯片等功率底线。', // @接口
      '5. 调 validate_wiring_table：若两个不同电源网络经区块内部短路报错、端口名写错或 omitGroups 不在白名单，按提示和 removableGroups 白名单修正。若需求超出区块现成电压/电流/接口能力，先用命令行脚手架 node carrier-mcp/cli.mjs derive-block --from <区块包id> --id <新id> 生成派生草稿与核对清单（默认放 block-packs/_draft/ 不会被自动加载），按清单改器件/ports 的 voltage/maxCurrentA/voltageRangeV 与 thermalModel，真实核实 LCSC 与脚序、保持 verifiedLevel:"L0-reference"，再把文件移到自定义目录并传 blockPacksDirs 加载，绝不硬改固定电压芯片或乱删功率件。若因区块参考图未实测（L0/L1）被拦截，先向我说明风险，经我同意后设 allowUnverifiedPinout:true 并保留提醒丝印。修错时不要把连接器挪到开口被挡或开口朝板心的位置。', // @接口
      '6. validate_wiring_table 返回 ok:true 后，看 electricalChecks 电气核算提醒：电压不匹配（VOLTAGE_MISMATCH）/电流超预算（CURRENT_BUDGET_EXCEEDED）/输入超窗口（INPUT_WINDOW_EXCEEDED）/线性稳压发热（THERMAL_DISSIPATION），按 hint 改接法或降额，不要硬接（只提醒不阻断 ok，但要在汇报里如实说明）。再检查 warnings 和 layoutChecks 里的布局提醒（PORT_FRONT_BLOCKED 端口前方遮挡、PORT_EDGE_SETBACK 插座缩在板内、INSTANCE_BOX_OVERLAP 外框重叠、LAYOUT_SPRAWL 布局过散，以及 DECOUPLING_CAP_FAR 去耦电容离芯片远、ELECTROLYTIC_NEAR_HOT 铝电解贴热源、POWER_TRACE_WIDTH 大电流线宽建议等；不影响 ok，但出板前要处理），优先调 originMm 或区块实例的 partShiftMm（不拉长换流回路）解决并重新校验后再 build_carrier_pcb 出板（独立隐藏会话），核对 netVerification.ok、autoRouting.success 和截图。', // @接口
      '7. 汇报工程路径、截图、端口连线清单、验证结果与未实测风险（不说成实物已验证）；并单列一段“端口插拔与布局检查结论”，逐个对外端口说明开口朝向、前方净空 mm 数与遮挡处理结果，说明下单前是否需在 EDA 手动补 M3 安装孔（本工具不自动放孔）、微调板框让 USB/DC 母座前嘴探出 0.5~1mm、在 3D 预览核对插拔与外壳开孔并跑 DRC，丝印 +/- 与脚名需在塑料壳外可见不压焊盘。完整准则见包内 DESIGN-RULES.md。',
      '',
      '我的需求：',
      args.requirement || '（未填写，请先问我需要什么功能模块和供电电压）'
    ].join('\n')
  },
  {
    name: 'repair-wiring-errors',
    description: '把 validate_wiring_table 返回的错误（errors + issues）转成最小改动的修正版连线表并重新校验（最多3轮）',
    arguments: [
      { name: 'planJson', description: '当前未通过校验的连线表 JSON 字符串', required: true },
      { name: 'errorsJson', description: 'validate_wiring_table 返回的 errors / issues 内容', required: true }
    ],
    build: (args) => [ // @接口
      '请修复下面这份连线表 JSON，只改导致报错的部分，保留其余槽位、区块和网络不动，不要整份推倒重写。',
      '先阅读 issues 里的 path（出错位置）、code（错误码）、options（可选正确信号名）、hint（修改建议），逐项改对后调 validate_wiring_table 重新校验，直到 ok:true 或重试满 3 轮。',
      '铁律：不要为了让校验通过而把脚随便接到别的信号上（不确定的信号先查 list_slot_packs / list_block_packs，或停下来问我）；绝不把 B+/B-/M+/M- 加进网络；未经我同意不要擅自打开 allowUnverifiedPinout。修字段时也不要为了消除报错而把连接器挪到开口被挡或开口朝板心的位置；布局提醒看返回的 layoutChecks / warnings（如 PORT_FRONT_BLOCKED、INSTANCE_BOX_OVERLAP），需要时优先用 originMm 调整位置。区块报 omitGroups 或零件引用（partShiftMm 的 ref 等）错误时，用 list_block_packs 查该区块 removableGroups 白名单组名与 parts 里的零件 ref，不要试图绕过白名单删功率件。',
      '',
      '当前连线表：',
      args.planJson || '{}',
      '',
      '校验报错：',
      args.errorsJson || ''
    ].join('\n')
  }
];
const promptMap = new Map(PROMPTS.map((p) => [p.name, p]));

function writeMessage(obj, framed) {
  const body = JSON.stringify(obj);
  if (framed) {
    const len = Buffer.byteLength(body, 'utf8');
    process.stdout.write('Content-Length: ' + len + '\r\n\r\n' + body);
  } else {
    process.stdout.write(body + '\n');
  }
}

function sendResult(id, result, framed) {
  writeMessage({ jsonrpc: '2.0', id, result }, framed);
}

function sendError(id, code, message, framed) {
  writeMessage({ jsonrpc: '2.0', id, error: { code, message } }, framed);
}

async function handleRequest(msg, framed) {
  if (!msg || typeof msg !== 'object') return;
  const method = msg.method;
  const id = msg.id;
  const isNotification = id === undefined || id === null;

  if (method === 'initialize') {
    sendResult(id, {
      protocolVersion: (msg.params && msg.params.protocolVersion) || PROTOCOL_VERSION_FALLBACK,
      capabilities: { tools: { listChanged: false }, prompts: { listChanged: false }, resources: { listChanged: false } },
      serverInfo: { name: 'lceda-carrier-mcp', version: '1.2.0' },
      instructions: SERVER_INSTRUCTIONS
    }, framed);
    return;
  }
  if (method === 'ping') {
    if (!isNotification) sendResult(id, {}, framed);
    return;
  }
  if (typeof method === 'string' && method.startsWith('notifications/')) return;

  if (method === 'resources/list') {
    if (!isNotification) sendResult(id, { resources: listComponentResources() }, framed);
    return;
  }
  if (method === 'resources/read') {
    if (isNotification) return;
    const uri = msg.params && msg.params.uri;
    const res = readComponentResource(uri);
    if (!res) {
      sendError(id, -32002, 'Resource not found: ' + String(uri) + '，可用 resources/list 查看全部资源 URI', framed);
      return;
    }
    sendResult(id, { contents: [{ uri: res.uri, mimeType: res.mimeType, text: res.text }] }, framed);
    return;
  }
  if (method === 'prompts/list') {
    if (!isNotification) {
      sendResult(id, { prompts: PROMPTS.map((p) => ({ name: p.name, description: p.description, arguments: p.arguments })) }, framed);
    }
    return;
  }
  if (method === 'prompts/get') {
    if (isNotification) return;
    const p = msg.params && promptMap.get(msg.params.name);
    if (!p) { sendError(id, -32602, 'Unknown prompt: ' + (msg.params && msg.params.name), framed); return; }
    const args = (msg.params && msg.params.arguments) || {};
    sendResult(id, {
      description: p.description,
      messages: [{ role: 'user', content: { type: 'text', text: p.build(args) } }]
    }, framed);
    return;
  }

  if (method === 'tools/list') {
    sendResult(id, {
      tools: TOOLS.map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema }))
    }, framed);
    return;
  }

  if (method === 'tools/call') {
    const name = msg.params && msg.params.name;
    const tool = toolMap.get(name);
    if (!tool) { sendError(id, -32602, 'Unknown tool: ' + name, framed); return; }
    const args = (msg.params && msg.params.arguments) || {};
    try {
      const out = await tool.handler(args);
      sendResult(id, {
        content: [{ type: 'text', text: typeof out === 'string' ? out : JSON.stringify(out, null, 2) }]
      }, framed);
    } catch (e) {
      sendResult(id, {
        content: [{ type: 'text', text: JSON.stringify({ ok: false, error: String(e && e.message || e) }, null, 2) }],
        isError: true
      }, framed);
    }
    return;
  }

  if (!isNotification) sendError(id, -32601, 'Method not found: ' + String(method), framed);
}

let buf = Buffer.alloc(0);
process.stdin.on('data', (chunk) => {
  buf = Buffer.concat([buf, chunk]);
  while (true) {
    // strip leading blank lines
    let start = 0;
    while (start < buf.length && (buf[start] === 10 || buf[start] === 13)) start++;
    if (start > 0) buf = buf.subarray(start);
    if (buf.length === 0) return;

    if (buf.toString('utf8', 0, 15).toLowerCase().startsWith('content-length:')) {
      const he = buf.indexOf('\r\n\r\n');
      if (he < 0) return;
      const header = buf.toString('utf8', 0, he);
      const m = header.match(/content-length:\s*(\d+)/i);
      if (!m) { buf = buf.subarray(he + 4); continue; }
      const len = parseInt(m[1], 10);
      if (buf.length < he + 4 + len) return;
      const bodyStr = buf.toString('utf8', he + 4, he + 4 + len);
      buf = buf.subarray(he + 4 + len);
      try { handleRequest(JSON.parse(bodyStr), true); } catch (e) { process.stderr.write('[lceda-carrier-mcp] parse error: ' + e.message + '\n'); }
    } else {
      const nl = buf.indexOf(10);
      if (nl < 0) return;
      const line = buf.toString('utf8', 0, nl).replace(/\r$/, '');
      buf = buf.subarray(nl + 1);
      if (!line.trim()) continue;
      try { handleRequest(JSON.parse(line), false); } catch (e) { process.stderr.write('[lceda-carrier-mcp] bad line: ' + e.message + '\n'); }
    }
  }
});

process.stdin.on('end', () => { process.exit(0); });
process.stderr.write('[lceda-carrier-mcp] stdio server started, tools=' + TOOLS.length + ', prompts=' + PROMPTS.length + '\n');
