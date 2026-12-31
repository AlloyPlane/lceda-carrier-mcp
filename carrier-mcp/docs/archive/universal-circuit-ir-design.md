> **归档说明（2026-12-31）**：本文件为历史研究原稿（全文留档未删改正文），结论已被根目录《电路板演进与工具链优化路线图.md》收敛裁决。日常执行请以正式路线图与本文件同级目录下的精炼卡为准。

# 通用电路中间表示（Circuit IR）与 AI 电路生成防幻觉设计报告

> 适用项目：`lceda-carrier-mcp`（零外部依赖 Node.js ESM MCP 服务）。日期：2026-12-31。
> 标记约定：**【已核实】**=本轮在官方文档、本仓库源码/数据包或本机离线 API 快照中直接查证；**【建议】**=作者提出的方案、契约或阈值。专业名词括号注英文。MCP 服务端**绝不调用大模型（LLM）接口**；LLM 只在外部客户端，MCP 提供数据、确定性校验与执行工具。

## 0. 摘要

**【建议】** 引入源级通用电路中间表示 `Circuit IR v2`（`kind:'circuit-ir'`）表达自由器件、电源树、参数化多通道与布局布线约束，经纯确定性编译下降为现有施工 IR 执行，与施工 IR v1.0 分层共存。核心结论：

1. LLM 直接产原生 EDA 文件正确率低，可靠路线是“LLM 产结构化 IR，MCP 用确定性代码展开、ERC 校验、出脚本并回读核对”（SchGen 相关报道直接产 KiCad 仅约 3% 正确【已核实】）。
2. 元数据声明≠规则生效：tscircuit `requiresVoltage` 明写不校验电压，KiCad ERC 质量取决于引脚电气类型填写【已核实】；去耦、I2C 上拉、电压域、电流预算必须在 MCP 内做确定性 ERC 并分级阻断。
3. 选型防编造靠**快照锁定**：`components` 三源（`pack`/`lcsc`/`inline`）中，前两者回填真实 `deviceUuid/libraryUuid`/封装/脚号快照并算 SHA-256 哈希；内联强制 `verified:false`，默认拦截直接出生产板。
4. 原理图采用**网络标签优先（NetLabel-first）**：功能分区网格 + 短桩线 + 电源/地网络标识（NetFlag），`importChanges` 后逐焊盘回读 `getState_Net()`；不做满屏几何长连线。
5. 落地“先 A 后 B”：短期在 `preparePlan` 前编译为现有 plan（快但带卡槽语义），中期给 `build.mjs` 加原子器件（Atomic Component）后端，复用自动布线与四重 PCB 核对。

## 1. 现状审计基线（代码事实）

下表均**【已核实】**（行号为本轮工作树实测）：

| 位置 | 已核实行为 | 通用 IR 启示 |
| --- | --- | --- |
| `lib/wiring.mjs:7,19-71,194` | 保留大电流名 `B+/B-/M+/M-` 触发 `HIGH_CURRENT_FORBIDDEN`；`resolveSelector` 支持 `槽位.脚号/子件.脚号/信号名/pinAliases`，同名信号展开全部匹配脚（`mcu.3V3`→A.21,A.22） | 复用选择器但规范化到 `(instance,subKey,pinNumber)`；电机功率网别靠网名硬编码，改显式 `maxCurrentA` |
| `lib/wiring.mjs:345` | `computeLayout` 按卡槽外包盒左到右、超 `maxBoardWidthMm(150)` 换行货架排布，支持 `originMm/rotation` | 是排针布局器，不懂去耦贴电源脚；原子器件需新布局算法 |
| `lib/electricalRules.mjs:1-30` | 文件头铁律：结果只进 `warnings/electricalChecks` **永不改 `ok`**；`voltageFromNetName` 用正则猜 `3V3/12V/GND`；普通 pack 无 `blockPorts` 时只按网名提示 | 电压名只是标签；新 IR 用显式 `voltageV` 与电源树，ERC 分 `error/warn` 并允许阻断 |
| `lib/blocks.mjs:449,633,774` | `materializeBlockPlan` 把区块展开为 `circuit-block-virtual-slot` 虚拟卡槽，内部网 `NINT_<hash>_<seq>` | 区块内部回路自动成网；自由器件长期伪装卡槽会带位号 J、外框丝印、`EMPTY_SLOTS` 等副作用 |
| `lib/ir.mjs`、`docs/IR-SPEC.md` | 施工 IR `irVersion:'1.0'`，含 `designator/deviceUuid/pinCount/schX/schY/placements/expectedNets`（`designator.pinNumber` 级） | 源级 IR 编译终点可落 IR v1.0 超集（或 `1.1`），保住下游脚本投资 |
| `lib/tools.mjs:150-269` | `validate_wiring_table` 的 `plan` 为 `{anyOf:[{type:'object'},{type:'string'}]}` 外层无 `type`；`build_carrier_pcb` handler 同样先 `preparePlan(a)`，故工具层支持 `blocks`（直接调 `lib/build.mjs` 才不走 `preparePlan`） | 新 IR 工具入参直接收带 `type:'object'` 的对象，不写裸 `anyOf`；两条出板路径都经 `preparePlan` 利于分流 |
| `lib/edaScripts.mjs:50-99,116,274,286` | `lib_Device.getByLcscIds` 优先、`lib_Device.get` 兜底；`create` 后 `getAllPinsByPrimitiveId` 强核 `pinCount`；`PrimitiveWire.create(..., w.net)` 拉短桩线；`importChanges` 失败抛错；`autoRouting()` 后逐焊盘 `getState_Net()` 对 `expectedNets`，另有 DRC/几何短路开路/电源轨短路核对 | 真器件获取、脚数核对与四重 PCB 验收底座已存在，新 IR 只须产出正确 `components/placements/expectedNets` 即可完整继承 |

另注【已核实】：客户端参数裁剪真实存在（如 Codex 系把无 `type` 的 schema 属性洗成 `{}`）；本仓库 `plan` 的裸 `anyOf` 即脆弱点，新工具必须规避。

## 2. 外部方案与幻觉证据

### 2.1 横向对比（事实均【已核实】，URL 附于表内）

| 生态 | 描述与选型锁定 | 规则/编译检查 | 布局布线 | 对本项目启示与 URL |
| --- | --- | --- | --- | --- |
| atopile | `.ato` 声明式模块/引脚/参数区间（`&=`,`>=`），矛盾即空集；`picks.ato` 与 `keep_picked_parts` 锁型号 | 六阶段编译（编译→参数→选件→检查→板→制造）；`POST_INSTANTIATION_DESIGN_CHECK`/`POST_SOLVE` 两阶段检查，官方示例含 **I2C 上拉存在与阻值窗口**；短路（NetTie 例外）、开路、3D 干涉、IPC-2221 电压间距，`Status.INVALID` 阻断 | 先放最受约束件（固定接插件、主芯片组、自动贴电源脚去耦）；分阶段布线局部 rip-up；`uses_layout` `LOCKED/SEED` | 先锁选型再算约束、检查分级阻断、布局锁定复用。`https://atopile.io/learn/compiler-and-checks`、`https://atopile.io/learn/layout`、`https://atopile.io/learn/ato-language` |
| tscircuit | TSX/JSON `pinLabels/footprint(portHints)/supplierPartNumbers.jlcpcb`；不填供应商件由云端选件引擎自动扫库存选型 | `requiresVoltage` **明写不校验网络电压**，`shouldHaveDecouplingCapacitor` 仅元数据；缺线诊断只覆盖 `requiresPower/Ground/Voltage` 与 `mustBeConnected` 显式 opt-in 脚 | `pcbGrid/pcbFlex/pcbPack` 标 beta，`Combining Layout Methods` 标 TODO | 反证“声明字段≠校验生效”；内联 pinMap 也会填错；须锁 lcsc 防自动换件。`https://docs.tscircuit.com/guides/tscircuit-essentials/configuring-chips`、`https://docs.tscircuit.com/guides/tscircuit-essentials/pin-attributes`、`https://docs.tscircuit.com/guides/tscircuit-essentials/automatic-pcb-layout` |
| SKiDL | Python `Part/Net/Bus`、`@SubCircuit` 层级，产 KiCad `.net` | `ERC()` 查未连/单脚/电源驱动等级（`net.drive=POWER`）与 `NC` 网 | 不做 PCB 布局 | `+=` 静默合并两网（误接即短路）；正则选脚多匹配只警告取第一个【已核实】。`https://skidl.readthedocs.io/en/latest/usage.html` |
| KiCad 9 原生 | 符号声明 pin electrical type；推荐 `Update PCB from Schematic`（“无需再用 netlist 文件”） | 默认：未连脚(Input 无驱动/Input Power 无驱动输出→Error，PWR_FLAG 可解且每网 1 标)、输出对输出默认 Error、NC 已连 Warning、Label 未连 Error、离 50mil 网格 Warning；同号脚不同网必错。手册：“ERC 质量直接取决于引脚电气属性声明的细致程度”。网类线宽非强制最小值，须自定义规则 | Rule areas(keepout) 按层禁走线/过孔/铺铜/器件 | 载板拼装常缺电源驱动链与电气类型声明，MCP 必须补确定性 ERC。`https://docs.kicad.org/9.0/en/eeschema/eeschema.html`、`https://docs.kicad.org/9.0/en/pcbnew/pcbnew.html` |

### 2.2 AI 幻觉实证与本机旁证

