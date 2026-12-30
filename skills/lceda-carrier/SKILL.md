---
name: lceda-carrier
description: 在嘉立创EDA专业版里自动拼画扩展板与电源板：插排卡槽包（排母插座插现成模块）与电路区块包（LM2596 降压、AMS1117 稳压等成熟电路直接焊主板）选型、连线表编写、元器件极性与电平匹配核查、布局净空与电气核算自纠、一键建工程画原理图 PCB 自动布线与逐焊盘网络核对。当用户要画扩展板/载板/底板、把 ESP32 等模块插排母、复用电源电路区块、用嘉立创EDA(LCEDA / 嘉立创EDA专业版) 自动出 PCB 工程时使用。
---

# 嘉立创扩展板出板技能（lceda-carrier）

## 目标与交付物
把用户的白话需求（“用哪些模块、谁连谁、几伏供电”）变成可打开的嘉立创EDA专业版工程：
原理图 + PCB 摆位 + 中文丝印 + 自动布线 + 逐焊盘网络核对结果与截图路径。
诚实边界：自动出板通过 ≠ 实物打板通电验证通过；内置电路区块默认 `L0-reference`（参考图未实测：按官方参考电路画好并在电脑核对过网络，还没打板通电测过）。

## 1. 先找到工具箱（三种接入形态，任选可用的）
1. **MCP 已加载（优先）**：在可用工具里找名字以这 7 个后缀结尾的工具（前缀随客户端不同：dsh 里是 `mcp__lceda_carrier__check_environment`，其它客户端可能是 `mcp__lceda-carrier__check_environment` 或直接 `check_environment`）：
   - `check_environment`（查 EDA 路径、包数量与坏包）
   - `list_slot_packs`（查插排卡槽包货架）、`list_block_packs`（查电路区块包货架，含 `designGuide` 原理说明与 `removableGroups` 可裁剪白名单）
   - `validate_wiring_table`（离线校验连线表与布局/电气提醒，秒级返回，不开 EDA）
   - `build_carrier_pcb`（独立隐藏会话建工程出板）
   - `auto_route_pcb`（单独补自动布线）、`run_eda_js`（EDA 内执行 JS 的逃生口）
2. **命令行 CLI（没有 MCP 工具但有终端时）**：用 `node` 跑包里的 `cli.mjs`（先 `help` 看子命令）：
   - 若本 Skill 在插件目录 `<插件根>/skills/lceda-carrier/SKILL.md`：CLI 在 `<插件根>/runtime/cli.mjs`。
   - 若是普通安装：CLI 在 `<安装根>/carrier-mcp/cli.mjs`（安装根即 MCP 配置里 `server.mjs` 的上级目录）。
   - 常用：`node <cli路径> validate --plan 文件.json`、`node <cli路径> build --plan 文件.json --allow-unverified --out 图.png`（`--allow-unverified` 仅在用户明确同意后加）、`node <cli路径> derive-block --from <区块id> --id <新id>`。
3. **说明书（元器件常识与布局制造规则）**：
   - 支持 MCP `resources` 的客户端：先 `resources/list`，用 `resources/read` 按需读整本 `lceda-carrier://guide/component-basics` 或分章（`.../resistors`、`.../capacitors`、`.../packages`、`.../diodes-led`、`.../transistors-mos`、`.../inductors`、`.../power-supply`、`.../signal-buses`、`.../crystal-mistakes`）。
   - 不支持 resources 的客户端：直接读 MCP `server.mjs` 所在目录下的 `COMPONENT-GUIDE.md`（元器件手册）与 `DESIGN-RULES.md`（布局制造规则）。核心铁律已自动注入 MCP 服务 `instructions`，不用手抄。

## 2. 标准作业流程（按顺序走，别跳步）
1. **体检与问清边界**：调 `check_environment`。问清三件事：线从哪边插/电从哪进、装什么外壳或固定在哪（决定 M3 安装孔）、几伏供电和大概多大电流。
2. **挑积木，不编造型号**：
   - 插排卡槽（`slots`）放模块插座，机械尺寸和针序固定在模块上，整包复用。
   - 电路区块（`blocks`）放成熟电路，先读 `list_block_packs` 返回的 `designGuide` 与 `removableGroups`。要裁剪只能写白名单组名到 `omitGroups`；要挪位置只能用 `partShiftMm:{零件ref:[dx,dy]}`（单轴 ≤20mm，不改电气连线）。
   - 电压/电流/接口超区块能力时，不要硬改固定电压芯片或删续流二极管/输入电容；走 `derive-block` 派生新区块草稿（放 `_draft/` 不自动加载），改好并核实真实 LCSC 编号（立创商城元器件编号）与封装脚序后移入自定义目录用 `blockPacksDirs` 加载，保持 `verifiedLevel:"L0-reference"`。
