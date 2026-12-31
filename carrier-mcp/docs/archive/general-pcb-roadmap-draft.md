> **归档说明（2026-12-31）**：本文件为历史研究原稿（全文留档未删改正文），结论已被根目录《电路板演进与工具链优化路线图.md》收敛裁决。日常执行请以正式路线图与本文件同级目录下的精炼卡为准。

# lceda-carrier-mcp 从扩展板演进到通用电路板：架构与分阶段路线图（草案）

- 日期：2026-12-31 ｜ 范围：`D:\扩展板\carrier-mcp`（模型上下文协议（Model Context Protocol, MCP）零依赖 Node.js 服务）
- 纪律声明：撰写全程仅只读代码/文档与公开网页检索；未改本文件以外的任何文件、未做 git 写操作、未启动或连接 `lceda-pro.exe` 会话、未碰 `Siming2MPU8P` 工程、未调用 MCP `lceda-carrier` 工具。
- 最高架构红线：**MCP 内部绝不调用大模型（Large Language Model, LLM）API**。拓扑综合与选型推理由外部大脑（Codex/Qoder/Claude 等）完成；MCP 只做确定性编译、校验、执行、核对与资料。

### 证据标记与目录

- `【代码事实】`：本次直接阅读仓库源码/JSON 或本地缓存官方 HTML 核实，并做过量化测量。
- `【官方文档】`：来自嘉立创 EDA 在线官方文档/扩展页（第 9 节附 URL）；多个新 API 官方标 **BETA**。
- `【推断建议】`：本报告给出的架构、取舍与工作量建议。

