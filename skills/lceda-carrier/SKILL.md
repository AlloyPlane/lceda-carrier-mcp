---
name: lceda-carrier
description: 在嘉立创EDA专业版里自动拼画扩展板与电源板：插排卡槽包（排母插座插现成模块）与电路区块包（LM2596 降压、AMS1117 稳压等成熟电路直接焊主板）选型、连线表编写、元器件极性与电平匹配核查、布局净空与电气核算自纠、漏接电源/地与串口 I2C 配对自动核对、一键建工程画原理图 PCB 自动布线与逐焊盘网络核对。当用户要画扩展板/载板/底板、把 ESP32 等模块插排母、复用电源电路区块、用嘉立创EDA(LCEDA / 嘉立创EDA专业版) 自动出 PCB 工程时使用。
---

# 嘉立创扩展板出板技能（lceda-carrier）

## 安全红线（最高优先级，任何时候不越线）
1. **大电流分代**：`B+`/`B-`/`M+`/`M-` 永不进插排卡槽针脚（代码硬拦无开关）；集成板区块功率端口可按声明电流接功率走线，但必须满足线宽按电流加粗、回路短、强弱电隔离。同一物理脚不进两个不同网络；多路 5V 正极板内绝不互并只共 GND。
2. **未核不绕**：针序未核（`PINOUT_UNVERIFIED`）或 `L0-reference` 未实测被拦截时，先向用户说明风险并获同意后才传 `allowUnverifiedPinout:true`（板上自动印待核丝印），绝不擅自绕过。
3. **不动用户现场**：默认 `build_carrier_pcb` 独立隐藏会话建板、干完销毁；绝不修改用户当前打开的 EDA 窗口或已有工程（如 `Siming2MPU8P`），改已有工程或覆盖文件必须先征得同意。多块板并发可各自开独立会话，但严禁共用 `sessionId`、工程或 `screenshotPath`。
4. **不编造**：不编 LCSC 编号、`deviceUuid`、封装脚序或模块针序；拿不准请用户拍实物丝印照片。不删续流二极管/输入电容等功率主件，不把固定电压芯片（如 LM2596S-5.0）硬改输出电压。
5. **跳帽提醒**：PCA9685 独立供舵机电时必须提醒用户拔除 `VCC↔V+` 跳帽。对外交付文档不写个人隐私，作者署名统一 AlloyPlane。

## 查资料省上下文规则（防一搜几万字撑爆上下文）
- 查项目文档/规则**先跑本地检索**：`node <cli路径> search-docs "关键词或一句问题" --limit 3`（只搜现行有效文档，默认返回 ≤6KB 片段与行号区间；历史调研归档加 `--all`）。不要对「自动布线/大电流」等宽泛词做全文 Grep，不要整篇 Read 超过 20KB 的 md。
- MCP 资源优先读**分章** URI（2.4～5KB）；整本 `lceda-carrier://guide/component-basics`（36KB）与 `lceda-carrier://guide/pcb-routing`（50KB）仅在确需通览时读。详细分册按需读同目录 `references/pinout-electrical.md`、`references/routing-verification.md`、`references/delivery-checklist.md`、`references/wiring-intent-check.md`（连线意图检查码表，若本地存在）。

## 工具箱入口
- **MCP（优先）**：找后缀为 `check_environment`、`list_slot_packs`、`list_block_packs`、`validate_wiring_table`、`build_carrier_pcb`、`auto_route_pcb`、`run_eda_js` 的 7 个工具（前缀随客户端而异；dsh 原生插件中为 `carrier_*` 对应工具）。
- **CLI（无 MCP 时）**：`node <cli路径>`（`<cli路径>` 在插件形态为 `<插件根>/runtime/cli.mjs`，普通安装为 `<安装根>/carrier-mcp/cli.mjs`，stdout 恒为单个 JSON）：
  - `packs` 查货架、`validate --plan f.json` 离线校验、`ir --plan f.json` 看中间格式、`build --plan f.json --out 图.png` 出板（须用户同意）、`derive-block --from <id> --id <新id>` 派生区块草稿、`search-docs` 查文档。
  - `--allow-unverified` 仅在用户明确同意后加。`--help`/`help` 看全部参数。