- **原生图纸生成不可靠【已核实】**：atopile 文章引 SchGen 称同一模型直接产 KiCad 文件约 3% 正确、最佳代码格式 60.5%（`https://atopile.io/can-ai-design-a-pcb`）；SchGen 论文指出模型多轮迭代也难判导线相交连通（`https://arxiv.org/html/2605.30345v2`）。
- **非官方社区经验贴【已核实页面存在】**（`https://m.blog.csdn.net/weixin_46881784/article/details/165618469`）：符号库 Y 向上而图纸 Y 向下致坐标错、`lib_symbols` 前缀缺失、跨页须全局标签、重复单元过近致相邻线/标签短路，作者靠 `kicad-cli sch export netlist` 对照预期节点数自验——佐证“必须回读网络而非只看脚本返回”。
- **本机 `.kicad-mcp` / `.luma-mcp` 只读旁证【已核实，不含也不读取任何密钥内容】**：前者有 `freerouting.jar` 等工具资产；其 `data/jlcpcb_parts.db` 的 `components` 表只有商品元数据列，**无 pinMap 或 EDA UUID 列且当前 0 行**——说明立创商品缓存≠EDA 引脚数据。后者仅见少量 `.ses` 日志类文件，无明确 MCP 工具名可提取，按要求略过。

### 2.3 纯网表绕过原理图 vs NetLabel 优先

先区分三种“网表（Netlist）”【已核实】：① KiCad 原理图/PCB 连接网表（位号+封装+网络节点，KiCad 9 推荐直接前向标注而非文件导入）；② **SPICE 仿真网表**（含模型卡与 `.op/.tran` 仿真控制，缺封装几何映射，不能直接当建板网表）；③ **IPC-D-356A/B**（Bare Substrate Electrical Test Data Format，裸板电测数据格式，含测试点坐标，供厂内开短路测试而非传递原理图；`https://cssn.net.cn/cssn/productDetail/a2ccf13255b4d0667eb9d1625ce0928c`、`https://jlcpcb.com/blog/clean-pcb-netlist-foundation`）。**把 IPC-D-356 或 SPICE 网表当原理图输入是典型幻觉**。

**【建议】** 纯靠 EDA API/脚本直接摆封装并按网表建 PCB（完全跳过原理图）技术上可行，优点是绕开画线美观难题、配合 `expectedNets` 与逐焊盘回读照样保证 PCB 网络正确；但代价是：交付工程无人类可维护的原理图（单一事实源缺失）、少了原理图审查面、若绕开 EDA 网络导入而直接在 PCB 拉几何线，接错到“合法但错误的网络”时几何 DRC 查不出，只能靠 `expectedNets` 抓。故推荐折中：**保留原理图文档，但用 NetLabel 优先**——器件按功能分区摆放，电源/地用 NetFlag，信号用短桩线+显式网络名（必要时 NetPort），经 `importChanges` 传递网络。既有可读原理图，又把几何连通歧义压到最小。

### 2.4 本机离线 EDA API 快照事实（未启动 EDA）

