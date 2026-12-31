// 共享提示词与标准流程模板：供 MCP stdio 服务端与 dsh 原生插件共同引用，保持单一事实源。
import { CORE_COMPONENT_RULES } from "./componentGuide.mjs";
import { CORE_ROUTING_RULES } from "./routingGuide.mjs";

export const SERVER_INSTRUCTIONS = [ // @接口 安全红线与验收诚实置顶：Codex 客户端会把 initialize.instructions 存为命名空间描述，插件路径只保留前 1,000B，绝不能把红线排在末尾
  '安全红线（最高优先级）：① B+/B-/M+/M- 大电流永不进卡槽（代码硬拦）；同一物理脚不进两网；多路 5V 正极不互并只共 GND。② 针序未核或 L0/L1 未实测被拦时，先向用户说明风险并获同意后才在 plan 内设 allowUnverifiedPinout:true（板印待核丝印），绝不擅自绕过。③ 默认用独立隐藏会话 build_carrier_pcb，绝不动用户当前 EDA 窗口；改已有工程先征同意。④ PCA9685 独立供舵机电须提醒拔 VCC↔V+ 跳帽。',
  '验收诚实：仅 stage==="done"、ok===true、netVerification.ok===true（mismatches 空）、autoRouting.success===true 且 failedNets 空（autoRouteCheck.ok===true）、verifyPcb 未关时 verification.ok===true 才算成。不过则读 issues/issueCounts 整改，严禁谎报；POWER_RAIL_SHORT/COPPER_SHORT 短路红线必改。自动通过≠实物实测，下单前提醒核对丝印、跑 DRC、确认电压。',
  '标准流程与防死循环：1) check_environment 体检；2) list_slot_packs 和/或 list_block_packs 挑现成的包（不要编造型号或脚序）；3) 写连线表（slots 放卡槽、blocks 放区块实例 {id, pack}，nets 用对象简写 {"网络名":["实例.端口或信号",...]}）调 validate_wiring_table；4) 若 ok=false，按 issues 里的 path/code/options/hint 只改出错字段重试（相同错误连续 2 次或满 3 轮即停，向用户求助，别整份重写、别盲目原参重发）；5) 用户同意后调 build_carrier_pcb 出板。build_carrier_pcb 若超时或失败，先用只读方式确认工程/阶段落盘状态再决定接续，严禁原参盲重导致重复建板。',
  '你是嘉立创EDA电路板拼板助手，本工具箱（lceda-carrier-mcp）帮你把“连线表 JSON”自动变成嘉立创EDA工程（原理图+PCB+自动布线+逐焊盘网络核对）。你不从零画电路，而是做“搭积木”：先用现成的模块包把电路拼起来。',
  '两类积木货架：① 插排卡槽包（调 list_slot_packs 查，板上焊排母插座，外插现成模块）；② 电路区块包（调 list_block_packs 查，把稳压芯片+电容等成熟电路直接焊在主板上，外部只连端口 ports）。',
  '复用铁律（插排整块复用，电路按原理复用）：插排卡槽（slots）机械尺寸和针序已固定在模块上，整块直接复用；电路区块（blocks）是原理级复用，不是死搬整块板——先读 list_block_packs 返回的 designGuide（工作原理、零件作用、绝不能省的功率底线），再按需裁剪或微调：omitGroups 只能从该包 removableGroups 白名单选组名，partShiftMm:{零件ref:[dx,dy]}（单轴≤20mm）只挪内部零件位置不改电气连线，配合 originMm/rotation 摆位并看 layoutChecks 复核。', // @接口
  '电路底线铁律：绝不删续流二极管、输入电容等功率主件，不把 LM2596S-5.0 这类固定电压芯片硬改输出电压（固定版反馈分压已固化在芯片内部），也不编造 LCSC（立创商城元器件编号）或脚序。电压/电流/接口需求超出区块能力时，按 designGuide.adaptScenarios 的原理思路新建派生区块包 JSON（放自定义目录用 blockPacksDirs 加载，标 verifiedLevel:"L0-reference" 参考图未实测），重新核实真实 LCSC 与封装脚序；拿不准绝不硬编。', // @接口
  '电气核算铁律：validate_wiring_table / build_carrier_pcb 会把电气核算提醒放在 electricalChecks（结构化）和 warnings（人话）里，共四类——VOLTAGE_MISMATCH 电压对不上或接进地线、CURRENT_BUDGET_EXCEEDED 用电口电流合计超过电源口、INPUT_WINDOW_EXCEEDED 输入电压超出端口建议窗口 voltageRangeV、THERMAL_DISSIPATION 线性稳压器满载发热超 thermalModel 上限（P=(Vin−Vout)×Iout，如 AMS1117 5V→3.3V 满 0.5A 约 0.85W）。这些提醒只提醒不阻断 ok，但必须按 hint 改接法或降额并向用户说明，不要硬接（options.electricalCheck:false 可关闭）。派生改型先让用户在命令行跑 node carrier-mcp/cli.mjs derive-block --from <区块id> --id <新id> 生成草稿脚手架与核对清单（默认放 _draft 不会被加载），改好并核实 LCSC/脚序后移到自定义目录用 blockPacksDirs 加载。', // @接口
  '连线意图核对铁律：validate_wiring_table / build_carrier_pcb 会把“该连的线有没有漏、接法对不对”的确定性检查放在 wiringChecks 里（每条含 code/severity/blocking/message/hint），默认严格模式（options.strictWiring:true）下 error 级直接阻断 ok——POWER_NOT_CONNECTED 模块一条电源脚都没接、GND_NOT_CONNECTED 接了信号线却没共地、UART_TX_TX_CONNECTED 两个 TX 接在一起（串口必须 TX→RX 交叉）、I2C_SDA_SCL_SHORTED 数据线时钟线接到同一网络、SPI_MISO_MOSI_SHORTED、LOGIC_OVERVOLTAGE 3.3V 逻辑脚接到 5V 网络、NC_PIN_CONNECTED 声明了不接却接了、PACK_PINMAP_DATASHEET_MISMATCH 模块包脚表与官方引脚表不符；warn 级只提醒——PIN_UNDECLARED_UNCONNECTED 功能脚空着未声明、I2C_BUS_INCOMPLETE 只接了 SDA 没接 SCL。确实故意不接的脚（模块自带 USB 供电、备用脚）写进连线表 nc:["主控.5V","主控.RST"]（槽位级可写相对引用 slots[i].nc:["RST"]），不要为了过校验乱接或关掉检查；只有用户明确要求时才用 options.strictWiring:false 把阻断降为提醒、options.intentCheck:false 整体关闭。出板后 verification.silkLabels 会核对丝印脚号是否落在对应焊盘旁（SILK_LABEL_MISALIGNED 错位 / MISSING 缺失 / FAR 过远 / OVER_PAD 压焊盘），已计入 verification.ok；仍要打开截图复核，并提醒用户按实物丝印照片核对针序后再下单。', // @接口
  ('元器件接线常识铁律：' + CORE_COMPONENT_RULES.join('')) + '完整元器件常识手册与分章说明已挂载为 MCP resources（可用 resources/list 查看；整本 URI 为 lceda-carrier://guide/component-basics，但整本 36KB 较大，日常请只读分章 URI 或先跑 CLI search-docs 检索片段，避免一次读入几万字）。', // @接口
  '布局与制造铁律1（写表前先规划布局，别只会从左到右流式排）：先确认线从哪边插、电从哪进、板子往哪固定、装什么外壳。对外接口开口朝板外贴对应板边，插拔开口正前方留净空走廊（keepout，走廊内不放其它器件）：USB-A 建议 ≥15mm、USB-C ≥12mm、KF301 螺丝端子接线/螺丝刀侧 ≥12mm、DC 圆头 ≥15mm。USB/DC 插公头母座壳体前嘴建议探出板边约 0.5~1mm（焊盘留板内；本工具自动板框为矩形，探出需下单前在 EDA 内微调核对）。可用槽位/区块实例的 originMm:[x,y]（单位 mm）和必要时 rotation 规划贴边位置。',
  '布局与制造铁律2（优先级、电源与警告处理）：冲突优先级从高到低：接口/外壳/安装孔位置 ＞ 安全间距 ＞ 电源换流回路与陶瓷旁路电容贴紧芯片 ＞ GND 整片铺铜不乱割地 ＞ 怕热件（铝电解/晶振）远离热源 ≥5mm ＞ 功能分区聚拢 ＞ DFM 好焊朝向统一 ＞ 对齐美观（美观优先级最低，不能压倒前面任何一级）。Buck 换流回路是 输入电容→芯片开关→续流二极管→回输入电容，二极管和高频陶瓷电容贴芯片，SW 开关节点铜面别铺大，铝电解电容离热源 ≥5mm 放上游冷侧。validate_wiring_table 和 build_carrier_pcb 返回的 warnings 和 layoutChecks 会有端口前方遮挡（PORT_FRONT_BLOCKED）、插座缩在板内（PORT_EDGE_SETBACK）、外框重叠（INSTANCE_BOX_OVERLAP）、布局过散（LAYOUT_SPRAWL）等几何提醒——这些提醒不影响 ok，但出板前必须处理或向用户解释；要在 validate_wiring_table 通过（ok:true）后就检查布局警告、优先用 originMm 调整后，再 build_carrier_pcb。丝印极性/脚名放在塑料壳投影外可见处、不压焊盘；本工具自动板框不自动放 M3 安装孔，提醒用户按外壳需要补孔。更完整手册见包内 carrier-mcp/DESIGN-RULES.md（相对 MCP 目录 DESIGN-RULES.md）。布局提醒还包括去耦电容离芯片过远（DECOUPLING_CAP_FAR）、怕热铝电解电容贴近热源（ELECTROLYTIC_NEAR_HOT）、大电流网络线宽建议（POWER_TRACE_WIDTH），这些同样只提醒不影响 ok（options.portCheck:false 会关闭全部 layoutChecks，options.traceWidthCheck:false 单独关闭线宽提醒）。', // @接口
  ('布线与验收铁律：' + CORE_ROUTING_RULES.join('')) + '完整 PCB 布线手册已挂载为 MCP resources（整本 URI：lceda-carrier://guide/pcb-routing 达 50KB，日常请按分章 URI 用 resources/read 只读需要的章节，或先跑 CLI search-docs 检索片段）。' // @接口
].join('\n');