## 标准作业流程（按顺序走，别跳步）
1. **体检与问清边界**：调 `check_environment`（`ok:true` 看 `exePath` 与 `aliveSessions`）。问清：线从哪边插/电从哪进、装什么外壳与固定方式（M3 孔）、几伏供电与多大电流。
2. **挑积木不造型号**：
   - `slots` 放插排卡槽（整块复用，针序固定）；`blocks` 放电路区块（原理级复用，先读 `list_block_packs` 的 `designGuide` 与 `removableGroups`）。
   - 裁剪只能写白名单组名到 `omitGroups`；微调只能用 `partShiftMm:{零件ref:[dx,dy]}`（单轴 ≤20mm，不改电气连线）。
   - 超区块电压/电流/接口能力时走 `derive-block` 派生草稿（落 `_draft/` 不自动加载），核实真实 LCSC 与封装脚序后移到自定义目录用 `blockPacksDirs` 加载，标 `verifiedLevel:"L0-reference"`。缺卡槽包时向用户要素材，不硬编。
   - **视觉核针序（有实物照片必做）**：用户给了模块正面/背面丝印照片时，逐脚对照 `list_slot_packs` 返回的 `pinMapByPinNumber`（脚号→信号名）。发现不一致：不要改连线表迁就包，而是按照片修模块包 `pinMap`（或新建包放自定义目录用 `packsDirs` 加载），再写 `datasheetPins`（官方引脚表）让校验器自动互查；没照片就按红线 2 处理，绝不凭记忆猜脚序。
3. **布局规划后写最简连线表**：
   - 先定接口贴哪条板边（`originMm:[x,y]`、`rotation`）、前方净空：USB-A ≥15mm、USB-C ≥12mm、KF301 ≥12mm、DC ≥15mm、排针上方 10～15mm；优先级：接口/安装孔 > 安全间距 > 换流回路与陶瓷去耦贴紧 > GND 整片铺铜 > 怕热件离热源 ≥5mm > 功能聚拢 > 好焊朝向 > 美观。
   - `nets` 用对象简写 `{"3V3":["电源1.OUT_3V3","主控.3V3"]}`；区块只连对外 `ports` 端口名，不连内部零件脚。
   - 每个接了线的模块都要写电源网和 GND 网；确实故意不接的脚（模块自带 USB 供电、备用功能脚）写进顶层 `nc:["主控.5V","主控.RST"]`（或槽位级 `slots[i].nc:["RST"]` 相对引用），这是“故意不接”的显式声明，不要靠漏写蒙混。
4. **离线自纠（`validate_wiring_table`，秒级不开 EDA）**：
   - `ok:false` 只按 `issues` 的 `path`/`code`/`options`/`hint` 改出错字段重试，最多 3 轮，不整份重写、不偷开 `allowUnverifiedPinout`。
   - `wiringChecks` 是“该连的线有没有漏、接法对不对”的机器核对（详见 `references/wiring-intent-check.md`）。`blocking:true` 表示漏接或接错，必须补线或改接法：`POWER_NOT_CONNECTED`/`GND_NOT_CONNECTED`（漏电源/漏共地）、`UART_TX_TX_CONNECTED`（串口要 TX→RX 交叉）、`I2C_SDA_SCL_SHORTED`、`SPI_MISO_MOSI_SHORTED`、`LOGIC_OVERVOLTAGE`（3.3V 脚接 5V）、`NC_PIN_CONNECTED`（声明不接却接了）、`PACK_PINMAP_DATASHEET_MISMATCH`（包脚表与官方引脚表不符，回头核针序）。**不要用 `options.strictWiring:false` 或 `intentCheck:false` 关检查来过关**，除非用户明确要求。
   - `ok:true` 后仍须看 `wiringChecks` 里的 warn 级（`PIN_UNDECLARED_UNCONNECTED` 功能脚空着未声明、`I2C_BUS_INCOMPLETE` 只接了 SDA 没接 SCL）、`layoutChecks` 与 `electricalChecks`（只警告不阻断，但必须处理或向用户解释）：
     - `layoutChecks`：`PORT_FRONT_BLOCKED`（走廊被挡）、`PORT_EDGE_SETBACK`（母座缩板内）、`INSTANCE_BOX_OVERLAP`（外框重叠）、`LAYOUT_SPRAWL`（过散）、`DECOUPLING_CAP_FAR`（盒边 >8mm，建议 3～5mm）、`ELECTROLYTIC_NEAR_HOT`（离热源 <5mm）、`POWER_TRACE_WIDTH`（主干线宽建议，按建议在 EDA 加粗，别一键猛拉所有细线）。
     - `electricalChecks`：`VOLTAGE_MISMATCH`、`CURRENT_BUDGET_EXCEEDED`、`INPUT_WINDOW_EXCEEDED`、`THERMAL_DISSIPATION`。