以下来自只读目录 `D:\扩展板	ools\edapidocs\`【已核实】，相关页均标 **BETA 预览**：

1. **取件**：`lib_device.search.html` 的 `lib_Device.search(key,...)` 是模糊搜索，可能返回 `C99xxxxxxx` 社区伪编号或近似型号；文档建议精确选型用 `searchByProperties({supplierId:'C1523'})`（独立页不在快照中，列为待 EDA 内探针确认项）；冷启动约 2s 内可抛 `DOCUMENT_NOT_READY`。`lib_device.get.html` 为 `lib_Device.get(deviceUuid, libraryUuid?)`；`getByLcscIds` 虽本地无独立 HTML 但已在 `edaScripts.mjs:53` 实战使用。精确锁定优先走 `getByLcscIds`/`get`。
2. **放置与引脚坐标**：`sch_primitivecomponent.create.html`：`create(component, x, y, subPartName?, rotation?, mirror?, addIntoBom?, addIntoPcb?)`；`x/y` 为**器件锚点非外形中心**，单位 **10mil**；引脚可能落在 `698.5` 半格坐标，连线端点**必须用原始坐标**，四舍五入会产生 `$xNnn` 碎线；`rotation` 硬编码 0 会使旋转器件引脚错位。可用 `LIB_Symbol.getGeometry()`/`SCH_SourcePin.getGeometry()` 辅助，本仓库 `getAllPinsByPrimitiveId` 路径已可行。
3. **网络标识与导线规则**：快照内**没有独立 `NetLabel` 原语 HTML**（本报告不臆造方法名），但有 `createNetFlag('Power'|'Ground'|'AnalogGround'|'ProtectGround', net, x, y, rotation?, mirror?)`（`rotation=0` 电源朝上引脚在下、地朝下引脚在上）与 `createNetPort('IN'|'OUT'|'BI', net, x, y, ...)`（`sch_primitivecomponent.createnetflag.html`/`createnetport.html`）。`wire_create.html` 的 `PrimitiveWire.create(line, net?, ...)`：同数组折线须首尾相连且横平竖直；端点落在线上自动打断成 junction；**十字交叉不自动连通，须共享端点**；按 WIRE 组（group）管连通（异组端点重合也不连通，同网折线自动并组）；显式 `net` 落点若已有异网标签则**创建失败返回空**。
4. **【建议】** 落地：沿用现有从引脚原始坐标拉 ±30 单位（30×10mil=300mil=7.62mm）短桩线并传 `net` 的做法，电源/地外端叠 `createNetFlag`（地角度以探针回读引脚朝上为准），跨图页才用 `createNetPort`；任何 `create` 返回空立即报错，最后 `importChanges` + 逐焊盘 `getState_Net()` 兜底。

## 3. 通用电路中间表示 Circuit IR v2 设计

### 3.1 定位、双层 IR 关系与引脚引用语法

**【建议】** 将 Circuit IR 分为两层，不推翻现有 IR v1.0：

- **源级 IR（Source Circuit IR）**：`kind: "circuit-ir"`、`irVersion: "2.0"`。表达自由原子器件、多通道参数化实例、电源域树、差分对与布线约束，供 LLM 生成、人审阅、MCP 校验与快照锁定。
- **施工 IR（Build IR）**：现有 `irVersion: "1.0"`（`sourceFormat` 扩展为 `"circuit-ir-v2"`）。把源级 IR 展开并绑定快照后，产出原子化的 `components`（真实位号前缀如 U/C/R/J，而非全部 J）、`placements`（`targetXMil/targetYMil`）、`expectedNets`（`designator.pinNumber` 级）和 `wires`（短桩线+网络名），交给 `edaScripts.mjs` 与 `build.mjs` 执行。

**统一端点引用语法（源级 `nets[].pins[]` 元素）**【建议】：
按以下优先级在展开后的实例表（原子器件 + pack 子件 + block 端口）中解析，做到零歧义：

1. `blockId.portName`：如 `"buck5v.DC_IN"`（区块端口，语法沿用例② `"电源1.VIN"`）。
2. `ref.pinNumber`：原子器件直接脚号，如 `"ldo3v3.3"`、`"jVin.1"`。
3. `ref.subKey.pinNumber`：pack 指定子件脚号，如 `"mcu.A.11"`（与现有 `resolveSelector` 的 `子件.脚号` 一致）。
4. `ref.signal`：信号别名，如 `"mcu.IO8"`。若匹配多个物理脚（如 `mcu.3V3` 命中 A.21、A.22），**电源/地类信号允许展开为多节点但必须处于同一电压域；普通信号匹配多脚则报 `AMBIGUOUS_SIGNAL_PIN` 错误**，要求改写 `ref.subKey.pinNumber`（这一点比 SKiDL 正则多匹配只取第一个更安全【建议】）。

此外提供顶层 `noConnect: ["u1.7", ...]` 显式声明空脚，语义对应 KiCad 的 NC 标志与 SKiDL 的 `NC` 网（**【建议】** 接入 KiCad 同款规则：`noConnect` 上的脚若又出现在 `nets` 中，报 `NC_PIN_CONNECTED` 警告/错误；未声明 `noConnect` 的悬空输入脚由 ERC 报 `FLOATING_INPUT`）。

### 3.2 顶层字段与 JSON Schema 防清洗铁律

顶层字段总表（全部 **【建议】**）：

| 字段 | JSON 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `kind` / `irVersion` | string | 是 | 固定 `"circuit-ir"` / `"2.0"`，供 `preparePlan` 识别分流 |
| `project` | object | 是 | `{ name, description? }` |
| `components` | object（map） | 否 | 键为组件模板或原子实例 id；值含 `source`、`refPrefix?`、`value?`、`footprint?`、`pinoutVerified?`、`snapshot?`、`snapshotHash?`、`pinAttributes?`、`params?`（数值参数表） |
| `instances` | array | 否 | 多通道参数化实例化模板：`{ id, componentRef, count, startIndex?, params?, netBindings? }`；展开出 `<id><i>`（如 `mdrv1`、`mdrv2`）实例，其中 `netBindings` 的键为信号名/脚号，值支持 `{i}` 占位符替换为通道序号 |
| `slots` / `blocks` | array | 否 | 兼容现有插排卡槽与电路区块包；`blocks` 端口可直接被 `nets[].pins` 以 `blockId.port` 引用 |
| `nets` | array | 是（可空） | 数组对象：`{ name, kind:'signal'\|'power'\|'gnd', voltageV?, maxCurrentA?, impedanceOhm?, traceWidthMm?, clearanceMm?, layers?, pins:[...], differentialPair?, routing? }` |
| `powerDomains` | array | 否 | 电源树与预算：`{ id, net, voltageV, sourceDomainId?, regulatorRef?, budgetA, inputCurrentA?, loads?:[{ref,currentA}] }`；无 `sourceDomainId` 的根域表示外部输入电源 |
| `constraints` | array | 否 | 以 `kind` 判别：`near` / `edge` / `keepout` / `thermal` / `layerCount` |
| `noConnect` | array of string | 否 | 显式 NC 脚引用列表 |
| `options` | object | 否 | `{ autoRoute?, silk?, isolatedSession?, headless?, allowUnverifiedPinout?, ercMode?, layoutMode? }` |
| `meta` | object | 否 | 编译器回填的说明、旧格式来源标记等（不承载权威电气参数） |

`components` 三源语义（**【建议】**）：

- `source.kind="pack"`：引用 `packs/` 下本地包 id（如 `esp32-s3-devkitc-1-44p`），继承其各子件 `instances[].pinMap/deviceUuid` 与顶层 `pinoutVerified`。注意现有 `packs/esp32-s3-devkitc-1-44p.json` 顶层没有 `lcsc` 字段、只有子件 `deviceUuid`（`bf11668af1944ff2a5dc0d239580fe12`），编译器按各子件 `deviceUuid` 走 `lib_Device.get` 绑定。
- `source.kind="lcsc"`：只要求 `lcsc`（如 `"C6186"`）；可附期望 `deviceUuid`、`pinCount` 供一致性核对。真实 `libraryUuid`、封装名 `footprintName` 与逐脚号表 `pins` 由 `lib_Device.getByLcscIds` / `lib_Device.get` 在快照绑定期回填。源 IR 也可写 `pinMap` 作为“期望脚号→信号别名”声明，但必须与快照脚号集合相容，否则报错。
- `source.kind="inline"`：调用者内联 `symbol`、`footprint`、`pinMap`（`脚号字符串 → 信号名`）。**Schema 层**用 `enum:[false]` 要求 `verified` 字段为 `false`（若省略则由编译器补 `false`）；**编译器代码层**无条件强制 `verified=false` 并设 `pinoutVerified=false`——即便用户在 JSON 里篡改 `verified:true` 也会被覆盖。未升级到 `lcsc`/`pack` 快照前，严格出板被 `PINOUT_UNVERIFIED` 阻断（沿用现有 `allowUnverifiedPinout:true` 显式风险授权通道）。

**防客户端 schema 清洗的五条铁律（【建议】，直接针对 Codex 等客户端把无 `type` 属性洗成 `{}` 的行为）**：

1. 每一个 `properties.<key>` 节点、数组 `items`、对象字典的 `additionalProperties` **值对象**（不是 `true/false` 布尔简写）、以及 `anyOf`/`oneOf` 的**每个分支对象**，自身都必须带 `"type"`。
2. 使用 `anyOf` 联合时，外层节点也写与所有分支相容的 `"type":"object"`（本设计的 `source` 与 `constraints` 三个/五个分支全是对象），判别字段 `kind` 内写 `"type":"string"` 加 `"enum":[...]`，不只写 `const`。
3. 禁止用裸 `anyOf: [{type:'object'},{type:'string'}]` 表示“对象或 JSON 字符串”的 `plan` 入参；新 IR 入参直接收 JSON 对象 `{ "type":"object", ... }`，旧字符串输入放独立可选字段或工具层预处理。
4. 可选附加字段靠 JSON Schema 默认允许（省略 `additionalProperties` 即可），不写 `additionalProperties: true`，也不写只有 `patternProperties` 而无 `type` 的节点。
5. 数值联合（如 `number|string`）尽量避免；`params` 统一约定为数值表 `{ "type":"object", "additionalProperties":{ "type":"number" } }`，字符串参数放专门字段。

以下 Schema 片段真实可解析，覆盖 `components.source` 三选一 `anyOf`、`nets`（含 `differentialPair`、受控阻抗、线宽）、`powerDomains` 与五类 `constraints`（**【建议】** 草案）：

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "https://carrier-mcp.local/schemas/circuit-ir-v2.schema.json",
  "title": "Circuit IR v2",
  "type": "object",
  "required": ["kind", "irVersion", "project", "nets"],
  "properties": {
    "kind": { "type": "string", "enum": ["circuit-ir"] },
    "irVersion": { "type": "string", "enum": ["2.0"] },
    "project": {
      "type": "object",
      "required": ["name"],
      "properties": {
        "name": { "type": "string" },
        "description": { "type": "string" }
      }
    },
    "components": {
      "type": "object",
      "additionalProperties": { "type": "object", "$ref": "#/$defs/component" }
    },
    "instances": {
      "type": "array",
      "items": {
        "type": "object",
        "required": ["id", "componentRef", "count"],
        "properties": {
          "id": { "type": "string" },
          "componentRef": { "type": "string" },
          "count": { "type": "integer", "minimum": 1 },
          "startIndex": { "type": "integer", "minimum": 0 },
          "params": {
            "type": "object",
            "additionalProperties": { "type": "number" }
          },
          "netBindings": {
            "type": "object",
            "additionalProperties": { "type": "string" }
          }
        }
      }
    },
    "slots": {
      "type": "array",
      "items": {
        "type": "object",
        "required": ["id", "pack"],
        "properties": {
          "id": { "type": "string" },
          "pack": { "type": "string" },
          "originMm": { "type": "array", "items": { "type": "number" } },
          "rotation": { "type": "number" }
        }
      }
    },
    "blocks": {
      "type": "array",
      "items": {
        "type": "object",
        "required": ["id", "pack"],
        "properties": {
          "id": { "type": "string" },
          "pack": { "type": "string" }
        }
      }
    },
    "nets": {
      "type": "array",
      "items": {
        "type": "object",
        "required": ["name", "kind", "pins"],
        "properties": {
          "name": { "type": "string" },
          "kind": { "type": "string", "enum": ["signal", "power", "gnd"] },
          "voltageV": { "type": "number" },
          "maxCurrentA": { "type": "number" },
          "impedanceOhm": { "type": "number" },
          "traceWidthMm": { "type": "number" },
          "clearanceMm": { "type": "number" },
          "layers": { "type": "array", "items": { "type": "string" } },
          "pins": { "type": "array", "items": { "type": "string" } },
          "differentialPair": {
            "type": "object",
            "required": ["name", "polarity"],
            "properties": {
              "name": { "type": "string" },
              "polarity": { "type": "string", "enum": ["P", "N"] },
              "targetImpedanceOhm": { "type": "number" }
            }
          },
          "routing": {
            "type": "object",
            "properties": {
              "topology": { "type": "string", "enum": ["star", "daisy-chain", "short"] },
              "maxLengthMm": { "type": "number" },
              "priority": { "type": "integer" }
            }
          }
        }
      }
    },
    "powerDomains": {
      "type": "array",
      "items": {
        "type": "object",
        "required": ["id", "net", "voltageV", "budgetA"],
        "properties": {
          "id": { "type": "string" },
          "net": { "type": "string" },
          "voltageV": { "type": "number" },
          "sourceDomainId": { "type": "string" },
          "regulatorRef": { "type": "string" },
          "budgetA": { "type": "number" },
          "inputCurrentA": { "type": "number" },
          "loads": {
            "type": "array",
            "items": {
              "type": "object",
              "required": ["ref", "currentA"],
              "properties": {
                "ref": { "type": "string" },
                "currentA": { "type": "number" }
              }
            }
          }
        }
      }
    },
    "constraints": {
      "type": "array",
      "items": {
        "type": "object",
        "anyOf": [
          {
            "type": "object",
            "required": ["kind", "target", "anchor", "maxDistanceMm"],
            "properties": {
              "kind": { "type": "string", "enum": ["near"] },
              "target": { "type": "string" },
              "anchor": { "type": "string" },
              "maxDistanceMm": { "type": "number" }
            }
          },
          {
            "type": "object",
            "required": ["kind", "target", "side", "faceOut"],
            "properties": {
              "kind": { "type": "string", "enum": ["edge"] },
              "target": { "type": "string" },
              "side": { "type": "string", "enum": ["left", "right", "top", "bottom"] },
              "faceOut": { "type": "boolean" },
              "offsetMm": { "type": "number" }
            }
          },
          {
            "type": "object",
            "required": ["kind", "rectMm", "forbid"],
            "properties": {
              "kind": { "type": "string", "enum": ["keepout"] },
              "rectMm": { "type": "array", "items": { "type": "number" } },
              "forbid": { "type": "array", "items": { "type": "string" } }
            }
          },
          {
            "type": "object",
            "required": ["kind", "source", "minDistanceMm"],
            "properties": {
              "kind": { "type": "string", "enum": ["thermal"] },
              "source": { "type": "string" },
              "minDistanceMm": { "type": "number" },
              "targets": { "type": "array", "items": { "type": "string" } }
            }
          },
          {
            "type": "object",
            "required": ["kind", "count"],
            "properties": {
              "kind": { "type": "string", "enum": ["layerCount"] },
              "count": { "type": "integer", "enum": [2, 4, 6] }
            }
          }
        ]
      }
    },
    "noConnect": { "type": "array", "items": { "type": "string" } },
    "options": {
      "type": "object",
      "properties": {
        "autoRoute": { "type": "boolean" },
        "silk": { "type": "boolean" },
        "isolatedSession": { "type": "boolean" },
        "headless": { "type": "boolean" },
        "allowUnverifiedPinout": { "type": "boolean" },
        "ercMode": { "type": "string", "enum": ["strict", "warn"] },
        "layoutMode": { "type": "string", "enum": ["legacy-flow", "constraint", "hybrid"] }
      }
    },
    "meta": { "type": "object" }
  },
  "$defs": {
    "source": {
      "type": "object",
      "anyOf": [
        {
          "type": "object",
          "required": ["kind", "pack"],
          "properties": {
            "kind": { "type": "string", "enum": ["pack"] },
            "pack": { "type": "string" }
          }
        },
        {
          "type": "object",
          "required": ["kind", "lcsc"],
          "properties": {
            "kind": { "type": "string", "enum": ["lcsc"] },
            "lcsc": { "type": "string", "pattern": "^C[0-9]+$" },
            "deviceUuid": { "type": "string" },
            "libraryUuid": { "type": "string" },
            "pinCount": { "type": "integer" },
            "pinMap": {
              "type": "object",
              "additionalProperties": { "type": "string" }
            }
          }
        },
        {
          "type": "object",
          "required": ["kind", "symbol", "footprint", "pinMap"],
          "properties": {
            "kind": { "type": "string", "enum": ["inline"] },
            "symbol": { "type": "string" },
            "footprint": { "type": "string" },
            "pinMap": {
              "type": "object",
              "additionalProperties": { "type": "string" }
            },
            "lcsc": { "type": "string" },
            "deviceUuid": { "type": "string" },
            "libraryUuid": { "type": "string" },
            "verified": { "type": "boolean", "enum": [false] }
          }
        }
      ]
    },
    "component": {
      "type": "object",
      "required": ["source"],
      "properties": {
        "source": { "type": "object", "$ref": "#/$defs/source" },
        "refPrefix": { "type": "string" },
        "value": { "type": "string" },
        "footprint": { "type": "string" },
        "valueOhm": { "type": "number" },
        "pinAttributes": {
          "type": "object",
          "additionalProperties": { "type": "string" }
        },
        "pinoutVerified": { "type": "boolean" },
        "snapshotHash": { "type": "string" },
        "snapshot": {
          "type": "object",
          "properties": {
            "deviceUuid": { "type": "string" },
            "libraryUuid": { "type": "string" },
            "footprintName": { "type": "string" },
            "pinCount": { "type": "integer" }
          }
        },
        "params": {
          "type": "object",
          "additionalProperties": { "type": "number" }
        }
      }
    }
  }
}
```