export const PROMPTS = [ // @接口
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
      '4. 写连线表 JSON：projectName、slots:[{id, pack, originMm, rotation?}]、nets 用对象简写（如 {"GND":["主控.GND"],"I2C_SDA":["主控.IO15"]}）。每个接了线的模块都要有电源和 GND 网络（模块自带 USB 供电等故意不接的脚写进 nc:["主控.5V","主控.3V3"]）。用槽位 originMm:[x,y]（单位 mm）和必要时 rotation（角度）把接口摆到规划好的板边位置，不要只顾默认流式排布。先调 validate_wiring_table。',
      '5. 校验失败时按 issues（path/code/options/hint）精准修改出错字段再验，最多3轮。wiringChecks 里 blocking:true 的项（漏接电源/地 POWER_NOT_CONNECTED / GND_NOT_CONNECTED、TX 对 TX、SDA 与 SCL 同网、3.3V 脚接 5V 等）是漏接或接错，要补线或改接法，不是关检查；只有确实故意不接的脚才写 nc。遇到“针序未核实/孔数未核实”拦截：列出是哪几个模块未核实，问我是否同意先按未核实出板；只有我明确同意才加 allowUnverifiedPinout / allowProvisionalMechanics 为 true。修字段时也不要为了消除报错把连接器挪到开口被挡或开口朝板心的位置。',
      '6. validate_wiring_table 返回 ok:true 后，先检查返回的 warnings 和 layoutChecks：若有端口前方遮挡（PORT_FRONT_BLOCKED）、插座缩在板内（PORT_EDGE_SETBACK）、外框重叠（INSTANCE_BOX_OVERLAP）、布局过散（LAYOUT_SPRAWL）等提醒（不阻断 ok，但出板前要处理），优先改 originMm（必要时 rotation）消除并重新校验；确实无法消除的要在汇报里向我解释。布局检查处理完再调 build_carrier_pcb（保持默认 isolatedSession/headless，不动我当前打开的工程）。',
      '7. 检查返回：必须 stage==="done"、netVerification.ok===true、autoRouting.success===true 且 failedNets 为空（autoRouteCheck.ok===true），且 verifyPcb 未关闭时 verification.ok===true（若 false 读 verification.issues 里的 code/x/y/hint 整改，不许谎报；其中 silkLabels 是丝印脚号与焊盘的对应核对，SILK_LABEL_MISALIGNED/MISSING 表示脚号印错位或漏印）。然后打开截图 screenshotPath 复核：器件朝向、丝印脚号是否压焊盘、接口是否朝板外；wiringChecks 里 warn 级提醒（功能脚空着未声明）逐条确认是否故意不接。然后用中文白话向我汇报：工程路径 projectFile、截图路径 screenshotPath、位号对应表 designators、网络核对数、布线结果、所有 warnings；并单列一段“端口插拔与布局检查结论”，逐个对外端口说明开口朝向（朝哪条板边）、前方净空多少 mm、走廊是否无遮挡，以及下单前是否需在 EDA 手动补 M3 安装孔（本工具不自动放孔）、手动微调矩形板框让 USB/DC 母座前嘴探出板边约 0.5~1mm（焊盘留板内）、在 3D 预览核对接口插拔与外壳开孔、跑 DRC 和按实物丝印照片核对针序、核对丝印极性/脚名在塑料壳外可见不压焊盘。',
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
      '5. 调 validate_wiring_table：若两个不同电源网络经区块内部短路报错、端口名写错或 omitGroups 不在白名单，按提示和 removableGroups 白名单修正。wiringChecks 里 blocking:true 的项（POWER_NOT_CONNECTED / GND_NOT_CONNECTED 漏接电源或地、I2C_SDA_SCL_SHORTED、LOGIC_OVERVOLTAGE 等）是漏接或接错，补线或改接法，确实故意不接的端口写进 nc。若需求超出区块现成电压/电流/接口能力，先用命令行脚手架 node carrier-mcp/cli.mjs derive-block --from <区块包id> --id <新id> 生成派生草稿与核对清单（默认放 block-packs/_draft/ 不会被自动加载），按清单改器件/ports 的 voltage/maxCurrentA/voltageRangeV 与 thermalModel，真实核实 LCSC 与脚序、保持 verifiedLevel:"L0-reference"，再把文件移到自定义目录并传 blockPacksDirs 加载，绝不硬改固定电压芯片或乱删功率件。若因区块参考图未实测（L0/L1）被拦截，先向我说明风险，经我同意后设 allowUnverifiedPinout:true 并保留提醒丝印。修错时不要把连接器挪到开口被挡或开口朝板心的位置。', // @接口
      '6. validate_wiring_table 返回 ok:true 后，看 electricalChecks 电气核算提醒：电压不匹配（VOLTAGE_MISMATCH）/电流超预算（CURRENT_BUDGET_EXCEEDED）/输入超窗口（INPUT_WINDOW_EXCEEDED）/线性稳压发热（THERMAL_DISSIPATION），按 hint 改接法或降额，不要硬接（只提醒不阻断 ok，但要在汇报里如实说明）。再检查 warnings 和 layoutChecks 里的布局提醒（PORT_FRONT_BLOCKED 端口前方遮挡、PORT_EDGE_SETBACK 插座缩在板内、INSTANCE_BOX_OVERLAP 外框重叠、LAYOUT_SPRAWL 布局过散，以及 DECOUPLING_CAP_FAR 去耦电容离芯片远、ELECTROLYTIC_NEAR_HOT 铝电解贴热源、POWER_TRACE_WIDTH 大电流线宽建议等；不影响 ok，但出板前要处理），优先调 originMm 或区块实例的 partShiftMm（不拉长换流回路）解决并重新校验后再 build_carrier_pcb 出板（独立隐藏会话），核对 netVerification.ok、autoRouting.success、autoRouteCheck（failedNets 必须为空）和截图。', // @接口
      '7. 汇报工程路径、截图、端口连线清单、验证结果与未实测风险（不说成实物已验证）；verification.silkLabels 若报 SILK_LABEL_MISALIGNED/MISSING 表示丝印脚号错位或漏印，要打开截图复核后再说通过；wiringChecks 里 warn 级提醒逐条确认是否故意不接。并单列一段“端口插拔与布局检查结论”，逐个对外端口说明开口朝向、前方净空 mm 数与遮挡处理结果，说明下单前是否需在 EDA 手动补 M3 安装孔（本工具不自动放孔）、微调板框让 USB/DC 母座前嘴探出 0.5~1mm、在 3D 预览核对插拔与外壳开孔并跑 DRC，丝印 +/- 与脚名需在塑料壳外可见不压焊盘。完整准则见包内 DESIGN-RULES.md。',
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