- [0. 执行摘要](#0-执行摘要)
- [1. 现状基线与既有调研复核](#1-现状基线与既有调研复核)
- [2. 能力差距清单（七维度）](#2-能力差距清单七维度)
- [3. IR 2.0 与兼容 Schema](#3-不推倒重来ir-20-与兼容-schema-设计)
- [4. 原理图生成方案](#4-原理图生成难点与落地方案)
- [5. 布局布线铺铜核对与制造交付](#5-布局布线铺铜核对与制造交付)
- [6. 工具契约演进不破坏 7/3/20](#6-工具契约演进不破坏-7320)
- [7. 分阶段路线图 P0–P3](#7-分阶段路线图p0p1p2p3)
- [8. 商业模式与生态互哺](#8-商业模式与生态互哺简) ｜ [9. 参考资料与 URL](#9-参考资料与-url)

---

## 0. 执行摘要

面向「外接智能体做大脑、兼做扩展板与通用电路板」的目标，本仓库升级为**「统一电路设计中间表示（Intermediate Representation, IR）编译器 + 确定性校验器 + 嘉立创 EDA 执行验收代理」**（`【推断建议】`）：

1. **统一 IR 2.0 前端**：`compilePlanToIR()` 把 `slots`（插排卡槽）、`blocks`（电路区块）与新增 `components`（自由器件）归一成 `components/nets/powerTree/constraints`，前两者只是 IR 语法糖。
2. **最大化复用 PCB 后端**：`PCB_BUILD_BODY` 本来就只按 `designator` 摆位与核 `expectedNets`；真正绑死插排的是位号默认全 `J`、原理图 5 列网格、插排丝印和 `validateWiringTable` 的 `slots` 非空门槛。解掉这四点，通用板可先复用现有四重核对主链路。
3. **混合原理图表达**：短桩赋网保底 + 电源地网络旗标（Net Flag）+ 就近 L 导线 + 网络端口（Net Port），分区/分页；以 Protel2 网表逐脚比对硬闭环。
4. **契约外壳不动**：P0–P2 严格保持 **7 工具、3 prompts、20 resource URI** 的名称与数量不变，补齐 8KB 落盘保护、正确的 `annotations` 和 instructions 前 1000B 红线；模拟/射频（Radio Frequency, RF）/高速不夸口全自动，用 `verifiedLevel`（L0→L3）实测机制沉淀可靠性。

## 1. 现状基线与既有调研复核

### 1.1 代码核实的现状事实

| 领域 | 现状（`【代码事实】`） | 对通用板的含义 |
| --- | --- | --- |
| 工具契约 | `lib/tools.mjs` 7 工具：`check_environment`(L58)、`list_slot_packs`(L97)、`list_block_packs`(L109)、`validate_wiring_table`(L145)、`build_carrier_pcb`(L192)、`auto_route_pcb`(L310)、`run_eda_js`(L341)；3 prompts；10+10=20 resources。`server.mjs` L166 已映射 `annotations`、L179 已紧凑 `JSON.stringify`，无 `structuredContent`/`outputSchema`。 | 早期调研说的「`plan` 无 `type`、丢 `annotations`、缩进 JSON」**已修好**（`plan` 为 `anyOf` object/string），不重复立项。 |
| 区块与校验门槛 | `preparePlan`（`tools.mjs` L20–49）将 `blocks` 经 `materializeBlockPlan` 展开为临时虚拟 pack 再走 slots 管线。`wiring.mjs` L131–136 强制 `slots` 非空否则 `EMPTY_SLOTS`；`B+/B-/M+/M-` 全局禁名。 | 区块「前端→slot」转换可内存化复用；纯 `components` 被 `EMPTY_SLOTS` 挡死，禁大电流名需限卡槽作用域。 |
| 位号与原理图 | `build.mjs` L79–87 位号默认 `J1..`，`schX=1800+(i%5)*1800`、`schY=1200+floor(i/5)*900`；`ir.mjs` 重复该逻辑输出 IR v1.0。`SCH_BUILD_BODY` 用 `getByLcscIds`/`get` 放件、`getAllPinsByPrimitiveId` 核脚数，画 30 单位短桩 `Wire.create(...,w.net)` 赋网。 | PCB 按位号驱动，短桩赋网网表层面可行但图纸不可读；位号/坐标逻辑两处重复须合并。 |
| PCB 布局布线 | `PCB_BUILD_BODY`：`importChanges(uuid,true)`→按焊盘 bbox 中心平移→layer 11 矩形板框→layer 3 脚名丝印→同步无参 `autoRouting()`→比 `pad.getState_Net()`。`octoRouter.mjs` 已存在但**未接入**生产（仅单测引用）。 | 摆放不绑死插槽；自由器件需关脚名丝印、改作业式布线，自研内核先做局部预布/几何辅助。 |
| 核对与规则 | `pcbVerify.mjs`：官方 DRC + Protel2 网表比对 + 铜线并查（不含覆铜多边形）+ `analyzePowerRailSafety`（默认 `5V_` 前缀或 `powerDomains`）+ M3 净距；`viaBridge` 补同网过孔。`layoutRules`（`DECOUPLING_CAP_FAR` >8mm 等）与 `electricalRules`（`voltageFromNetName` 猜电压）均 warn 不阻断。`viaPanel:true` 走扩展 `logic.js` `runBuild` 返回 `verification:null`。 | 四重核对是核心资产；通用器件需显式电源树与铺铜几何核对；`components` 未经扩展适配前不得静默走 `viaPanel`。 |
| 体积与 API 边界 | 实测 `packsCatalog` 紧凑 **22,982B**、区块全量列表约 **26.5KB**，`list_*` 无 `ids/detail`；`SERVER_INSTRUCTIONS` **7,254B**（第 0 条 647B、第 1 条 515B），前 1000B 切在 `POWER_RAIL_SHORT 或 COPPER_`。SCH 单位 0.01 inch、PCB 为 mil。`createSchematicPage`、`setTheNumberOfCopperLayers`（默认 2 层，4 层增 id 15/16 内层）、`sch_Document.autoLayout` 及制造导出 API 均为 **BETA**。 | 货架列表超客户端 10KB 截断线；instructions 第 1 条已截断，新红线追加末尾无效；BETA 必须可降级。 |

### 1.2 既有调研与样本的复核结论

- `docs/llm-agent-pcb-tool-use-research.md`：**仍成立**的 Codex 机制包括——无 `type` 的属性会被 `sanitize_json_schema` 清空（`anyOf` 组合保留）；`default`/`minimum`/`additionalProperties` 等被白名单丢弃（默认值/范围写 `description` 并由服务端兜底）；单工具 schema 宜 ≤5000B compact；`readOnlyHint:true` 触发并行调用；默认返回 10,000B 截断（保头尾掐中间，×1.2 余量），落盘责任在服务端；带 `structuredContent` 时默认 `PreferStructured` 让模型丢失 `content` 文字/图片。**已过时（本次核实已修好）**：`plan` 无类型、`server.mjs` 丢 `annotations`、缩进 JSON 这三项已修复；instructions 长度实测 7,254B（非旧报告 10,834B）。
- `docs/opensource-pcb-automation-research.md`：赞同「收敛工具数，靠确定性 IR+后处理+硬门控+Skill 铁律」，不膨胀到 59~650 个工具。可纯 JS 借鉴 tscircuit（MIT/ISC）电源加粗/细颈指标/45° 简化与 KiCadRoutingTools（MIT）frontier 拆线重布/过孔检查（保留版权与 `THIRD_PARTY_NOTICES.md`）。freerouting 为 GPL，**绝不打包二进制**，只外部调用用户本机自装进程（Node `fetch` 127.0.0.1 绕开沙箱 CORS）。
- 样本包结构印证演进基础：插槽包 `esp32-s3-devkitc-1-44p.json`（双实例 `A/B` 22P、`pinMap` 脚号→信号、`pinAliases`、`pinoutVerified:true`）、`mpu6050-gy521-6p.json`（`pinoutVerified:false` 触发 L0 确认红线）、区块包 `ams1117-5v-to-3v3-ind.json`（5 parts、4 `internalNets`、带 `voltage/maxCurrentA/voltageRangeV` 的 power `ports`、`thermalModel`、`removableGroups`、`verifiedLevel:'L0-reference'`）。区块的 port/internalNet/parts 本身就是局部电路 IR 的雏形。

## 2. 能力差距清单（七维度）

差距定性为`【推断建议】`，依据为上节`【代码事实】`；自由器件、自定义符号封装、电源树、局部电路、任意拓扑与模拟/高速约束均已并入对应维度。

| 维度 | 现状（插排/区块） | 通用电路板要求 | 核心差距与文件/函数落点 |
| --- | --- | --- | --- |
| 数据模型 | `slots` 靠 pack `pinMap`/`pinAliases` 映射脚号到信号；`blocks` 经虚拟 pack 展开；`nets` 支持数组或对象简写（`wiring.mjs`）。 | 自由 `components`（LCSC 或库 UUID、位号/前缀、`value`、`dnp` 不贴装、旋转/层/坐标/多单元 `unit`）；任意脚端点 `"U1.3"`/`"U1.VCC"`；显式 NC（不连接）；与 slots/blocks 混拼。 | `validateWiringTable`（`wiring.mjs` L131–136）强制 `slots` 非空否则 `EMPTY_SLOTS`；`pinKey` 绑死 `slotId#subKey#pinNumber`；位号默认 `'J'+(i+1)`（`build.mjs` L80）且与 `ir.mjs` 逻辑重复；缺显式 `noConnect` 集合区分「故意悬空」与「漏连」。 |
| 校验规则 | 一脚一 nets、GPIO/别名兼容、`B+/B-/M+/M-` 全局禁名、L0 针序确认；电压靠 `voltageFromNetName` 猜。 | 符号脚号/封装焊盘号映射核对；电源树电压窗口、电流预算、LDO（低压差线性稳压器，Low Dropout Regulator）与 Buck（降压开关电源）热预算沿树传播；去耦/上拉/晶振配套 ERC（电气规则检查，Electrical Rule Check）检查。 | `wiring.mjs` `HIGH_CURRENT_NETS` 需限定为「禁入 slot 插座」而非禁芯片功率脚；`electricalRules.mjs` 输入绑 slot 端口结构；需新增 `powerTree` 图算法与脚角色（`pinRoles`/`net.role`）驱动检查。 |
| 原理图生成 | 单页 `page[0]`；5 列网格坐标；每脚 30 单位短桩 `Wire.create(..., net)`；无旗标/端口/分页；仅精确 LCSC/UUID 取件。 | 库选型搜索与绑定；自定义符号/封装；模块化分区或多图页（电源/MCU/模拟/接口）、电源地旗标、跨页端口；可读可审图。 | `SCH_BUILD_BODY`（`edaScripts.mjs`）单页硬编码、坐标写死；缺 `lib_Device.search`/`searchByProperties` 封装、局部正交走线器、`createNetFlag`/`createNetPort`、多页 `createSchematicPage` 与图页 ERC/DRC 回读。 |
| PCB 布局 | `computeLayout` 从左到右流式行排；`PCB_BUILD_BODY` 先旋转再按焊盘 bbox 中心平移；矩形板框；规则仅 warn。 | 接口指定板边与朝向、安装孔精确定位、去耦贴近具体电源脚（真实焊盘坐标 3–5mm）、晶振贴 OSC 脚、功率回路最小化、远热源、模拟/数字分区与禁布区。 | `computeLayout`（`wiring.mjs`）不懂 IC 电源脚位置与电容归属；`PCB_BUILD_BODY` 非对称封装旋转后 bbox 中心偏移；无摆后真实焊盘距离回读，`layoutChecks` 无 `enforce` 阻断模式；`padNames` 会把通用 IC 脚名刷满丝印（需默认关 `showPinLabels`）。 |
| PCB 布线 | 同步无参 `autoRouting()`（`auto_route_pcb` 仅传 `RoutingNets`）；`octoRouter.mjs` 存在但未接入生产。 | 网络分类线宽/间距/层方向/优先级、电源加粗与细颈修复、多层板层叠与过孔策略、可选外部 freerouting 后端、局部关键网络预布。 | `edaScripts.mjs` 同步 `autoRouting` 黑盒不可取消；未用 `startAutoRouting` 作业模型与 `engineConfig`（层方向、`classes` 线宽）；无 `routePost` 后处理管线。 |
| DRC 与可制造性 | 官方设计规则检查（Design Rule Check, DRC）+ Protel2 网表比对 + 纯铜线并查集 + 电源域短路 + M3 净距；`viaPanel` 通道 `verification:null`。 | 覆铜填充多边形连通/孤岛核对；电源细颈欠宽审计；可制造性设计（Design for Manufacturability, DFM）本地工艺预检（最小线宽/间距/孔径/孔环/丝印压焊盘）；约束违规硬阻断；所有通道一致核对。 | `checkCopperGeometry`（`pcbVerify.mjs`）未解析铺铜多边形；删改线后缺强制「重建覆铜再 DRC」；`analyzePowerRailSafety` 默认靠 `5V_` 前缀（应主用 `powerDomains`/`powerTree`）；`viaPanel` 走扩展 `logic.js` 独立 `runBuild` 无完整核对。 |
| 交付物（BOM/坐标/Gerber/下单） | 返回工程 UUID、`screenshotPath`、位号表与核对报告；无制造文件落盘。 | Gerber、物料清单（Bill of Materials, BOM）、贴片坐标文件（Pick and Place, PnP）、装配 PDF、制造包自检清单与人工下单引导。 | 未接 `pcb_ManufactureData`（导出 API 均 beta）；缺「EDA 内 Blob→base64 分片→Node 写盘」通道与 BOM/PnP 对 IR 位号一致性校验；下单接口绝不能自动付款。 |

跨维度补充（`【推断建议】`）：① **自定义符号/封装**：多数器件直接用 LCSC 官方库符号+封装；私有库传 `deviceUuid+libraryUuid`；脚名与焊盘号不一致用显式映射并回读脚号校验，多单元 `unit` 与隐藏电源脚列实机验证。② **局部电路**：去耦/上拉/复位电路由外部大脑写进 `nets`，MCP 做确定性完整性检查（电源脚去耦、SDA/SCL 上拉到目标电平、BOOT/RESET 悬空）与就近布局约束。③ **模拟/高速**：P0–P2 只承诺约束表达、物理分区与规则报告，不承诺信号完整性。

## 3. 不推倒重来：IR 2.0 与兼容 Schema 设计

### 3.1 统一编译前端与旧语法映射

新增 `compilePlanToIR(plan, catalogs, opts)`（放 `lib/planCompiler.mjs` 或扩展 `lib/ir.mjs`），作为 build 与 `validate_wiring_table(includeIr)` 共用的唯一编译器，消除 `build.mjs` 与 `ir.mjs` 的重复逻辑（`【推断建议】`）：

1. **slots → IR**：子件映射为 IR `components`，继承 `pinMap`/`pinAliases`/`designators`/`verifiedLevel`；位号前缀保持原规则（默认 `J`）零行为变化。
2. **blocks → IR**：P0/P1 在**内存 Map** 复用 `materializeBlockPlan` 规则（保留 `omitGroups/partShiftMm`/端口别名/未实测提示，不写临时目录），子件收编为 IR `components`，保留 `ports` 供电源树。P2 支持区块 `sheet` 整页放置。
3. **components → IR**：直接生成器件项；内部过渡阶段可同时构造单实例虚拟描述（`subKey:'MAIN'`、`kind:'component'`）喂给旧 `slotResolved`/电气规则骨架，但 IR 规范形态只有 `{designator, pinNumber}`。
4. **端点统一语法与 NC**：支持 `"位号.脚号"`（`R1.1`）、`"位号.引脚名/别名"`（`U1.VCC`，若别名对应多脚如 AMS1117 的 VOUT 2/4 脚则报错要求用脚号）、区块/槽位 `"实例.端口"` 及旧 `"槽.信号"`。同一物理脚入两网仍致命报错；`noConnect` 数组显式声明故意悬空脚，供 ERC 区分漏连。

IR 2.0 核心形态示意（`【推断建议】`）：

```json
{
  "irVersion": "2.0", "sourceFormat": "wiring-table-v1 | general-pcb-v1",
  "project": { "name": "sensor-hub-v1", "projectInternalName": "carrier_1735700000000" },
  "components": [{
    "id": "U1", "designator": "U1", "kind": "component", "lcsc": "C5287",
    "deviceUuid": null, "libraryUuid": "0819f05c4eef4c71ace90d822a990e87",
    "value": "STM32G030F6P6", "dnp": false, "unit": 1,
    "pinAliases": { "VDD": ["1", "24"] }, "pinRoles": { "1": "power", "24": "power" },
    "sch": { "sheet": "mcu", "x": 2400, "y": 1800, "rotation": 0 },
    "pcb": { "xMm": 32, "yMm": 28, "rotation": 0, "side": "top" }
  }],
  "nets": [{ "name": "3V3", "role": "power", "voltage": 3.3, "pins": [{ "designator": "U1", "pinNumber": "1" }] }],
  "noConnect": ["U1.40"],
  "powerTree": [{ "net": "3V3", "voltage": 3.3, "maxCurrentA": 0.3, "sourceNet": "5V" }],
  "powerDomains": [["3V3"], ["5V"]],
  "constraints": { "placement": [], "routing": { "netClasses": [] }, "manufacturing": { "copperLayers": 4 } }
}
```

`build.mjs` 将 IR 展平为 `SCH_BUILD_BODY` 参数与 `placements/expectedNets`；`includeIr:true` 返回 `irVersion:'2.0'` 并附兼容说明。

### 3.2 JSON Schema 草图（Codex 安全）

**工具入参与文档 Schema 分离（`【推断建议】`）**：Codex 单工具 schema 宜 ≤5000B，故 `inputSchema.plan` **保持现有浅 Schema**（`{ anyOf: [{ type: 'object' }, { type: 'string' }], description: '...' }`）指向手册 URI。下方完整文档 Schema（展开后 4,134B）供服务端纯 JS 校验器（产出 `path/code/options/hint` issues，不引 ajv）与手册 resource 使用。

文档层 Schema 草图如下。用 JS 字面量加基础类型工厂缩写（序列化后即为纯 JSON Schema；实测展开后 compact JSON 为 4,134B、**0 个无 `type` 属性**）：

```js
// 基础类型工厂：每次返回新对象，避免引用污染；全部带明确 type
const S = () => ({ type: 'string' });
const N = () => ({ type: 'number' });
const B = () => ({ type: 'boolean' });
const SA = () => ({ type: 'array', items: S() });   // 字符串数组
const NA = () => ({ type: 'array', items: N() });   // 数字数组

export const GENERAL_PLAN_SCHEMA = {
  type: 'object',
  description: '统一计划 v2；slots/blocks/components 至少一项非空（服务端校验）',
  properties: {
    schemaVersion: { ...S(), description: "可选 2.0，省略自动识别" },
    projectName: { ...S(), description: '工程显示名' },
    slots: {
      type: 'array', description: '可选插排卡槽，与旧版同构',
      items: { type: 'object', properties: {
        id: S(), pack: { ...S(), description: 'pack id 或路径' },
        originMm: { ...NA(), description: '可选 [xMm,yMm]' },
        rotation: { ...N(), description: '可选，常用 0/90/180/270' }
      }, required: ['id', 'pack'] }
    },
    blocks: {
      type: 'array', description: '可选电路区块（兼容现有字段）',
      items: { type: 'object', properties: {
        id: S(), block: S(), omitGroups: SA()
      }, required: ['id', 'block'] }
    },
    components: {
      type: 'array', description: '自由器件：优先 lcsc，私有库填 deviceUuid+libraryUuid',
      items: { type: 'object', properties: {
        id: { ...S(), description: '逻辑引用名，如 mcu/c1' },
        designator: { ...S(), description: '可选位号如 U1，省略自动分配' },
        typePrefix: { ...S(), description: '可选 R/C/L/U/Q/D/J/FB/Y' },
        lcsc: { ...S(), description: '立创货号如 C5287，优先级最高' },
        deviceUuid: S(), libraryUuid: { ...S(), description: '省略用默认系统库' },
        value: { ...S(), description: '参数值如 100nF，供 BOM 核对' },
        dnp: { ...B(), description: 'true 表示不贴装，默认 false' },
        unit: { ...N(), description: '多单元单元号默认 1（BETA 待实机测）' },
        pinCount: { ...N(), description: '可选预期脚数，回读核对' },
        pinAliases: { type: 'object', description: '脚名→脚号映射如 VCC:[1,24]' },
        sheet: { ...S(), description: '图页分区名默认 main' },
        originMm: { ...NA(), description: '可选 PCB 位置 [xMm,yMm]' },
        rotation: N(), side: { ...S(), description: "可选 'top'|'bottom'" }
      }, required: ['id'] }
    },
    nets: {
      description: '网络数组 [{name,pins}]；pins 用 位号.脚号/实例.端口/旧槽.信号',
      anyOf: [
        { type: 'array', items: { type: 'object', properties: {
          name: S(), role: { ...S(), description: 'power/ground/signal/analog/clock/rf 等' },
          voltage: { ...N(), description: '可选额定电压 V' }, pins: SA()
        }, required: ['name', 'pins'] } },
        { type: 'object' }
      ]
    },
    noConnect: { ...SA(), description: '显式 NC 脚如 U1.40' },
    powerTree: {
      type: 'array', description: '电源树：驱动电压/电流/热核算',
      items: { type: 'object', properties: {
        net: S(), voltage: N(), maxCurrentA: N(),
        voltageRangeV: { ...NA(), description: '可选 [minV,maxV]' },
        sourceNet: { ...S(), description: '上游电源网络，根电源可省' }
      }, required: ['net', 'voltage', 'maxCurrentA'] }
    },
    constraints: {
      type: 'object', description: '约束；enforceConstraints=true 时阻断',
      properties: {
        boardOutlineMm: { ...NA(), description: '可选 [widthMm,heightMm]' },
        placement: { type: 'array', items: { type: 'object', properties: {
          kind: { ...S(), description: 'near/edge/keepout/awayFrom/locked' },
          refs: SA(), target: { ...S(), description: '参考点如 U1.7' },
          maxDistanceMm: N(), minDistanceMm: N()
        }, required: ['kind', 'refs'] } },
        routing: { type: 'object', properties: {
          netClasses: { type: 'array', items: { type: 'object', properties: {
            name: S(), nets: SA(), widthMm: N(), clearanceMm: N(),
            layerPreference: SA(), maxVias: N()
          }, required: ['name', 'nets'] } }
        } },
        manufacturing: { type: 'object', properties: {
          copperLayers: { ...N(), description: '2 或 4 默认 2；4 层失败降级 2 层' },
          minTraceWidthMm: { ...N(), description: '最小线宽 mm' }
        } }
      }
    },
    powerDomains: { type: 'array', items: SA(), description: '独立正极域，防电源互并' },
    options: { type: 'object', properties: {
      autoRoute: B(),
      includeImage: { ...B(), description: '默认 false' },
      exportDeliverables: { ...B(), description: '默认 false；导出制造包' },
      enforceConstraints: { ...B(), description: '默认 false(warn)；true 阻断' }
    } }
  }
};
```

> 纪律提醒：`nets` 对象简写与 `pinAliases` 映射值在文档层用 `anyOf` 精确表达（避免裸 `{type:'object'}` 被客户端误读）；`additionalProperties`、`minimum`、`default` 不在 Codex 保留白名单，不依赖它们生效；服务端 `validate_wiring_table` 始终做严格类型、枚举与数值范围检查。

### 3.3 安全红线的通用化修正（`【推断建议】`）

- **大电流禁名限作用域**：`B+/B-/M+/M-` 继续禁止接入 `slots` 插排针脚，但允许接入声明了 `currentRatingA` 的功率端子或驱动芯片输出脚，同时强制触发大电流线宽检查。
- **L0/自定义映射确认分级**：`slots` 仍按 `pinoutVerified` 严格执行；`components` 用 LCSC 官方库符号封装且不覆盖脚映射时按库级参考处理，但仍过网表比对；凡手写覆盖 `pinAliases`/`pinNumberMap`、自定义 `deviceUuid` 封装或非标准脚位，标记 `customPinMapping:true`，沿用「未实测须用户确认或 `allowUnverifiedPinout`」红线并在交付说明中标注。
- 以上检查全是纯 JS 计算，零模型调用。

## 4. 原理图生成：难点与落地方案

### 4.1 器件库绑定三级策略（防错号、防假型号）

`【官方文档】`：`lib_Device.search(key, libraryUuid?, ...)` 为模糊搜索，可能返回社区伪编号 `C99xxxxxxx` 或近似型号；精确货号检索用 `searchByProperties({supplierId:'C...'})`。冷启动约 2s 内可能抛 `DOCUMENT_NOT_READY` 需重试；批量用 `batchSearchDevices`（实机核签名）。

落地在公共脚本片段 `lib/edaSchLib.mjs`（供 `SCH_BUILD_BODY` 与查库模板复用，`【推断建议】`）：
1. **`lcsc` 精确绑定**：优先 `lib_Device.getByLcscIds([lcsc], libraryUuid)`，失败回退 `lib_Device.get`（沿用现有代码逻辑并记录 `deviceUuid` 缓存）；核对符号与封装存在。
2. **显式 UUID 绑定**：传 `deviceUuid + libraryUuid`（默认取 `getDefaultSysLib()` 的 `0819f05c4eef4c71ace90d822a990e87`）调 `lib_Device.get(deviceUuid, libraryUuid)`。用户只有裸符号+独立封装名时，「给器件换封装」API 尚未核实，未打通前要求完整 device UUID。
3. **受控选型搜索（不自动盲选型号）**：通过 `run_eda_js` 服务端白名单模板 `searchDevices`（见 6.2）执行 `searchByProperties` 或分页 `search`（每页 ≤10 条），返回精简候选 `{lcsc, model, name, footprintName, deviceUuid, libraryUuid, suspiciousSupplierId}` 并把完整结果落盘；`C99...` 自动标 `suspiciousSupplierId:true`。**最终选哪个料由外部大脑查手册决定**，MCP 只校验参数与格式。

### 4.2 脚号核对、多单元与自定义脚映射

沿用 `getAllPinsByPrimitiveId`（6 次×800ms 重试）回读 `{pinNumber,name,x,y,rot}` 注册别名；解析到不存在的脚号报 `PIN_NUMBER_NOT_IN_SYMBOL` 并附真实脚号集合。`pinCount` 改为提供时才校验以兼容多单元/隐藏电源脚。

### 4.3 网络标签/导线混合连线与分图纸方案

`【官方文档】`（本地 `wire_create.html`）：`sch_PrimitiveWire.create(line, net?, ...)` 的 `net` 若碰到已显式赋网图元会失败；交叉默认**不连通**（须共享端点）；不相接的同网 WIRE 组不保证跨组导通，同一物理线须首尾相接。`createNetFlag(type, net, x, y, rotation?, mirror?)` 的 `type` 取 `Power/Ground/AnalogGround/ProtectGround`，`rotation=0` 电源朝上、地朝下。`createNetPort(type, net, x, y, ...)` 的 `type` 取 `IN/OUT/BI`。

混合连线算法（新增纯函数规划器 `lib/schWirePlanner.mjs` + EDA 执行器，`【推断建议】`）：

1. **短桩保底**：每引脚沿其 `rot` 朝向画 30–40 单位（SCH 1 单位 = 10mil，30 单位 = 0.3 inch）短桩作为唯一挂点。
2. **电源/地挂旗标**：`role==='ground'`（或 GND/AGND/PGND）挂 `createNetFlag('Ground'|'AnalogGround', ...)`；`role==='power'`（读 `powerTree`/`nets[].voltage` 判定而非瞎猜名称）挂 `createNetFlag('Power', ...)`；方向匹配引脚朝向、避开符号本体，一脚只挂一个旗标防堆叠。
3. **同页就近 L 连线 + 跨区/跨页端口**：同网络同图页引脚做最小生成树（MST），对曼哈顿距离 ≤600 单位（6 inch）且走廊不被符号 bbox 阻挡的 2–4 个脚，用首尾相接的正交 L/Z 折线连成同一 WIRE 链（T 接共享折点坐标）；远距、被遮挡或跨页网络保留短桩，在局部根挂 `createNetPort`（方向不明用 `'BI'`）或靠同名短桩赋网。若 `Wire.create` 因 net 冲突报错，捕获后去掉 `net` 参数重画并依靠末端旗标/端口或单端赋网，同时记入 `schFallbacks` 供报告披露，**绝不静默丢脚**。
4. **单页分区起步、多图页进阶**：默认单图页按 `sheet/zone` 或功能分簇排布（power 左上、mcu 中央、analog 远离功率区、interface 右侧，坐标对齐 50/100 网格并加分区标题文本），替代无差别 5 列网格。多图页（P2）调 `dmt_Schematic.createSchematicPage(schematicUuid)`（`【官方文档】` `(schematicUuid: string) => Promise<string|undefined>`，**BETA**）；工程树异步刷新，须 `waitForReady` 或轮询 `getAllSchematicPagesInfo()` 确认归属后再打开绘制。`【官方文档】` 用户指南明确多图页必须在**同一个 Board 的原理图**下才能一起 `importChanges` 转 PCB；创建或导入异常自动降级为单图页多分区+端口并写 warning。`sch_Document.autoLayout`（BETA）不作默认依赖，只留实验开关。
5. **硬闭环验收**：画完查 ERC/DRC（入口实机核实）→ `save()` → `importChanges` → Protel2 逐脚比对；视觉连线但网表不符必被 `NETLIST_PIN_MISMATCH`/`DRC_NO_CONNECTION` 拦下。

## 5. 布局、布线、铺铜、核对与制造交付

### 5.1 约束驱动布局：把电气约束变成几何目标（`【推断建议】`）

新增纯函数 `lib/constraintLayout.mjs` 输出 `components[].pcb` 与约束检查，原 `computeLayout` 降为兜底。五步：

1. **板框/接口/安装孔锚定**：按 `boardOutlineMm` 定板框；`kind:'edge'` 连接器吸到指定板边锁朝向；M3 孔进 `keepout`（保留 `M3_CLEARANCE` 4mm 核对）。
2. **电源树功率链沿电流路径排**：按 `powerTree` 拓扑排「VIN→保护→Buck 输入电容→功率 IC/电感→输出电容→后级 LDO」，最小化输入电容→IC 电源/地脚的高频回路长度；SW 节点铜小不被铺铜包围、反馈分压贴 `FB` 远离 SW；按 `thermalModel` 核算热耗散，电解电容离热源 ≥5mm。
3. **IC 落位与去耦按电源脚吸附**：去耦电容贴对应 `VCC/VDD` 焊盘外侧（焊盘边距目标 ≤3mm、上限 5mm，替代现有盒边 8mm 粗判），近接 GND 过孔；10uF 靠电源入口。
4. **晶振与被动件就近 + 局部精修**：晶振贴 `OSC_IN/OSC_OUT`（≤5mm）且下方设信号走线 `keepout`；上拉电阻挂 SDA/SCL 网络节点靠接口侧；固定随机种子坐标下降微调（代价=重叠+出板+超距去耦+半周长线长 HPWL）。
5. **修正摆放对齐并回读实测闭环**：`PCB_BUILD_BODY` 改按**参考锚点脚局部偏移**平移（消除旋转 bbox 中心漂移）；摆后**回读真实焊盘坐标**复算去耦距离/回路长/重叠/出界，`options.enforceConstraints:true` 时阻断 `ok`（默认 false 兼容 warn）。`components` 默认 `showPinLabels:false`，只印位号与极性并查 `SILK_ON_PAD`。

模拟/数字靠**物理分区与回流路径规划**（模拟前端/基准源远离 Buck 与晶振、模拟信号不跨功率回流区），不盲目割地；RF 优先复用带天线净空的模组包（如 ESP32 模组 `bodyOutlineMm` 天线说明）而非裸片匹配。

### 5.2 多层板、铺铜与三档布线策略（`【推断建议】`）

- **层叠**：默认 2 层（顶/底信号 + 双面 GND 铺铜）。4 层调 `pcb_Layer.setTheNumberOfCopperLayers(4)`（`【官方文档】` BETA；新建默认 2 铜层，设 4 后增 `INNER_1` id=15、`INNER_2` id=16，内层有图元不能减层）。推荐 L1(1) 信号 → INNER_1(15) 完整 GND 参考平面（不走信号）→ INNER_2(16) 电源线/局部电源铜皮 → L4(4) 信号。调用后必读 `getAllLayers()` 确认层 ID 与类型；BETA 失败保持 2 层并告警，绝不在未建成的内层布线。
- **铺铜**：`pcb_PrimitivePour.create(net, layer, complexPolygon, pourFillMethod?, preserveSilos?, pourName?, pourPriority?, lineWidth?, primitiveLock?)`（`【官方文档】` 本地核实）按板框内缩安全间距建 GND 铺铜，不保留无连接孤岛。**每次删改线/孔后先重建重填覆铜再 DRC**（官方 gateway `COPPER_HINT` 教训）。
- **三档布线后端**（新 `lib/routeBackends.mjs` 供 build 与 `auto_route_pcb` 共用）：
  1. **默认 EDA 作业布线（P1）**：`startAutoRouting(props)` → 每 1–2s 轮询 `getAutoJobStatus(jobId)`，超时/中止 `cancelAutoJob`；无该方法回退现有 `autoRouting(props)`。先激活 PCB 文档防 `DOCUMENT_NOT_ACTIVE` 停在 fan-out；传 `RoutingNets`、`optimization:1`（避开 `optimization:2` 部分版本产 0 线的坑）；`engineConfig.layers` 指定顶底方向（如 `id:1,dir:'H'`、`id:4,dir:'V'`），`engineConfig.classes` 用 IR `netClasses`（mm 转 mil，1mm=39.3701mil）给线宽/间距，`priority` 让电源/时钟先布。作业未正常 `completed` 提交前外部中断会丢走线，须等作业正常结束再 `save()`。
  2. **关键网络预布（P2）**：用现有 `octoRouter.mjs` 的 `planNetRoutes`/`makeExactClear` 预布电源主干或时钟线；若 `autoRouting` 不支持保护预布线，则对预布网络从 `RoutingNets` 排除。不把 `octoRouter` 当整板替代引擎。
  3. **外部 freerouting（P3 可选）**：用户本机自装（GPL 不随包分发）。Node 用原生 `fetch` 调本机无头 REST（`/sessions/create`、`/jobs/enqueue`、上传 DSN base64、轮询取 SES），DSN 取 `getDsnFile`，SES 经 `importAutoRouteSesFile`（生态调研方法名，实机核实）导入；导入前做图元 ID 快照差集防重线、保护已有线、统计 unrouted，失败回主布线器补布。

### 5.3 布线后处理与 DRC/几何核对增强

新增纯 JS `lib/routePost.mjs`（零 npm 依赖，复用 `makeExactClear`，MIT 借鉴部分保留声明）与 `pcbVerify.mjs` 增强（`【推断建议】`）：

| 项目 | 规则与落点 |
| --- | --- |
| 共线合并与 45° 简化 | 只合同网/同层/同宽/同铺铜属性的共线点；≤6 段窗口尝试八方向简化，**必须**过 `makeExactClear` 才替换，否则保留原线记 `skipped`（绝不失败时直线直连兜底）。 |
| 电源加粗与细颈审计 | 电源/大电流网络非引颈段向目标线宽加粗；焊盘引颈（neck）长度限 1.5–3mm；回读铜线统计 p05/p10 分位宽与最长欠宽段 `longestBelowNominalRun`，超标报 `TRACE_NECK`（`enforceConstraints` 时阻断）。 |
| 过孔精简与孔距 | 用并查集确认连通分量不变才删冗余换层孔；查同网钻孔边缘过近防断钻/孔壁贴合。 |
| 覆铜纳入几何并查 | `checkCopperGeometry` 纳入已铺铜填充多边形（回读类名如 `pcb_PrimitivePoured` 实机确认），消除铺铜假 `COPPER_OPEN`，检出 `COPPER_ISLAND`/`COPPER_SHORT`；未重填覆铜先重填（防 `via_dangling` 假阳性）。 |
| 本地 DFM 预检 + 原四重核对 | 内置嘉立创工艺 JSON 档位表查 `DFM_TRACE_WIDTH`/`DFM_CLEARANCE`/`DFM_DRILL`/`SILK_ON_PAD`；与官方 DRC、Protel2 网表、铜皮几何、`analyzePowerRailSafety`（传显式 `powerDomains`/`powerTree` 独立正极域）+ M3 一起进 `buildPcbVerification.ok`，`issues` 沿用 120 条截断+`issueCounts`。 |

**`viaPanel` 红线**：在扩展侧 `lceda-extension/src/logic.js` 的 `runBuild` 同步支持 IR 2.0 与完整核对前，含 `components` 的通用计划传 `viaPanel:true` 必须**明确报错并提示用默认独立隐藏会话通道**，绝不静默漏件或把 `verification:null` 说成四重核对全过。

### 5.4 制造交付物与下单边界（`【代码事实】` API 探桩 + `【推断建议】`）

新增 `lib/deliverables.mjs` + 固定脚本 `EXPORT_MFG_BODY`，在四重核对通过后按需（`exportDeliverables:true`）执行：

1. **先 `save()` 再导出**：确保制造导出读到已保存工程源数据。
2. **调 `pcb_ManufactureData`**：本地探桩 `doc_PCB_ManufactureData.json` 显示 `getGerberFile/getBomFile/getPickAndPlaceFile/getPdfFile/get3DFile/getManufactureData` 等全部 `visibility:"beta"`（仅交互式 BOM 未标）。优先实测 `getManufactureData` 整包，失败回退逐文件 `getGerberFile`/`getBomFile`/`getPickAndPlaceFile`。
3. **Blob 分片回传 Node 落盘**：`【代码事实】` `build.mjs` L162–169 已验证「EDA 脚本返回 base64 → Node `fs.writeFileSync`」模式（沙箱内不假设有 Node `fs`）。同样用 `await blob.arrayBuffer()` 转字节再编码 base64，**逐文件/分片（≤2MB）多次 invoke 取回**（避开单次 invoke 约 8MB 返回上限），写入新建目录 `work/deliverables/<工程名>-<时间戳>/`，不覆盖用户目录。
4. **`manufacturingReady` 硬自检**：`verification.ok===true` 且约束硬门控通过；导出 BOM 位号集合 == IR 非 `dnp` 位号集合（无 LCSC 货号的自焊件单列提示），PnP 位号 ⊆ BOM 且坐标在板框内，Gerber 包非空且含顶/底铜、阻焊、丝印、板框关键层。不过则 `manufacturingReady:false` 并列差异，绝不谎报可下单。
5. **下单边界**：MCP **绝不自动调用** `placePcbOrder` 等付款/下单接口。只返回 `manufacturingDir`、文件清单、人工 `checklist`（层数/板厚/铜厚/阻焊/阻抗/钢网/贴装面/极性/BOM 库存替代料）与下单入口 URL（对标官方 gateway `eda_order` 只回 URL 不自动提交），由人在嘉立创网页上传确认。

## 6. 工具契约演进：不破坏 7/3/20

### 6.1 方案对比与推荐结论（`【推断建议】`）

- **方案 A（保持 7 工具名，扩入参与语义）**：优点是 Skill 按 7 个后缀匹配、插件打包测试、用户心智全不破，`tools/list` 不增加模型负担；缺点是 `validate_wiring_table`/`build_carrier_pcb` 名字带插槽色彩（用 `description` 说明兼容通用板化解）、入参增大须严控体积。
- **方案 B（新增 `build_general_pcb`、`search_lcsc_parts` 等工具）**：优点是语义直白、纯只读选型工具可安全标 `readOnlyHint:true` 并行；缺点是稀释大脑注意力（开源调研明确反对工具膨胀）、改 Skill 后缀与打包测试、扩大审批面，新旧工具若后端分叉维护成本高。
- **推荐**：**P0–P2 保持 7 工具、3 prompts、20 resources 名称与数量全不变**：选型/导出靠 `run_eda_js` 白名单 `template`，手册靠现有 URI 内分章，流程靠 `SKILL.md` 与现有 prompt 分支。远期如确需只读搜索工具再评审最多 +1，旧名称与 URI 永不删改。

### 6.2 7 个工具的具体演进映射

所有新增字段在 `inputSchema` 中必须显式写 `type`/`anyOf`，`enum` 值可用，但范围与默认值写进 `description`（服务端兜底）：

| 工具 | 入参扩展（全部可选，旧调用零变化） | 返回与行为约定 | `annotations` 建议 |
| --- | --- | --- | --- |
| `check_environment` | 无需新入参（`startPanelBridge` 等保持默认 false） | 增加精简 `capabilities:{irVersions:['1.0','2.0'],generalComponents:true,apiBeta:{...},sysLibUuid}` 与 `generalPlanSchemaUri` 指针；不塞长手册进 instructions | 不加 `readOnlyHint:true`（可能启动会话/桥接） |
| `list_slot_packs` / `list_block_packs` | `ids:{type:'array',items:{type:'string'}}`（指定 id 列表）；`query:{type:'string'}`（本地关键词过滤）；`detail:{type:'string',enum:['summary','full']}` | P0 为绝对零破坏，默认仍 `full` 但受 8KB 落盘保护；P1 同步 `SKILL.md`/`PROMPTS` 后默认切 `summary`（卡片摘要），大脑先选包再用 `ids+detail:'full'` 拉 `designGuide/thermalModel/removableGroups` 等手册详情 | 保持 `readOnlyHint:true`（纯本地读盘） |
| `validate_wiring_table` | `plan` 接受含 `components`/`powerTree`/`constraints` 的对象或 JSON 字符串；`includeIr:{type:'boolean'}` 保留 | 新计划返回 `planKind:'carrier'|'general'|'mixed'`、标准 `issues`（含 `path/code/options/hint`）、`layoutChecks`/`electricalChecks` + 新增 `powerTreeChecks`/`constraintChecks`；`includeIr:true` 且 IR ≤6KB 时照旧内联 `out.ir`，超限写盘返回 `irFile` 与 `irSummary` 并标 `irTruncated:true` | **不标** `readOnlyHint:true`（`preparePlan` 会写临时虚拟包目录；待把虚拟展开改为纯内存 `Map` 后才可标 true） |
| `build_carrier_pcb` | `plan` 同上；顶层可选 `includeImage:{type:'boolean'}`、`exportDeliverables:{type:'boolean'}`（与 `plan.options` 合并）；`options` 支持 `enforceConstraints`、`routerBackend`（`eda-job`/`eda-sync`）等 | `description` 扩为通用 PCB；`viaPanel:true` 遇 `components` 明确报错；`ok`/`stage`/`netVerification.ok`/`verification.ok`/`selfCheck` 路径不变；加 `manufacturing`（目录/`manufacturingReady`/`checklist`）摘要 | `{readOnlyHint:false, destructiveHint:false, idempotentHint:false}` |
| `auto_route_pcb` | 保留现有 `projectUuid/pcbUuid` 等（以代码现有签名为准）；新增可选 `netClasses:{type:'array',items:{type:'object'}}`、`optimization:{type:'number'}`（建议 1）、`routerBackend:{type:'string'}` | 走 `startAutoRouting` 轮询并降级旧 `autoRouting`，原返回兼容并加 `routerJob` 摘要 | `{readOnlyHint:false, destructiveHint:false, idempotentHint:false}` |
| `run_eda_js` | 新增可选 `template:{type:'string'}` 与 `templateArgs:{type:'object'}`（与裸 `code` 二选一，服务端校验） | 白名单固定脚本模板：`searchDevices`（封装 `searchByProperties`/`search` 分页、过滤可疑 `C99...` 货号、精简候选并落盘完整列表）、`rebuildCopperAndDrc`、`exportManufacturing` 等。这样**不新增工具**就有强类型、防注入的器件选型与导出能力；裸 JS 继续作逃生口 | `{readOnlyHint:false, destructiveHint:true, idempotentHint:false}`（绝不标只读） |

**Prompts / resources 同步点**（数量不变）：在现有整本手册 resource URI 内新增「通用电路板计划 Schema、电源树与约束规则」章节；在现有 `carrier-board-workflow` prompt 文案加通用板分支指引；同步更新 `skills/lceda-carrier/SKILL.md` 的通用板五步流程与红线（大脑主要按 Skill 操作）。静态 7 工具下保持 `listChanged:false`。

### 6.3 输出落盘、图片与 instructions 的协议级防坑（落点：`server.mjs`）

1. **统一 `packToolResult(name, out)` 出口**：紧凑 `JSON.stringify` ≤**8192B** 原样返回（低于 Codex 10,000B×1.2 截断线）；超限时把完整 JSON 写入 `work/tool-results/<时间戳>-<name>-<随机>.json`，内联精简版**必须原样保留顶层 `ok`、`stage` 和嵌套路径 `netVerification.ok`、`verification.ok`、`autoRouting.success`、`selfCheck.ok`**（按原骨架挑选拷贝，绝不平铺改名），并附 `resultFile`、`truncated:true`、`issueCounts`、`issues` 前 30 条（含 `code/path/hint`）、`warnings` 前 20 条与 `nextSteps`。这样外部大脑读验收布尔路径零改变，又能按 `resultFile` 读全文。
2. **不启用 `structuredContent`/`outputSchema`**：避免 `PreferStructured` 吞掉文本与图片。
3. **图片默认只给路径**：沿用现有 `screenshotPath`；仅 `includeImage:true` 时返回 `content:[{type:'text',text:摘要JSON},{type:'image',data:'<纯base64不带前缀>',mimeType:'image/png'}]`，并始终保留 `screenshotPath` 供非视觉模型或客户端用 `view_image` 读盘。
4. **前 1000B 红线重写**：实测现 `SERVER_INSTRUCTIONS` 7,254B，第 0 条 647B、第 1 条 515B，前 1000B 在第 1 条「`POWER_RAIL_SHORT 或 COPPER_`」处截断。把第 0+1 条合计压到 **≤960B**：第 0 条（约 560B）浓缩「仅卡槽禁 B+/B-/M+/M-、独立隐藏会话不碰用户窗口与 `Siming2MPU8P`、手改脚映射/L0 未核实须确认、绝不自动下单」；第 1 条（约 380B）写「仅 `stage==='done'` 且 `ok`/`netVerification.ok`/`verification.ok`（未关闭时）全 true 才成功，`verification:null` 不算过」。加单测断言 `Buffer.byteLength(前两条 join)` ≤980。

## 7. 分阶段路线图（P0/P1/P2/P3）

**估算口径（`【推断建议】`）**：「人日」= 熟练工程师独立完成（含实机联调）；「Agent 协同日」= 1 人主导+编码 Agent 结对（人负责审查与实机验证）的日历工作日当量，两列不相加。实机测试用 `McpLab_` 工程前缀与独立隐藏会话，不碰 `Siming2MPU8P` 和用户窗口。

| 阶段 | 目标与核心文件落点 | 可演示里程碑 | 人日 / Agent 协同日 | 主要风险与降级 |
| --- | --- | --- | --- | --- |
| **P0 契约与编译地基**（纯离线） | 新统一编译器 `compilePlanToIR` 替代 `build.mjs`/`ir.mjs` 重复位号坐标逻辑；blocks 虚拟展开改纯内存 Map；`server.mjs` 加 `packToolResult`（8KB 落盘）与前两条 ≤960B 红线；`list_*` 加 `ids`/`query`（默认 `full` 不变）；全套纯 Node 单测 | 离线测试全绿：7/3/20 不变，全部现有示例 plan 编译 IR 2.0 后组件/位号/网络与旧版逐项等价；模拟 30KB 返回内联 ≤8KB 且 `verification.ok` 路径不变；每工具 schema ≤5000B 且展开 0 个无 `type` 属性 | 12–16 / 7–10 | 旧 plan 编译结果漂移 → 留 `legacyCompiler` 开关一键回退；客户端不便读落盘文件 → 内联前 N 项摘要+`query` 缩小范围 |
| **P1 自由 LCSC 器件+网表出板闭环** | `wiring.mjs` 放开 `EMPTY_SLOTS`、脚号解析与禁名作用域；`powerTree` 电气核算；`edaSchLib.mjs` 三级库绑定；`SCH_BUILD_BODY` 混合连线 v1 与分区（4.3）；关脚名丝印与锚点修正（5.1）；`constraintLayout` v1；`startAutoRouting` 轮询（5.2）；`searchDevices` 模板（6.2）；`viaPanel` 拒绝通用板 | ① **混拼标杆（必达）**：现有电源区块 + MCU 插槽 + 3~6 颗货架外新 LCSC 器件（新传感器 IC+端子+阻容）混拼，`validate` 报 `planKind:'mixed'`，出板四重核对全过、新 IC 电源脚去耦实测达标。② **纯通用标杆（进阶）**：零 `slots`/`blocks` 纯 `components`，用内置晶振 USB 转串口 IC（如 CH340C，刻意避开 RF 匹配）+ USB-C 5V + LDO + 连接器生成单页可读原理图+PCB+布线，`verification.ok===true` | 25–35 / 15–22 | `createNetFlag`/L 线连不上或有交叉歧义 → 回退 30 单位短桩赋 net 保底，Protel2 网表比对兜底（网表绝不错，只牺牲局部美观）；`startAutoRouting` 报错 → 回退旧 `autoRouting()` |
| **P2 多层铺铜、约束硬门控与制造交付** | 多图页+`createNetPort`（4.3）；约束硬门控与摆后实测（5.1）；4 层与铺铜（5.2）；`routePost.mjs` 后处理与铺铜几何/DFM 核对（5.3）；`deliverables.mjs` 制造包导出与自检（5.4） | 30–80 器件含 5V→3V3 电源树 + 模拟滤波前端 + 数字接口的控制板（纯 `components` 或混区块）：≥3 图页、4 层 GND 内层铺铜、跨页网络经 Protel2 比对 100% 一致、四重核对与约束门控通过，导出 Gerber/BOM/PnP 且 `manufacturingReady:true` 经人审通过 | 35–50 / 22–32 | 多页异步树/`importChanges` 漏页 → 合并单页分区+端口；4 层 BETA 异常 → 退 2 层双面 GND 铺铜；后处理几何不过 → 跳过该项修改保留原线；制造导出 beta 变动 → 整包失败改逐文件，失败绝不报 `manufacturingReady:true` |
| **P3 专用场景与生态规模化**（持续迭代） | 外部 freerouting REST 桥（5.2）与 frontier 拆线重布；多单元/自定义封装映射；差分长度差等公式检查报告（不承诺信号完整性）；`cli.mjs derive-block` 实测区块提取 | 一个非插排垂直品类（如 4–20mA 工业采集或带保护电机控制板）跑通「外部大脑综合 → IR 2.0 → 多层分图纸 → 人工复核+打板实测 → 凭 `testEvidence` 升 L2 并沉淀新区块 → 在新项目中复用」飞轮 | 60–90 / 35–55（可拆多期） | freerouting 许可或稳定性顾虑 → 默认仍 EDA 作业布线，freerouting 仅显式 opt-in 且本机自装；高速自动布线不达标 → 只出检查报告与参考布局，不纳入自动 `ok` |

### 只能实机测的验证清单（离线单测无法替代）

以下运行时/BETA 行为本次**未实测**，须在独立测试会话按版本实测，未过前不得默认开启：

| 编号 | 验证项（均【只能实机测】） | 阶段 |
| --- | --- | --- |
| M1 | 短桩赋 net 与 L 型折线 T 接共享端点、交叉/擦边场景的 Protel2 网表一致性；`Wire.create` 指定 `net` 冲突时的抛错形式 | P1 |
| M2 | `createNetFlag`（Power/Ground/AnalogGround）各旋转角度落点、`createNetPort`（IN/OUT/BI）跨页同名合并、官方 ERC 是否报重复电源驱动或悬空 | P1/P2 |
| M3 | `createSchematicPage` 后 `waitForReady`/轮询时序、同一 Board 下多页一次 `importChanges` 是否全导；`importChanges(uuid,true)` 第 2 参兼容与重复调用是否叠器件 | P2 |
| M4 | 多单元 `create` 参数与隐藏电源脚是否进 `getAllPinsByPrimitiveId`；自定义 `deviceUuid` 绑定独立封装的方法（不支持换封装则只支持完整 device） | P1/P3 |
| M5 | `searchByProperties`/`search` 冷启动 `DOCUMENT_NOT_READY` 重试窗口、返回字段名与 `C99...` 伪货号特征、个人/团队 `libraryUuid` 可见性 | P1 |
| M6 | `setTheNumberOfCopperLayers(4)` 后内层 ID（15/16）与「信号内层 vs 内电平面层」属性设置、能否禁止自动布线在内层布信号 | P2 |
| M7 | `pcb_PrimitivePour.create` 重填触发与完成等待、填充多边形回读 API 与坐标结构、改线后重铺铜再 DRC 稳定性 | P2 |
| M8 | `startAutoRouting` 的 `engineConfig` 字段/线宽单位（mil）/优先级是否真生效、`optimization:1` vs `2`、取消后走线残留与完成后提交行为 | P1/P2 |
| M9 | `getGerberFile/getBomFile/getPickAndPlaceFile/getManufactureData` 参数（BOM 模板/层范围）与返回类型（File/Blob）、`arrayBuffer()` 分片写盘后 ZIP 完整性、嘉立创下单页 Gerber 预览解析与 BOM 列名 | P2 |
| M10 | freerouting 本机无头 REST 与 DSN 兼容、`importAutoRouteSesFile` 签名与快照去重效果、`sch_Drc`/ERC 调用入口与返回结构 | P1/P3 |

## 8. 商业模式与生态互哺（简）

坚持「大脑在外、确定性在内」分工（`【推断建议】`）：外部大脑做需求澄清、拓扑与选型权衡；Skill/resources 给操作规程与 `designGuide`；MCP 做确定性编译、校验、执行与核对（不内嵌第二份 LLM API 造成双份成本）。插排包是「机电接口标准件库」，区块包是「已验证硬件 IP 库」，与通用板双向互哺：

1. **货架 → 通用定制**：通用板优先复用 L2/L3 区块作子电路，减少重画功率回路失误；用 `removableGroups` 裁剪、`designGuide.nonNegotiable` 守禁区。
2. **通用定制 → 货架**：定制板实测后，外部大脑整理要点、本地 CLI（扩展 `derive-block`）提取区块草稿，补齐 LCSC 核对、电气端口、`thermalModel` 与 `testEvidence`（照片/电压电流/温升记录），人审后按社区流程升 L2/L3，`derivedFrom` 记血缘。实测越多，货架越厚。
3. **定位与隐私**：插排标品卖零画板门槛（教学/原型/小批量）；通用定制卖垂直场景快速定制+制造包（工业采集/电机控制）。私有电路默认只存本机 `work/`，未授权不进公共包；下单付款永远人确认。

## 9. 参考资料与 URL

### 本地代码、数据与调研文档（本次直接阅读/测量）

- 代码：`lib/{tools,build,wiring,edaScripts,ir,blocks,pcbVerify,layoutRules,electricalRules,octoRouter,bridge}.mjs`、`server.mjs`、扩展 `lceda-extension/src/logic.js`（`runBuild`）与 `skills/lceda-carrier/SKILL.md`。
- 样本：`packs/esp32-s3-devkitc-1-44p.json`、`packs/mpu6050-gy521-6p.json`、`block-packs/ams1117-5v-to-3v3-ind.json`。
- 既有研究与规范：`docs/IR-SPEC.md`、`docs/llm-agent-pcb-tool-use-research.md`（含 Codex commit `cfbdbdcc4a6308425c91e70d30fca332f1bdd530` 机制分析）、`docs/opensource-pcb-automation-research.md`（含 tscircuit、KiCadRoutingTools、官方 gateway/freerouting 插件源码调研结论）。
- 本地缓存官方文档探桩：`D:\扩展板\tools\eda\apidocs\`（`wire_create.html`、`sch_primitivecomponent.createnetflag.html`、`sch_primitivecomponent.createnetport.html`、`lib_device.search.html`、`pcb_document.startautorouting.html`、`pcb_document.getautojobstatus.html`、`pcb_document.importchanges.html`、`doc_zoom.json`）及 `D:\扩展板\tools\eda\doc_PCB_ManufactureData.json`。

### 官方文档与网页来源（含本次检索 URL）

- 嘉立创 EDA 扩展 API — 原理图导线与旗标/端口：
  - [SCH_PrimitiveWire.create](https://prodocs.lceda.cn/cn/api/reference/pro-api.sch_primitivewire.create.html)
  - [SCH_PrimitiveComponent.createNetFlag](https://prodocs.lceda.cn/cn/api/reference/pro-api.sch_primitivecomponent.createnetflag.html)
  - [SCH_PrimitiveComponent.createNetPort](https://prodocs.lceda.cn/cn/api/reference/pro-api.sch_primitivecomponent.createnetport.html)
  - [SCH_Document.autoLayout（BETA）](https://prodocs.lceda.cn/cn/api/reference/pro-api.sch_document.autolayout.html)
- 嘉立创 EDA 扩展 API — 器件库检索：
  - [LIB_Device.search](https://prodocs.lceda.cn/cn/api/reference/pro-api.lib_device.search.html)
- 嘉立创 EDA 扩展 API — 多图页与原理图导入 PCB：
  - [DMT_Schematic.createSchematicPage（BETA）](https://prodocs.lceda.cn/cn/api/reference/pro-api.dmt_schematic.createschematicpage.html)
  - [DMT_Schematic.getSchematicPageInfo](https://prodocs.lceda.cn/cn/api/reference/pro-api.dmt_schematic.getschematicpageinfo.html)
  - [原理图新建图页与同一 Board 下多图页导入 PCB 用户指南](https://prodocs.lceda.cn/cn/schematic/file-new-schematic-page/index.html)
  - [PCB_Document.importChanges](https://prodocs.lceda.cn/cn/api/reference/pro-api.pcb_document.importchanges.html)
- 嘉立创 EDA 扩展 API — 自动布线作业、层叠与铺铜：
  - [PCB_Document.startAutoRouting](https://prodocs.lceda.cn/cn/api/reference/pro-api.pcb_document.startautorouting.html)
  - [PCB_Document.getAutoJobStatus](https://prodocs.lceda.cn/cn/api/reference/pro-api.pcb_document.getautojobstatus.html)
  - [PCB_Layer.setTheNumberOfCopperLayers（BETA）](https://prodocs.lceda.cn/cn/api/reference/pro-api.pcb_layer.setthenumberofcopperlayers.html)
  - [PCB_PrimitivePour.create](https://prodocs.lceda.cn/cn/api/reference/pro-api.pcb_primitivepour.create.html)
- 嘉立创官方与生态插件/参考：
  - [嘉立创官方 Run API Gateway 插件页（13 域聚合工具、命令组回滚、`eda_order` 默认只回 URL）](https://jlc-ext.com/item/oshwhub/run-api-gateway)
  - [嘉立创EDA专业版更新记录](https://pro.lceda.cn/page/update-record)
  - [社区生态扫描参考（非官方，easyeda-agent ecosystem-survey，供层叠/平台能力边界交叉参考）](https://github.com/zhoushoujianwork/easyeda-agent/blob/main/docs/ecosystem-survey.md)
- 开源参考项目（许可见各仓库；本文仅借鉴算法思想，不引入 GPL/AGPL 代码进 MIT 包）：
  - [tscircuit（MIT/ISC，Circuit JSON 与布线后处理）](https://github.com/tscircuit/tscircuit)
  - [KiCadRoutingTools（MIT，frontier 拆线重布与几何检查）](https://github.com/drandyhaas/KiCadRoutingTools)
  - [Freerouting（GPL，仅外部进程解耦使用）](https://github.com/freerouting/freerouting)