注意：上面片段里 `properties.source` 用 `$ref` 指向 `$defs.source`。为彻底防“只识别内联 `type`、不解析 `$ref`”的极简客户端清洗器，**【建议】** 在注册 MCP 工具时运行一个 20 行的纯 JS 内联展开器（`dereferenceSchema`），把所有 `$ref` 原地替换为 `$defs` 深拷贝后再返回给客户端，保证出栈的 MCP `inputSchema` 不含 `$ref` 且每个属性节点均带 `type`。离线单元测试可直接模拟“删除所有无 `type` 属性的 properties 节点”后验证 Schema 行为不变（见第 7 节）。

补充 `$defs.component` 中可选 `pinAttributes` 的含义【建议】：键为脚号字符串，值为 `"power-in"`、`"power-out"`、`"input"`、`"output"`、`"passive"` 之一（类型上 Schema 用 `additionalProperties:{type:"string"}` 并配 `type:"object"`，编译期再校验枚举值）。它用于给内联符号补电气类型提示；pack/lcsc 器件优先采用库快照或区块包 `blockPorts` 的真实电气属性，未声明者标注“推断类型”，ERC 结果中区分“显式声明”与“推断”置信度，避免像 KiCad 那样因漏填引脚类型而漏报（KiCad 官方原话见 2.1 节）。

### 3.3 完整示例①：ESP32-S3 + 激光 ToF + 两路直流电机 + 降压电源

本示例展示：三源器件混用、`blocks` 与原子 `components` 共存、`instances` 参数化展开两路 H 桥、`powerDomains` 三级电源树（12V→5V→3.3V）、去耦电容与 I2C 上拉正例、`differentialPair` 差分对约束、NC 脚声明以及全部五类布局约束（`near/edge/thermal/keepout/layerCount`）。

**数据真实性说明（重要）**：下文中 `mcu` 的 `IO8`（A.11）、`IO9`（A.8）、`IO19`（B.3）、`IO20`（B.4）、`3V3`（A.21/22）均来自本地已核包 `packs/esp32-s3-devkitc-1-44p.json`【已核实】；`C6186`（AMS1117-3.3，本地包脚序 1=GND、2/4=VOUT、3=VIN，`pinCount:4`）、`C96446`（10uF 25V 0603）、`C138340`（100nF 50V 0805，uuid `0304e5b4ca604354909c6d389557e6fa`）、`C474881`（KF301-2P 螺丝端子，1 正 2 地，uuid `41ddecaaf01b4c1aa92ec4bfe22149b7`）均摘自本地 `block-packs/*.json`【已核实其存在于本地包文件，但相应区块标为 `L0-reference` 未打板实测】；`buck5v` 引用的 `lm2596-5v-buck-charger` 端口 `DC_IN/5V_OUT/GND` 同样来自本地区块包。**而 `tof1`、H 桥模板 `hbridge`、上拉电阻 `rSda/rScl` 的阻值对应封装占位、`jusb` 的 `symbol/footprint/pinMap` 全部是教学结构示意，不是任何具体芯片（如 VL53L0X）数据手册针序**。因此按设计它们会被强制标记 `verified:false`，严格出板会被 `PINOUT_UNVERIFIED` 拦截——这个示例刻意把“防幻觉门禁会拦什么”演出来，而不是伪造几个看起来真实的 UUID 骗过读者。真实项目中这些内联项应由第 5 节的快照锁定工具替换为 `pack`/`lcsc` 源。