5. **用户同意后出板（`build_carrier_pcb`）**：
   - 默认 `isolatedSession:true`、`headless:true`、`keepSessionOpen:false`。用户想亲眼看 AI 在界面里画，可传 `headless:false, keepSessionOpen:true`（仍是独立新窗口，不碰现有工程）。
   - `viaPanel:true` 面板直连：先 `check_environment` 传 `startPanelBridge:true` 拿本机配对令牌让用户在面板连接；强制新建工程，单飞串行。`viaPanel` 只自动做逐焊盘核对（`verification` 为 `null`），汇报不得宣称四重核对全部自动通过。未连接报 `PANEL_NOT_CONNECTED` 时按 `hint` 引导连接或改用可见窗口模式。
   - 超时或失败先只读确认工程/阶段落盘状态，严禁原参盲重导致重复建板。
   - **看渲染图复核（出板后必做）**：用 Read 打开 `screenshotPath`，对照连线表检查：器件朝向与接口是否朝板外、丝印脚号是否印在对应焊盘旁且不压焊盘、有没有明显断线。`verification.silkLabels` 报 `SILK_LABEL_MISALIGNED`/`MISSING`/`FAR`/`OVER_PAD` 时按坐标定位整改。
   - **出错自纠闭环（最多 3 轮）**：读 `issues`/`verification.issues` 的 `code`+`x`/`y`+`hint` → 只改出错字段（连线表或 `originMm`/`partShiftMm`）→ 重新 validate → 重新 build。同一错误连续 2 次没消掉就停下来向用户求助，不要原参重发、不要整份重写。

## 验收诚实与交付汇报
- **只有同时满足才算自动出板成功**：`stage==="done"`、`ok===true`、`netVerification.ok===true`（`mismatches` 为空）、`autoRouting.success===true` **且 `failedNets` 为空（`autoRouteCheck.ok===true`）**，`verifyPcb` 未关（默认开启）时 `verification.ok===true`。任一不过如实报失败原因与坐标，严禁谎报。
- `verification` 中 `POWER_RAIL_SHORT`/`COPPER_SHORT` 是短路红线必改；`silkLabels`（丝印脚号是否落在对应焊盘旁）已计入 `verification.ok`。排障细节见 `ROUTING-GUIDE.md` 或 `references/routing-verification.md`。
- **汇报必须含**：工程与截图路径、位号归属与尺寸、网络核对与布线结果、`wiringChecks` 里 warn 级提醒的逐条结论（哪些脚确认故意不接）、未消 `warnings`、端口朝向与净空结论、板上「待核/未实测」丝印说明，以及下单前人工核对清单：补 M3 孔（工具不自动放孔）、矩形板框按需微调前嘴探出 0.5～1mm、跑 DRC 与按实物丝印照片核对针序/极性、3D 核对外壳开孔、电源分路只共 GND 与 PCA9685 跳帽、L0 首块限流上电。完整清单见 `references/delivery-checklist.md`。