3. **写连线表并规划布局**：`nets` 用对象简写最省事：`{"网络名":["实例.端口或信号", ...]}`。对外接口（USB/端子/DC 座）开口朝板外用 `originMm:[x,y]` 贴对应板边，USB-A 前留 ≥15mm、USB-C ≥12mm、KF301 端子 ≥12mm、DC 圆头 ≥15mm 插拔净空走廊（走廊内别摆其它器件）。
4. **离线自纠（validate_wiring_table）**：
   - `ok:false` 时只按 `issues` 里的 `path`/`code`/`options`/`hint` 改出错字段重试（最多 3 轮，别整份推翻重写）。
   - `ok:true` 后**必须**看三类提醒（都只警告不阻断，但必须处理或向用户解释）：
     - `layoutChecks`：端口前方遮挡 `PORT_FRONT_BLOCKED`、插座缩板内 `PORT_EDGE_SETBACK`、零件盒重叠 `INSTANCE_BOX_OVERLAP`、布局过散 `LAYOUT_SPRAWL`、去耦电容离芯片过远 `DECOUPLING_CAP_FAR`（盒边 >8mm，建议挪到电源脚旁 3~5mm 内）、怕热铝电解贴热源 `ELECTROLYTIC_NEAR_HOT`（盒边 <5mm）、大电流线宽建议 `POWER_TRACE_WIDTH`（按建议 mm 线宽在 EDA 里加粗主干，别一键把所有细线猛拉粗，否则间距告警会暴增）。
     - `electricalChecks`：`VOLTAGE_MISMATCH`（电压对不上/进地线）、`CURRENT_BUDGET_EXCEEDED`（用电超供电）、`INPUT_WINDOW_EXCEEDED`（输入超建议窗口 `voltageRangeV`）、`THERMAL_DISSIPATION`（线性稳压发热 `P=(Vin−Vout)×I` 超上限，如 AMS1117 5V→3.3V 满载 0.5A 约 0.85W，长时建议 0.3A 以内）。
5. **用户同意后出板（build_carrier_pcb）**：
   - 针序未核实或 `L0-reference` 参考图未实测被拦截时，**必须先向用户说明风险并得到同意**，才传 `allowUnverifiedPinout:true`（板上会自动印“针序待核/参考图未实测”丝印）。绝不自行绕过。
   - 默认走独立隐藏会话，不占用户正打开的 EDA 窗口；不要同时跑两个建板任务。
6. **验收与汇报**：
   - 只有 `stage==="done"`、`netVerification.ok===true`（`mismatches` 为空）、`autoRouting.success===true` 才算自动出板成功。任何一条不满足都如实说没成，附失败原因。
   - 汇报：工程路径、截图路径、端口与网络对应清单、尺寸、警告处理结果，并明确提醒用户下单前人工做四件事：核对丝印照片与极性、跑 DRC（设计规则检查，查线距与短路）并处理 `POWER_TRACE_WIDTH` 建议的主干线宽、确认 `lceda_carrier` 自动板框**不会自动放 M3 安装孔**需按外壳补孔、在 3D 预览核对 USB/DC 前嘴探出板边约 0.5~1mm 与外壳开孔。中文丝印用宋体，`GND` 写全。

## 3. 元器件接线常识速记（防烧板底线）
- **丝印码别算错单位**：电阻三位码 `103`=10kΩ、`000`/`0R`=0Ω；电容三位码单位是皮法 pF，`104`=0.1µF=100nF；电感丝印 `101`=100µH、`4R7`=4.7µH。电容耐压留 1.5~2 倍余量（5V 选 ≥10V，12V 选 ≥25V）。
- **极性别接反**：铝电解电容（圆柱罐）长腿正极、白色竖条侧负极，接反会鼓包炸开；二极管环带端是负极；LED 必须串限流电阻 `R=(V电源−Vf)/I`。
- **电平与总线**：3.3V 引脚别直接灌 5V 信号（先查是否 5V-tolerant 即“耐 5V”引脚）；UART 交叉连接（TX 接 RX）且 **GND 必须共地**；I2C 的 SDA/SCL 都要上拉电阻（常用 4.7kΩ）拉到对应逻辑电压 VCC，注意从机地址冲突。
- **大电流与发热**：电机/继电器/电磁阀等感性负载（断电产生反向高压尖峰的负载）线圈两端必须反向并联续流二极管；B+/B-/M+/M- 大电流线永不进卡槽（代码硬拦）；去耦 0.1µF 小陶瓷电容贴芯片电源脚；LDO 压差发热算不清就别超 0.3A；电感饱和电流留 ≥1.2 倍余量。

## 4. 安全红线（任何时候不越线）
- 不编造 LCSC 编号、deviceUuid、封装脚序或模块针序；硬件型号拿不准先让用户拍丝印照片核对。
- 同一物理脚不进两个不同网络；`B+`/`B-`/`M+`/`M-` 永不进卡槽。
- 不修改用户当前打开的 EDA 工程，不覆盖用户已有连线表文件（写新文件或先问用户）。
- 对外交付或写文档时不写入个人隐私信息（真实姓名、QQ、微信、学校等），代码作者署名统一用 AlloyPlane。