```json
{
  "kind": "circuit-ir",
  "irVersion": "2.0",
  "project": {
    "name": "esp32s3_tof_2motor_ir_demo",
    "description": "ESP32-S3 排母包 + 12V降压5V(LM2596区块) + 5V转3.3V(AMS1117) + I2C ToF + 两路电机驱动结构演示；内联器件未核实针序，用于演示电源树、ERC与防幻觉门禁。"
  },
  "components": {
    "mcu": {
      "source": { "kind": "pack", "pack": "esp32-s3-devkitc-1-44p" }
    },
    "jVin": {
      "source": {
        "kind": "lcsc",
        "lcsc": "C474881",
        "deviceUuid": "41ddecaaf01b4c1aa92ec4bfe22149b7",
        "pinCount": 2
      },
      "refPrefix": "J",
      "value": "KF301-2P-12VIN"
    },
    "ldo3v3": {
      "source": {
        "kind": "lcsc",
        "lcsc": "C6186",
        "deviceUuid": "9f9c6cb41c7449fd8acf96aceed2661a",
        "pinCount": 4,
        "pinMap": { "1": "GND", "2": "VOUT", "3": "VIN", "4": "VOUT" }
      },
      "refPrefix": "U",
      "value": "AMS1117-3.3",
      "pinAttributes": { "3": "power-in", "2": "power-out", "4": "power-out", "1": "power-in" },
      "params": { "maxInputVoltageV": 12, "ratedCurrentA": 0.5 }
    },
    "cldoIn": {
      "source": {
        "kind": "lcsc",
        "lcsc": "C96446",
        "deviceUuid": "2c0b8c28991349ce9fd1ddf484d5b92d",
        "pinCount": 2
      },
      "refPrefix": "C",
      "value": "10uF"
    },
    "cldoOut": {
      "source": {
        "kind": "lcsc",
        "lcsc": "C96446",
        "deviceUuid": "2c0b8c28991349ce9fd1ddf484d5b92d",
        "pinCount": 2
      },
      "refPrefix": "C",
      "value": "10uF"
    },
    "c3v3mcu": {
      "source": {
        "kind": "lcsc",
        "lcsc": "C138340",
        "deviceUuid": "0304e5b4ca604354909c6d389557e6fa",
        "pinCount": 2
      },
      "refPrefix": "C",
      "value": "100nF"
    },
    "tof1": {
      "source": {
        "kind": "inline",
        "symbol": "TOF_I2C_4P_DEMO",
        "footprint": "HDR-TH_4P-P2.54_DEMO",
        "pinMap": { "1": "VCC", "2": "GND", "3": "SDA", "4": "SCL" }
      },
      "refPrefix": "U",
      "value": "TOF_DEMO_UNVERIFIED",
      "pinAttributes": { "1": "power-in", "2": "power-in", "3": "input", "4": "input" },
      "params": { "logicVoltageV": 3.3 }
    },
    "rSda": {
      "source": {
        "kind": "inline",
        "symbol": "RES_0603_DEMO",
        "footprint": "R0603",
        "pinMap": { "1": "P1", "2": "P2" }
      },
      "refPrefix": "R",
      "value": "4.7k",
      "valueOhm": 4700
    },
    "rScl": {
      "source": {
        "kind": "inline",
        "symbol": "RES_0603_DEMO",
        "footprint": "R0603",
        "pinMap": { "1": "P1", "2": "P2" }
      },
      "refPrefix": "R",
      "value": "4.7k",
      "valueOhm": 4700
    },
    "hbridge": {
      "source": {
        "kind": "inline",
        "symbol": "HBRIDGE_DEMO",
        "footprint": "QFN_8_DEMO",
        "pinMap": {
          "1": "VM",
          "2": "GND",
          "3": "VCC",
          "4": "IN1",
          "5": "IN2",
          "6": "PWM",
          "7": "OUT1",
          "8": "OUT2"
        }
      },
      "refPrefix": "U",
      "value": "HBRIDGE_DEMO_UNVERIFIED",
      "pinAttributes": { "1": "power-in", "2": "power-in", "3": "power-in", "4": "input", "5": "input", "6": "input" },
      "params": { "logicVoltageV": 3.3, "ratedCurrentA": 1.5 }
    },
    "jM1": {
      "source": {
        "kind": "lcsc",
        "lcsc": "C474881",
        "deviceUuid": "41ddecaaf01b4c1aa92ec4bfe22149b7",
        "pinCount": 2
      },
      "refPrefix": "J",
      "value": "MOTOR1_TERM"
    },
    "jM2": {
      "source": {
        "kind": "lcsc",
        "lcsc": "C474881",
        "deviceUuid": "41ddecaaf01b4c1aa92ec4bfe22149b7",
        "pinCount": 2
      },
      "refPrefix": "J",
      "value": "MOTOR2_TERM"
    },
    "jusb": {
      "source": {
        "kind": "inline",
        "symbol": "USB_5P_DEMO",
        "footprint": "USB_5P_DEMO",
        "pinMap": { "1": "VBUS", "2": "DM", "3": "DP", "4": "GND", "5": "SHIELD" }
      },
      "refPrefix": "J",
      "value": "USB_DEMO_UNVERIFIED"
    }
  },
  "instances": [
    {
      "id": "mdrv",
      "componentRef": "hbridge",
      "count": 2,
      "startIndex": 1,
      "params": { "logicVoltageV": 3.3, "ratedCurrentA": 1.5 },
      "netBindings": {
        "VM": "VIN_12V",
        "GND": "GND",
        "VCC": "+3V3"
      }
    }
  ],
  "blocks": [
    { "id": "buck5v", "pack": "lm2596-5v-buck-charger" }
  ],
  "nets": [
    {
      "name": "VIN_12V",
      "kind": "power",
      "voltageV": 12,
      "maxCurrentA": 6,
      "traceWidthMm": 2.5,
      "pins": ["jVin.1", "buck5v.DC_IN"],
      "routing": { "topology": "star", "priority": 5 }
    },
    {
      "name": "+5V",
      "kind": "power",
      "voltageV": 5,
      "maxCurrentA": 2.5,
      "traceWidthMm": 1.8,
      "pins": ["buck5v.5V_OUT", "ldo3v3.3", "cldoIn.1"]
    },
    {
      "name": "+3V3",
      "kind": "power",
      "voltageV": 3.3,
      "maxCurrentA": 0.5,
      "traceWidthMm": 0.8,
      "pins": [
        "ldo3v3.2",
        "ldo3v3.4",
        "cldoOut.1",
        "c3v3mcu.1",
        "tof1.VCC",
        "rSda.2",
        "rScl.2"
      ]
    },
    {
      "name": "GND",
      "kind": "gnd",
      "voltageV": 0,
      "pins": [
        "jVin.2",
        "buck5v.GND",
        "ldo3v3.1",
        "cldoIn.2",
        "cldoOut.2",
        "c3v3mcu.2",
        "tof1.GND",
        "jusb.4"
      ]
    },
    {
      "name": "I2C_SDA",
      "kind": "signal",
      "voltageV": 3.3,
      "pins": ["mcu.IO8", "tof1.SDA", "rSda.1"],
      "routing": { "topology": "short", "maxLengthMm": 120 }
    },
    {
      "name": "I2C_SCL",
      "kind": "signal",
      "voltageV": 3.3,
      "pins": ["mcu.IO9", "tof1.SCL", "rScl.1"],
      "routing": { "topology": "short", "maxLengthMm": 120 }
    },
    { "name": "M1_IN1", "kind": "signal", "voltageV": 3.3, "pins": ["mcu.IO13", "mdrv1.IN1"] },
    { "name": "M1_IN2", "kind": "signal", "voltageV": 3.3, "pins": ["mcu.IO12", "mdrv1.IN2"] },
    { "name": "M1_PWM", "kind": "signal", "voltageV": 3.3, "pins": ["mcu.IO11", "mdrv1.PWM"] },
    { "name": "M2_IN1", "kind": "signal", "voltageV": 3.3, "pins": ["mcu.IO10", "mdrv2.IN1"] },
    { "name": "M2_IN2", "kind": "signal", "voltageV": 3.3, "pins": ["mcu.IO18", "mdrv2.IN2"] },
    { "name": "M2_PWM", "kind": "signal", "voltageV": 3.3, "pins": ["mcu.IO17", "mdrv2.PWM"] },
    {
      "name": "M1_A",
      "kind": "signal",
      "maxCurrentA": 2.0,
      "traceWidthMm": 1.2,
      "pins": ["mdrv1.OUT1", "jM1.1"],
      "routing": { "topology": "short", "priority": 10 }
    },
    {
      "name": "M1_B",
      "kind": "signal",
      "maxCurrentA": 2.0,
      "traceWidthMm": 1.2,
      "pins": ["mdrv1.OUT2", "jM1.2"],
      "routing": { "topology": "short", "priority": 10 }
    },
    {
      "name": "M2_A",
      "kind": "signal",
      "maxCurrentA": 2.0,
      "traceWidthMm": 1.2,
      "pins": ["mdrv2.OUT1", "jM2.1"],
      "routing": { "topology": "short", "priority": 10 }
    },
    {
      "name": "M2_B",
      "kind": "signal",
      "maxCurrentA": 2.0,
      "traceWidthMm": 1.2,
      "pins": ["mdrv2.OUT2", "jM2.2"],
      "routing": { "topology": "short", "priority": 10 }
    },
    {
      "name": "USB_DP",
      "kind": "signal",
      "voltageV": 3.3,
      "traceWidthMm": 0.25,
      "clearanceMm": 0.2,
      "pins": ["mcu.IO20", "jusb.3"],
      "differentialPair": { "name": "USB_DM_DP", "polarity": "P", "targetImpedanceOhm": 90 }
    },
    {
      "name": "USB_DM",
      "kind": "signal",
      "voltageV": 3.3,
      "traceWidthMm": 0.25,
      "clearanceMm": 0.2,
      "pins": ["mcu.IO19", "jusb.2"],
      "differentialPair": { "name": "USB_DM_DP", "polarity": "N", "targetImpedanceOhm": 90 }
    }
  ],
  "powerDomains": [
    {
      "id": "DOM_12V",
      "net": "VIN_12V",
      "voltageV": 12,
      "budgetA": 8.0,
      "loads": [
        { "ref": "buck5v", "currentA": 1.0 },
        { "ref": "mdrv1", "currentA": 2.0 },
        { "ref": "mdrv2", "currentA": 2.0 }
      ]
    },
    {
      "id": "DOM_5V",
      "net": "+5V",
      "voltageV": 5,
      "sourceDomainId": "DOM_12V",
      "regulatorRef": "buck5v",
      "budgetA": 2.5,
      "inputCurrentA": 1.0,
      "loads": [{ "ref": "ldo3v3", "currentA": 0.4 }]
    },
    {
      "id": "DOM_3V3",
      "net": "+3V3",
      "voltageV": 3.3,
      "sourceDomainId": "DOM_5V",
      "regulatorRef": "ldo3v3",
      "budgetA": 0.5,
      "loads": [
        { "ref": "mcu", "currentA": 0.24 },
        { "ref": "tof1", "currentA": 0.05 },
        { "ref": "mdrv1", "currentA": 0.002 },
        { "ref": "mdrv2", "currentA": 0.002 },
        { "ref": "rSda", "currentA": 0.001 },
        { "ref": "rScl", "currentA": 0.001 }
      ]
    }
  ],
  "constraints": [
    { "kind": "near", "target": "cldoIn", "anchor": "ldo3v3.3", "maxDistanceMm": 8 },
    { "kind": "near", "target": "cldoOut", "anchor": "ldo3v3.2", "maxDistanceMm": 8 },
    { "kind": "near", "target": "c3v3mcu", "anchor": "mcu.A.21", "maxDistanceMm": 12 },
    { "kind": "edge", "target": "jVin", "side": "left", "faceOut": true, "offsetMm": 1.5 },
    { "kind": "edge", "target": "jM1", "side": "bottom", "faceOut": true, "offsetMm": 1.5 },
    { "kind": "edge", "target": "jM2", "side": "bottom", "faceOut": true, "offsetMm": 1.5 },
    { "kind": "thermal", "source": "ldo3v3", "minDistanceMm": 10, "targets": ["tof1"] },
    { "kind": "keepout", "rectMm": [40, 15, 58, 35], "forbid": ["track", "via"] },
    { "kind": "layerCount", "count": 2 }
  ],
  "noConnect": ["jusb.1", "jusb.5"],
  "options": {
    "autoRoute": true,
    "silk": true,
    "allowUnverifiedPinout": false,
    "ercMode": "strict"
  },
  "meta": {
    "exampleNote": "tof1/hbridge/rSda/rScl/jusb 的内联 pinMap 为结构教学示意非 datasheet 针序，verified 强制 false；本地 lcsc/pack/区块数据亦多为 L0-reference 未实测，生产前须走快照锁定与 datasheet 复核。"
  }
}
```

**示例①的编译与 ERC 预期行为**【建议，可用本 JSON 离线验证】：

- `instances` 展开出 `mdrv1`（原 `hbridge` 参数 `logicVoltageV:3.3` 与绑定电源 `+3V3` 一致）、`mdrv2`，`VM` 引脚并入 `VIN_12V`，`GND/VCC` 并入 `GND/+3V3`；顶层 `nets` 与 `netBindings` 合并成完整引脚表后再规范化。`netBindings` 的键为信号名（如 `VM`）时同样走 3.1 节选择器展开成具体脚号（`mdrv1` 脚 1）。
- 电源树核算：`DOM_3V3` 负载合计 `0.24+0.05+0.002+0.002+0.001+0.001 = 0.296A < budgetA 0.5A`，也通过稳压器 `ldo3v3` 的 `ratedCurrentA:0.5` 上限；LDO 输入电压 `5V - 3.3V = 1.7V` 压差满足 AMS1117 常规压差裕量（若压差不足报 `LDO_DROPOUT`）；`DOM_5V` 负载 `0.4A < 2.5A`；`DOM_12V` 负载 `1.0+2.0+2.0 = 5.0A < 8.0A` 且 `DOM_5V.inputCurrentA(1.0A)` 与父域 `loads` 中 `buck5v` 项一致。若把 `DOM_3V3` 某个负载 `currentA` 改成 `0.4`（合计 0.696A>0.5A），立即触发 `CURRENT_BUDGET_EXCEEDED`（error）。
- I2C 上拉检查沿 `I2C_SDA` 找到两端分别在 `I2C_SDA` 与 `+3V3` 上的电阻 `rSda`（`valueOhm:4700`，落在 `[1000,10000]`Ω 窗口内），判通过；删除 `rSda.1` 或改成两个上拉并联后等效电阻超出窗口，触发 `I2C_PULLUP_MISSING` 或 `I2C_PULLUP_VALUE_OUT_OF_RANGE`。
- 去耦检查：`ldo3v3` 的 VIN(3) 网络有 `cldoIn`、VOUT(2/4) 网络有 `cldoOut`，`mcu` 的 `3V3` 网络有 `c3v3mcu`（100nF），拓扑判通过（布局 `near` 约束再管物理距离）；`tof1` 电源网络 `+3V3` 上共享 `c3v3mcu` 是否算“就近独立去耦”由 ERC 配置项 `allowSharedDecoupling` 决定（**【建议】** 默认允许共享大电容但警告缺少专用 100nF，error 只针对整电源网络完全无任何去耦电容——避免误报泛滥）。
- 阻断项：因 `tof1/hbridge 展开件/rSda/rScl/jusb` 为 `inline`（`verified:false`）且 `lm2596` 区块 `verifiedLevel` 为 `L0-reference`，在 `allowUnverifiedPinout:false` 严格模式下，ERC 拓扑通过仍输出 `PINOUT_UNVERIFIED`（error），禁止直接进 `build_carrier_pcb`；调试期用户可显式设 `allowUnverifiedPinout:true` 并要求客户端在对话中告知风险（沿用现有协议）。

### 3.4 完整示例②：现有 slots/blocks plan 的无损转换

原文件 `examples/wiring-block-psu-esp32.json`【已核实】内容含 `projectName/description/options/slots/blocks/nets` 六字段，其中 `nets` 是对象简写。下面对其做无损 Circuit IR v2 转换：**`slots`、`blocks` 数组原样保留**，`projectName/description` 移入 `project`，`options` 原样保留在顶层 `options`（Schema 已显式声明 `autoRoute/silk/isolatedSession/headless`），`nets` 对象映射为 `nets` 数组——键成为 `name`，原字符串数组逐元素原样成为 `pins`，`kind` 按显式规则推断（`GND`→`gnd`，含 `V` 或 `+` 前缀的电源标签→`power`），并在 `meta.legacyInferredNetKinds` 记录“这些 kind 是推断补的，反向转换时丢弃”，确保往返（round-trip）后与原 JSON 深度相等：

```json
{
  "kind": "circuit-ir",
  "irVersion": "2.0",
  "project": {
    "name": "示例_电源区块加ESP32混拼_L0未实测",
    "description": "电路区块（AMS1117-3.3 带指示灯电源，L0参考图未实测）+ 插排卡槽（ESP32-S3 44P 排母，针序已核）混拼示例。外部5V从电源区块VIN进入，由区块OUT_3V3给主控3V3供电；主控5V脚故意不接，避免外部3.3V与开发板自带USB稳压同时供电冲突。区块内部R1与指示灯DLED之间的限流回路自动成为内部网络，无需手接。因电源区块为L0未实测，正式调用前必须向用户说明风险并经同意设 allowUnverifiedPinout:true，板上自动印“参考图未实测”丝印。"
  },
  "slots": [
    { "id": "主控", "pack": "esp32-s3-devkitc-1-44p" }
  ],
  "blocks": [
    { "id": "电源1", "pack": "ams1117-5v-to-3v3-ind" }
  ],
  "nets": [
    { "name": "5V_IN", "kind": "power", "pins": ["电源1.VIN"] },
    { "name": "3V3", "kind": "power", "pins": ["电源1.OUT_3V3", "主控.3V3"] },
    { "name": "GND", "kind": "gnd", "pins": ["电源1.GND", "主控.GND"] }
  ],
  "options": {
    "autoRoute": true,
    "silk": true,
    "isolatedSession": true,
    "headless": true
  },
  "meta": {
    "legacySourceFormat": "wiring-table-v1",
    "legacyInferredNetKinds": {
      "5V_IN": "power",
      "3V3": "power",
      "GND": "gnd"
    }
  }
}
```

**无损字段映射表与往返保证**【建议，转换器按此表实现】：

| 旧连线表（wiring-table-v1） | Circuit IR v2 | 正向转换规则 | 反向还原规则（`circuitIrToLegacyPlan`） |
| --- | --- | --- | --- |
| `projectName`（string） | `project.name` | 直拷 | `project.name` 直拷回 `projectName` |
| `description`（string） | `project.description` | 直拷 | 直拷回 `description` |
| `options`（object） | `options` | 深拷贝全部键（含 `isolatedSession/headless`） | 深拷贝回 `options` |
| `slots[]` | `slots[]` | 原样保留（id/pack/originMm/rotation 等） | 原样返回 `slots` |
| `blocks[]` | `blocks[]` | 原样保留（id/pack） | 原样返回 `blocks` |
| `nets`（对象 map：`名字→字符串数组`） | `nets[]`（数组：`{name,kind,pins}`） | 按 `Object.keys(nets)` 顺序生成数组项；`name`/`pins` 精确对应；`kind` 推断并记入 `meta.legacyInferredNetKinds` | 按数组顺序用 `n.name: n.pins` 重建对象 map；**不输出推断的 `kind/voltageV` 等附加属性** |
| `options.allowUnverifiedPinout` 或顶层同名参数 | `options.allowUnverifiedPinout` | 布尔直拷（旧调用若放在工具参数 `a.allowUnverifiedPinout` 顶层，编译器输入归一化时并入 `options` 并记录 `meta`） | 若原 `options` 无该键则不额外写入（非显式给出时不改变原结构） |

往返断言：`deepStrictEqual(circuitIrToLegacyPlan(circuitIrFromLegacyPlan(original)), original)`。对 `5V_IN` 只有 `"电源1.VIN"` 一个引脚引用这一原输入事实，**转换器绝不静默删除或补脚**，原样保留 `pins` 单元素数组；后续施工编译时仍产生现有单脚网络提醒（提示外部 5V 适配器入口未接板上端子），但不影响拓扑往返等价性。

## 4. 纯确定性编译管线与 ERC

### 4.1 编译阶段与新模块（【建议】，零 LLM 参与）

除快照在线抓取在隔离会话读库外，各步均为纯函数，同输入必得同输出；有本地快照缓存时第 4 步也无需 EDA：

```text
IR v2 JSON
 -> [1] 规范化/Schema 检查 ($ref 展开后校验, 补默认值, 深拷贝不改入参)
 -> [2] 展开 (instances 按 count/{i} 展开; blocks 走 materializeBlockPlan; slots 走 resolveSelector
              统一为 (instance, subKey, pinNumber); netBindings 并入同名 net)
 -> [3] 拓扑与电源树 ERC  (离线可跑; 与快照相关的电气类型项在第 4 步后补跑合并)
 -> [4] 快照绑定与哈希核验 (查缓存 -> 无缓存且离线报 PART_SNAPSHOT_REQUIRED; 在线走 getByLcscIds/get)
 -> [5] 布局与原理图规划  (原子位号分配 -> PCB 约束传播+AABB 推挤; SCH 分区网格+短桩线+NetFlag)
 -> [6] 下降为施工 IR     (components/placements/nets/expectedNets + wires/netFlags, 交 build.mjs 执行)
```

新增零依赖 ESM 模块（仅用 `node:crypto`/`node:fs`）：`lib/circuitIrSchema.mjs`（Schema、`dereferenceSchema` 内联 `$ref`、`assertAllTypes` 与 JS 显式入参断言——不自夸实现全量 JSON Schema 关键字）、`lib/circuitIrCompile.mjs`（`normalizeCircuitIr/expandInstances/lowerToBuildPlan/lowerToAtomicBuildIr`）、`lib/partSnapshot.mjs`（`canonicalJson`/SHA-256/缓存/白名单）、`lib/erc.mjs`、`lib/placementConstraints.mjs`、`lib/schLabelPlan.mjs`。

### 4.2 ERC 规则与分级

`issues` 沿用 `{path,code,message,options,hint}` 并加 `severity:'error'|'warn'`【建议】。与旧 `electricalRules.mjs`“永不阻断”不同：error 写入 `errors` 使 `ok:false`；warn 进 `warnings`。`options.ercMode:'warn'` 可将一般电气 error 降为 warn（硬短路/脚号不存在除外）。

| code | 级别 | 确定性判据 |
| --- | --- | --- |
| `POWER_RAIL_SHORT` / `PIN_IN_MULTIPLE_NETS` | error | 同一物理脚进两网；或不同 `voltageV` 电源/地网络经无源直连并成一分量（经电感/`0Ω` 电阻按参数豁免） |
| `VOLTAGE_DOMAIN_CONFLICT` | error | 同网非零 `voltageV` 或端口电压两两差超 `max(0.05V,2%)`；负载 `params.logicVoltageV` 与其供电脚网络 `voltageV` 不符（不靠网名猜电压） |
| `FLOATING_INPUT` / `PIN_NOT_IN_SNAPSHOT` | error | 输入脚既不在任何 net 也不在 `noConnect`（含差分对只接一脚）；或引用脚号不在快照脚号集，`options` 给全部合法脚号 |
| `DECOUPLING_MISSING` | warn（电源网全空时 error） | LDO/电源域 VIN/VOUT 与负载电源网到 GND 间是否有跨接电容（两端分别在电源与地网）；无专用电容仅 warn 提示共享（`allowSharedDecoupling`） |
| `I2C_PULLUP_MISSING` / `I2C_PULLUP_VALUE_OUT_OF_RANGE` | warn（strict 模式 error） | SDA/SCL 网找跨接到同域电源的两脚电阻并算并联等效 `1/Σ(1/Ri)`；无则报缺失，超出 `[1000,10000]`Ω（可配）报超窗 |
| `CRYSTAL_CAP_INCOMPLETE` | warn | 声明 `params.crystalLoadCapPf` 或外置 `XTAL` 器件时晶振两脚对 GND 负载电容缺失/不等容；模组内置晶振（pack 声明）跳过 |
| `CURRENT_BUDGET_EXCEEDED`（含 `POWER_DOMAIN_NET_MISMATCH`） | error | `powerDomains` 各域 `Σloads[].currentA > min(budgetA, regulator ratedCurrentA)`；子域 `inputCurrentA` 与父域对应负载偏差 >20% warn；负载供电脚不在该域 net 报错 |
| `TRACE_WIDTH_UNDER_RATED` / `DIFF_PAIR_INCOMPLETE` | error / warn | `maxCurrentA` 按内置铜厚温升查表算最小线宽，`traceWidthMm` 小于之则报（仅旧 `B+` 等名回退旧提醒）；差分组缺搭档/极性重复报 `DIFF_PAIR_INCOMPLETE` |

横切项：`NC_PIN_CONNECTED`、`SINGLE_PIN_NET`(warn)、`LDO_DROPOUT`/`LDO_THERMAL_WARN`(warn)、`PINOUT_UNVERIFIED`/`MECHANICS_UNVERIFIED`（未授权 `allowUnverifiedPinout` 时 error）。

### 4.3 接入现有工具的利弊

| 路线 | 做法 | 利 | 弊 |
| --- | --- | --- | --- |
| A. 工具层 + 编译成现有 plan（起步） | 新增纯离线 `compile_circuit_ir` 工具；`preparePlan` 开头识别 `kind==='circuit-ir'` 调 `lowerToBuildPlan`，原子器件暂映射虚拟槽位再复用 `build.mjs` | 改动最小；`build_carrier_pcb` 已走 `preparePlan`；立刻继承 `importChanges`、自动布线、四重 PCB 核对 | 带卡槽副作用：位号偏 J、外框双框丝印、`EMPTY_SLOTS`；`B+/M+` 保留名会误伤需绕开；原子器件塞卡槽概念绕 |
| B. 原子施工 IR 后端（目标） | 直接产出 `irVersion:'1.1'`（`sourceFormat:'circuit-ir-v2'`）原子 `components`（真实 `refPrefix` 位号）+ `targetXMil/Ymil` + `expectedNets`；`build.mjs` 跳 `computeLayout` 与卡槽外框丝印，走 `edaScripts` 通用放置/短桩线/核对流程 | 位号专业（U/C/R），无卡槽污染；布局算法直控坐标；完整保留逐焊盘与四重核对 | 需改 `build.mjs`/`edaScripts.mjs` 外框丝印假设与 `ir.mjs` 兼容测试，多约 2–4 天工作量 |

**【建议】** 采用 A→B：MVP 第 1 周 A，第 2 周 B。出板严格判据不变（`stage==='done' && ok===true && netVerification.ok===true && autoRouting.success===true && verification.ok===true`【已核实见 `tools.mjs`】）。

## 5. 选型与针序锁定（防幻觉）

### 5.1 快照、哈希与接口契约

**【建议】** `componentSnapshot` 只收确定性库字段：`lcsc/deviceUuid/libraryUuid/symbolUuid/footprintUuid/footprintName`（后几项以 `lib_Device.get` 实返为准）、排序后的 `pins:[{pinNumber,name?,electricalType?}]`（`pinNumber` 统一字符串）、来源 API 标识。`capturedAt` 作元数据**不进哈希**。`snapshotHash = 'sha256:' + sha256(canonicalJson(payload))`：`canonicalJson` 递归排对象键、排 `pins` 数组、字符串 NFC 规范化、去空白（纯 JS + `node:crypto`）。哈希不符报 `SNAPSHOT_HASH_MISMATCH`。**威胁模型诚实声明**：无密钥签名时，SHA-256 哈希防“LLM 编脚号、手抄错、缓存漂移”，**不防蓄意伪造者自算哈希**；因此严格模式只信预置已核 `packs/` 或经 `lock_part_snapshot` 从 EDA 实抓落盘的缓存。

新增 MCP 工具（Schema 每个节点带 `type` 并内联 `$ref`；示例中 `lcsc/deviceUuid/pinCount` 与脚序来自本地包【已核实本地包内容】，`libraryUuid/footprintName` 不预填猜测值）：

```json
{
  "tool": "lookup_lcsc_part",
  "inputSchema": {
    "type": "object",
    "required": ["lcsc"],
    "properties": {
      "lcsc": { "type": "string", "pattern": "^C[0-9]+$" },
      "offline": { "type": "boolean" }
    }
  },
  "successExample": {
    "ok": true,
    "exactMatch": true,
    "deviceUuid": "9f9c6cb41c7449fd8acf96aceed2661a",
    "libraryUuid": "<lib_Device.get 实返>",
    "footprintName": "<lib_Device.get 实返>",
    "pinCount": 4,
    "pins": [
      { "pinNumber": "1", "name": "GND" },
      { "pinNumber": "2", "name": "VOUT" },
      { "pinNumber": "3", "name": "VIN" },
      { "pinNumber": "4", "name": "VOUT" }
    ]
  }
}
```

```json
{
  "tool": "lock_part_snapshot",
  "inputSchema": {
    "type": "object",
    "required": ["componentId"],
    "properties": {
      "componentId": { "type": "string" },
      "lcsc": { "type": "string" },
      "deviceUuid": { "type": "string" },
      "libraryUuid": { "type": "string" },
      "expectedPinCount": { "type": "integer" },
      "offline": { "type": "boolean" },
      "persist": { "type": "boolean" }
    }
  },
  "pinErrorExample": {
    "ok": false,
    "issues": [
      {
        "path": "nets[3].pins[1]",
        "code": "PIN_NOT_IN_SNAPSHOT",
        "severity": "error",
        "message": "实例 ldo3v3 引用了快照中不存在的脚号 9。",
        "options": ["1", "2", "3", "4"],
        "hint": "从 options 合法脚号中选择，或核对型号是否选错。"
      }
    ]
  }
}
```

规则【建议】：① 精确查询只走 `getByLcscIds`/`get`；查不到报 `PART_NOT_FOUND` 并在 `options` 给真实搜索候选编号供确认，**绝不自动换成模糊搜索近似型号**（`lib_Device.search` 结果标 `exactMatch:false`，仅作候选）；`DOCUMENT_NOT_READY` 有限重试（3 次×1s）后报错。② 缓存存包外 `~/.lceda-carrier-mcp/snapshots/<lcsc>@<deviceUuid>.json`，读缓存先验哈希；离线缺缓存报 `PART_SNAPSHOT_REQUIRED` 列出待锁定 lcsc，绝不静默启动 EDA。③ 施工后仍跑现有 `getAllPinsByPrimitiveId` 与 `pinCount`/快照脚号集比对，库升级改脚号立即抛差异。④ 新工具注册前 `assertAllTypes` 自检，模拟客户端删除无 `type` 节点后 schema 不塌。

### 5.2 无联网/无库件时的 PDF 离线降级与状态机

**【建议】** 流程（LLM 只在外部客户端）：用户提供厂商 datasheet PDF（本地路径或在线 URL+页码）→ 外部 LLM 从 Pin Configuration/Description 页提取 `pinMap` 与逐脚证据 `sources:[{page,section,quote}]`（要求原文摘录，禁空泛汇总）→ MCP 纯离线 `verify_datasheet_pinmap` 做确定性核验：脚号集合恰为 `1..N`（或声明的阵列坐标）无重无缺、与封装焊盘数相符、原文 `quote` 非空且页码在 PDF 范围内（MCP 可校验页码合法性与文本一致性，不把 PDF 解析依赖塞进零依赖核心，文本可由外部客户端一并传入）。通过后记中间态快照，`pinoutVerified` 记 `"pdf-extracted"`（不等于已实测）。

```text
unverified (inline 强制 false)
 -> pdf-extracted     (datasheet 页码+原文经脚本一致性核对)
 -> library-matched   (与 EDA 库快照逐脚号一致)
 -> pinout-verified   (库匹配 + datasheet/官方封装人工复核)
verifiedLevel 沿用旧体系: L0-reference -> L1-simulated -> L2-board-tested -> L3-pilot-batch
```

门禁【建议】：pack 原有 `pinoutVerified:true` 视同 `pinout-verified`；`lcsc` 完成库快照但无人工 datasheet 复核为 `library-matched`，默认允许构建并醒目提示，`options.requireDatasheetReview:true` 可升为强制拦截；`inline`/`pdf-extracted` 未匹配库快照者默认 `PINOUT_UNVERIFIED` 阻断，仅显式 `allowUnverifiedPinout:true` 放行（与例②现行机制一致）。

## 6. 自动布局与布线算法

### 6.1 原理图：功能分区网格 + NetLabel 优先

**【建议】** `schLabelPlan.mjs` 纯函数输出布局与连线指令：按信号流分组列（输入保护→稳压→主控→驱动→端子），组内按实例 id 字典序排格（每行 ≤4）。SCH 单位 10mil，初始步长 `xStep=180`（45.72mm）、`yStep=120`（30.48mm），再按符号实测宽度放大；离线阶段只产相对 `(col,row)`，尺度常量集中单测（旧 `ir.mjs` 的 `schX=1800` 须先核单位）。连线一律用 `getAllPinsByPrimitiveId` 原始坐标与 `rotation` 拉短桩线传 `net`（复用 `edaScripts.mjs` 已验证路径，禁四舍五入防 `$xNnn` 碎线），电源/地外端叠 `createNetFlag`（GND 角度以探针回读引脚朝上为准），跨页用 `createNetPort`。同网标签在 EDA 内自然成网，避免几何长交叉；最后用 `importChanges` + 逐焊盘 `getState_Net()` 对 `expectedNets` 兜底抓“没连通/错连通”。

### 6.2 PCB 约束布局、布线分工与 `computeLayout` 共存

**【建议】** 纯几何离线算法（`placementConstraints.mjs`）：① 按总面积×2.2–3.0 估算初始板框（有 `originMm`/板宽则遵从）并读 `layerCount`；② **锚点固定**：主控居中偏左（或 `originMm` 固定），`edge` 连接器贴指定板边 `offsetMm` 并按 `faceOut:true` 旋转使开口朝外；③ **去耦/晶振极坐标或环形贴附**：围绕 `near` 锚点焊盘坐标从 `r=3mm` 到 `maxDistanceMm` 扫角度（0°/45°…），优先选靠近电源与 GND 脚连线外侧、回路最短的无碰撞候选；未写 `near` 的 VCC 脚自动给最近 100nF 电容绑默认 `near`（借鉴 atopile【已核实】）。外置晶振对称贴 XTAL1/2；④ **散热与净空**：`thermal` 保持 `minDistanceMm`，`keepout` 矩形内禁放器件并限制走线/过孔；⑤ **重叠推挤**：对非固定件做 AABB（加 1.5mm 间隙）碰撞检测，按字典序沿最小穿透轴（MTV）推出，结合 HPWL 连线长度代价在约束环内重采样；上限 200 轮，未收敛报 `LAYOUT_CONSTRAINT_UNSATISFIED`(warn) 而不死循环。离线包围盒来自 pack `sizeMm` 或保守估计，EDA 内摆位后按真实焊盘盒复核微调。

共存策略【建议】：`options.layoutMode`（Schema 已含）三档——`legacy-flow`（纯旧 `slots` 默认，原样调 `computeLayout`，保回归）、`hybrid`（过渡默认：`slots/blocks` 由 `computeLayout` 作**刚体组**摆好后不动，原子器件以组内中心为锚点做局部约束推挤，不破坏排针机械尺寸与双框丝印）、`constraint`（原子 IR 目标路径全走上述算法，显式 `originMm` 仍视为固定锚点）。

布线分工【建议】：MCP 不自造完整自动布线器。MCP 输出线宽/间距 NetClass（由 `maxCurrentA/traceWidthMm` 定）、功率回路优先级（`VIN_12V`、电机输出、开关电源 SW 回路优先短直星型）与布线顺序建议；普通信号交现有 `autoRouting()` 与 `octoRouter`/`autoBridgeVias` 选项；**`differentialPair` 与 90Ω 阻抗**：本仓库现有 `autoRouting()` 不保证差分等长与受控阻抗，报告如实说明 MVP 只把约束写进 IR 供规则核对与人工/EDA 差分工具接力，不夸大“已自动完成阻抗差分布线”。最终仍靠 `verifyPcb` 四重核对与逐焊盘网络核对验收。

## 7. 1–2 周 MVP 与离线单元测试

### 7.1 排期与不做清单（【建议】）

- **第 1 周（离线优先，不连现有 EDA）**：D1–2 `circuitIrSchema.mjs` + `partSnapshot.mjs`（用本地 pack/block-pack 数据做快照 fixture，标明非实时库返回）；D3–4 `circuitIrCompile.mjs` + `erc.mjs` 八类规则，跑通示例①（预期拓扑 ERC 过、被 `PINOUT_UNVERIFIED` 拦截）与示例②往返相等；D5 注册纯离线 `compile_circuit_ir` 工具并在 `preparePlan` 前识别 IR 分流（路线 A），`node:test` 全绿。
- **第 2 周（布局与原子后端；EDA 验证仅经用户许可在新建临时工程）**：D6–8 `placementConstraints.mjs` + `schLabelPlan.mjs` 与三档 `layoutMode`；D9–10 `build.mjs` 原子 IR 分支（路线 B 最小版，去卡槽外框丝印、真实 `refPrefix`），用 Mock `eda` 测脚本生成断言，获批后再实测 `importChanges` 与四重核对。
- **MVP 不做**：自写完整自动布线器、自动 90Ω 差分等长计算、PDF OCR（交外部客户端）、按在线库存自动换型号、修改现有 13 个 packs 或区块定义。

### 7.2 纯 `node:test` 离线测试清单（19 条）

测试只 import 纯模块，并用源码扫描断言 `circuitIr*`/`erc.mjs` 等不含 `panelBridge`/`lceda-pro`/`child_process.spawn`：

1. **Schema 防清洗**：所有 `properties/items/additionalProperties/anyOf` 节点含 `type` 且无残留 `$ref`；模拟 Codex 清洗器删掉无 `type` 属性后，合法 IR 仍过、非法 IR 仍拒。
2. **三源互斥与内联强制**：缺 `kind`、同时 `pack+lcsc`、`lcsc` 非 `^C\d+$` 被拒；inline 塞 `verified:true` 被编译器改回 `false`。
3. **纯函数不改入参**：`deepFreeze` 输入跑规范化不抛错、原对象不变。
4. **快照哈希与篡改**：同内容不同键序/`pins` 序哈希相同；改一脚号哈希变并触发 `SNAPSHOT_HASH_MISMATCH`。
5. **脚号白名单**：`ldo3v3.9` 返回 `PIN_NOT_IN_SNAPSHOT` 且 `options` 精确为 `['1','2','3','4']`；`.4` 通过。
6. **信号歧义**：单器件两同信号名写 `inst.SIG` 报 `AMBIGUOUS_SIGNAL_PIN`；精确脚号通过；`mcu.3V3` 电源别名展开 A.21/A.22 正常。
7. **电源短路**：电源与 GND 同脚跨两网或经无源直连触发 `POWER_RAIL_SHORT`/`PIN_IN_MULTIPLE_NETS` 且 `ok:false`。
8. **电压域判据非网名**：改 `mdrv1.logicVoltageV` 为 5 报 `VOLTAGE_DOMAIN_CONFLICT`；网名仍叫 `+3V3` 但 `voltageV:5` 也报错（证明不靠正则猜名）。
9. **电流预算**：`DOM_3V3` 负载加 0.4A 触发 `CURRENT_BUDGET_EXCEEDED`；`DOM_5V.inputCurrentA` 改 3.0A 超 `budgetA` 或与父域负载偏差大触发对应告警/错误。
10. **去耦分级**：LDO VIN 无跨接电容告警、整 `+3V3` 网无任何电容报 error 级 `DECOUPLING_MISSING`。
11. **I2C 上拉与并联公式**：拔 `rSda.1` 报缺失；上拉改 200Ω（并联 100Ω）报超窗；1k 并 4.7k（约 824Ω）在 `[800,10000]` 窗口内通过。
12. **晶振电容**：外置晶振只接一颗负载电容报 `CRYSTAL_CAP_INCOMPLETE`；内置晶振模组插座不外接晶振不报。
13. **线宽与差分**：`VIN_12V` `maxCurrentA:6, traceWidthMm:0.2` 报线宽不足；删 `USB_DM` 或极性写成两个 `P` 报 `DIFF_PAIR_INCOMPLETE`。
14. **NC 与悬空输入**：脚同时在 `noConnect` 与 net 报 `NC_PIN_CONNECTED`；无网络非 NC 输入脚报 `FLOATING_INPUT`。
15. **门禁不可绕**：inline 伪造 `pinoutVerified:true` 仍被 `PINOUT_UNVERIFIED` 拦；`allowUnverifiedPinout:true` 后仅该项降级。
16. **示例②往返无损**：读真实 `examples/wiring-block-psu-esp32.json` 往返后 `deepStrictEqual`；`5V_IN` 单脚不补不改，`isolatedSession/headless` 保留。
17. **多通道隔离**：`count:3` 展开 `mdrv1..3`；含 `{i}` 的 `netBindings` 网络分属 `*_1/*_2/*_3` 不互并；`count:0` 被 `minimum:1` 拒。
18. **布局确定性与终止**：两次运行输出逐字节相等；去耦到锚点距离 ≤ `maxDistanceMm`；非固定件 AABB 互不重叠；矛盾 `near` 在 200 轮内返回 `LAYOUT_CONSTRAINT_UNSATISFIED`。
19. **离线零 spawn**：无缓存且 `offline:true` 返回 `PART_SNAPSHOT_REQUIRED`，不发起网络或子进程。

## 8. 参考资料 URL 汇总

| 来源 | URL | 用途 |
| --- | --- | --- |
| atopile | `https://atopile.io/learn/compiler-and-checks`、`https://atopile.io/learn/layout`、`https://atopile.io/learn/ato-language`、`https://atopile.io/can-ai-design-a-pcb` | 编译/检查/picks 锁型/去耦布局/AI 原生 KiCad 3% 证据 |
| SchGen | `https://arxiv.org/html/2605.30345v2` | 导线相交连通判断难 |
| tscircuit | `https://docs.tscircuit.com/guides/tscircuit-essentials/configuring-chips`、`https://docs.tscircuit.com/guides/tscircuit-essentials/pin-attributes`、`https://docs.tscircuit.com/guides/tscircuit-essentials/automatic-pcb-layout` | 选件/脚属性不校验电压/布局 beta |
| SKiDL | `https://skidl.readthedocs.io/en/latest/usage.html` | 并网络语义与 ERC 范围 |
| KiCad 9 | `https://docs.kicad.org/9.0/en/eeschema/eeschema.html`、`https://docs.kicad.org/9.0/en/pcbnew/pcbnew.html` | ERC 规则/前向标注/keepout 与线宽规则 |
| IPC-D-356 电测网表 | `https://cssn.net.cn/cssn/productDetail/a2ccf13255b4d0667eb9d1625ce0928c`、`https://jlcpcb.com/blog/clean-pcb-netlist-foundation` | 区分裸板电测格式与原理图网表 |
| 社区踩坑（非官方） | `https://m.blog.csdn.net/weixin_46881784/article/details/165618469` | 坐标方向/标签连通与网表核对经验 |
| 本地证据（只读） | `D:\扩展板\tools\eda\apidocs\`（6 个相关 BETA API HTML）、本仓库 `lib/*.mjs` 与 `packs/`、`block-packs/`、`examples/wiring-block-psu-esp32.json` | API 签名/连通规则与器件编号来源 |
