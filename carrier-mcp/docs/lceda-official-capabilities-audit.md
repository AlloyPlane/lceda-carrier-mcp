# 嘉立创 EDA 专业版官方能力审计报告（面向通用电路板）

审计日期：2026-12-31。目标客户端：嘉立创 EDA 专业版 V4.1.148（`D:\LCEDA-Pro-4.1.148\lceda-pro.exe`），本机 pro-api 目录 `0.3.117.5bee4478`。

纪律声明：全程只读本地文件与检索官方在线文档/GitHub，**未运行 `lceda-pro.exe`，未结束、连接或修改任何正在运行的 EDA 进程与用户会话**，未做 git 写操作；除本文件外未修改任何项目文件。`lib/` 存在并发修改，项目文件行号以本次读取时刻为准。

**来源记号约定**（下文所有 API 签名均按此定位核对）：

- `d.ts:L行号` = 本机官方完整类型定义 `D:\LCEDA-Pro-4.1.148\resources\app\assets\pro-api\0.3.117.5bee4478\api-types.d.ts` 的对应行（含 JSDoc/备注）。
- `cli-node.js` = `D:\LCEDA-Pro-4.1.148\resources\app\cli-node.js`（含 `Sv()` 内嵌命令 Schema、桥接协议与限制常量）。
- `CLI 文档` = `https://prodocs.lceda.cn/cn/api/guide/cli.html`（本地副本 `D:\LCEDA-Pro-4.1.148\docs\easyeda-cli.md`）。
- `cli-skill` = `https://github.com/easyeda/easyeda-cli-skill/blob/main/SKILL.md`；`enh-skill` = `https://github.com/easyeda/easyeda-enhanced-schematic-skill`（引用其 `SKILL.md`、`references/wiring.md`、`scripts/pin_cli.py`、`scripts/pin_native.py`、`scripts/snapshot.js`）；`api-skill` = `https://github.com/easyeda/easyeda-api-skill/blob/main/SKILL.md`。
- 项目文件：`lib/` 指 `D:\扩展板\carrier-mcp\lib\`；项目正式 Skill 源为 `D:\扩展板\skills\lceda-carrier\SKILL.md`（`work/qoder-plugin-stage/...` 为打包副本）。

---

## 1. 官方 CLI 全景 vs `lib/bridge.mjs`

### 1.1 V4.1.148 CLI 子命令与参数全集（来源：`cli-node.js` `Sv()` Schema + `CLI 文档`）

| 子命令 | 参数（布尔值传 true/false） | 要点 |
| --- | --- | --- |
| `activate` | `--new-window` | 聚焦服务端窗口或新开窗口 |
| `open` | `--path`、`--headless`（默认 true）/`--no-headless`、`--mode online\|half_offline\|offline` | `--path` 支持 `.eprj/.eprj2/.eprj3/.elib`；每次调用新建窗口并返回 `sessionId`，官方要求后续复用该 ID |
| `stop` / `doctor` | 无 | 停常驻服务 / 只读查 `connected`、`bridgeVersion`、`versionMatch` |
| `session list` | 无 | 列出 `sessionId`、`origin: cli/user`、`path`、`headless`、`mode`、`status` |
| `session close` | `--session`、`--destroy`（默认 false） | 可见 CLI 窗口须 `--destroy true` 才销毁窗口，否则泄漏窗口和渲染器 |
| `session abort` | `--session` | 强杀会话丢未保存改动，最后手段 |
| `mode switch` / `mode query` | switch：`--session --target`；query：`--session`（可选） | switch 仅限 CLI 打开的会话（原地 reload，用户窗口报 `MODE_SWITCH_LOCKED`）；query 查模式 |
| `auth status` | 无 | 查登录态（`loggedIn:null` 表示未知，非登出） |
| `invoke` | `--session`（必填）、`--code` / `--code-file`（`-` 读 stdin）、`--args`、`--fn`（默认 run）、`--ext-uuid`（默认 eda）、`--timeout` | 在编辑器命令空间跑异步函数体，`return` 返回值、`__CLI__.args` 取参；`ok:true` 只代表代码执行完 |
| `functions` | `--session` | 列出会话扩展命令空间函数索引 |
| `extension install/uninstall/set-status` | install：`--uuid --version` 或 `--path`；uninstall：`--uuid`；set-status：`--uuid --status-name isEnable\|isAutoUpdate --status true\|false`（均需 `--session`） | 装/卸扩展、启停扩展或自动更新 |
| `doc api` / `doc external` / `doc format` | api/format：`--search` 或 `--class-name [--method-name]`；external：`--session --class-name [--method-name]` | 渐进式查 API/外部扩展接口/文件格式，禁止全量 dump |
| `format validate` | `--file`、`--lenient`、`--no-schema`、`--max-problems` | **纯离线**静态校验完整 eprj3 记录流（DOCHEAD、必填字段、跨引用），不开画布 |
| 顶层开关 | `--help`、`--search <词>`、`--mcp stdio`、`--mcp http --port 3030 --host 127.0.0.1 --token <t> --cors ...` | MCP 服务器模式（HTTP 用 Bearer token） |

**明确不存在**：V4.1.148 CLI 没有独立的 `run`、`bom`、`gerber`、`export`、`netlist`、自动布线/铺铜或离线电气 DRC 子命令——这些全部经 `invoke` 调 `eda.*` API 完成；`format validate` 不查电气连接。

**`invoke` 预算与桥接帧限制**（`cli-node.js` 常量与生成代码核实）：
- `--timeout` 默认 60000ms、上限 86400000ms（24h）。超时返回 `REQUEST_TIMEOUT` **但代码继续跑**，迟到结果丢弃，须看 `error.cause.executionState` 并回读状态，不可盲目重试写操作。
- 代码体 UTF-8 上限 1 MiB；返回值 JSON 字符串默认上限 8 MiB（超了报 `RESULT_TOO_LARGE`）；桥接请求帧上限 4 MiB（`--args` 算在内）、响应帧 16 MiB。
- 统一信封 `{ok:true,value,logs,durationMs}` / `{ok:false,error:{code,message,cause}}`。

### 1.2 `bridge.mjs` 已用/未用与短板结论

- **已用**（`lib/bridge.mjs`）：`session list`（L128）、`open --headless`（L133）、`session close --destroy`（L141）、`invoke --code-file <临时js> --args <json> --timeout ... --ext-uuid eda`（L159-174）。`--ext-uuid` 对应 commander `extUuid`，写法有效。
- **未用**：`open --path --mode`、`doctor`、`--code-file -`（stdin）、`mode query/switch`、`functions`、`doc`、`format validate`、`--mcp stdio/http`。
- **短板能否由官方补上**：
  1. **通信通道本质**：`bridge.mjs` 已经在用官方 CLI；CLI 底层经本地命名管道桥接服务连渲染进程 `_EXTAPI_CLI_COMMAND_SPACE_`（`cli-node.js`），不是项目自研注入短板。同 session 内脚本在同一渲染进程跑，并发写会互踩（或报 `SESSION_QUEUE_FULL`、`SESSION_RELOADING`）；**不同 session（各自窗口）才真正并行**。`panelBridge.mjs` 适合给扩展面板派活，后台批量出板直接用 CLI 更短。官方 `eext-run-api-gateway` 面向扩展内 JS 调试，其 README 推荐外部客户端直接用原生 CLI/MCP，**不建议再叠 Run API Gateway**。
  2. **超时/大负载**：大 Gerber/STEP/高清图不要 base64 塞 `return`（超 8 MiB 或膨胀 33%），在 EDA 内用 `sys_FileSystem.saveFileToFileSystem(uri, file)`（写指定路径文件，`d.ts:L50083`）落盘并只回路径；`--args` 只传小参数，代码用 `--code-file -` 走 stdin（官方 `enh-skill/scripts/pin_cli.py` 即这么做）。
  3. **截图黑屏**：`getCurrentRenderedAreaImage`（截当前画布图像，`d.ts:L1002`）依赖 WebGL 渲染帧，headless 易黑屏（项目 `edaScripts.mjs` L293-299 正在用）。替代：原理图用 `sch_ManufactureData.getPngFile`（导出 PNG，`d.ts:L33113`）/`getSvgFile`（`L33128`）/`sch_Document.renderRegion`（按区域渲染 png/svg，`L32292`）；官方 `enh-skill/scripts/snapshot.js:132` 就用 `getPngFile("review",{width:2800})`。PCB 3D 图可用 `pcb_RayTracerEngine.init()`（`d.ts:L31238`）+ `pcb_RayTracerEngine.exportImage(width,height,timeoutMs?)`（导出光追图，默认超时 300s，`L31316`）。
  4. **误操作用户窗口与丢日志**：`bridge.mjs` L156 未指定 sessionId 时回退 `alive[0]`，违反 `cli-skill`「严禁关闭/中止 `origin:user` 会话、不得拿第一个会话」红线；`parseCliOutput`（L80-97）只返回 `value` 丢掉 `logs/durationMs`，排障失明。

---

## 2. 原理图自动化 API

### 2.1 搜库与放置

- 按 C 号精确批量查：`lib_Device.getByLcscIds(lcscIds, libraryUuid?, allowMultiMatch?)`（`d.ts:L5761`）。默认同库同 C 号多匹配只回第一个；**全离线必须显式传 `libraryUuid`**；冷启动即可用。关键字模糊查：`lib_Device.search(key, libraryUuid?, classification?, symbolType?, itemsOfPage?, page?)`（`d.ts:L5558`）——官方警告会返回社区伪 C 号（如 `C99xxxxxxx`）或近似型号，冷启动 2 秒内可能抛 `DOCUMENT_NOT_READY`。属性精确查：`lib_Device.searchByProperties({supplierId:'C...'}, libraryUuid?, ...)`（`d.ts:L5699`），自带本地精确比对兜底。库 UUID：`lib_LibrariesList.getSystemLibraryUuid()`（`d.ts:L7373`）/`getPersonalLibraryUuid()`（`L7381`）。项目 `edaScripts.mjs` L55 的 `getByLcscIds` 主路径正确。
- 画布放置：`sch_PrimitiveComponent.create(component, x, y, subPartName?, rotation?, mirror?, addIntoBom?, addIntoPcb?)`（`d.ts:L40332`）。约束（官方 JSDoc）：坐标单位 **10 mil**（0.01in），`x/y` 是**锚点非中心**；引脚连接点有半格值（如 `698.5`）**不可四舍五入**；`rotation/mirror` 必须传真实值；先用 `lib_Symbol.getGeometry`（用 `doc api --class-name LIB_Symbol` 查签名）算锚点，放后用 `sch_SourcePin.getGeometry(options)`（`d.ts:L45423`）复核引脚绝对位置。
- 改属性：`sch_PrimitiveComponent.modify(id, property)`（`d.ts:L40560`，`otherProperty` 仅覆盖传入键；端口改名须用端口对象 `setState_Name`，不能用它）。Source 快路径（CLI 推荐，无需开图页，返回 `{ok,value}` 须查内层 `ok`）：`sch_SourcePrimitiveComponent.add(options)`（`d.ts:L46091`）、`replace`（原位换型号，`L46244`）。**Source `properties` 是整表覆盖语义**，且禁传 `Symbol`/`Device`/`Footprint`/`Unique ID` 内部键；改单属性须先 `get` 保留其它业务键（`d.ts:L46200/L46220` 备注）。

### 2.2 导线、NetLabel、NetPort、电源地、Bus 与连通模型

| 对象 | 真实签名与来源 | 必须知道的语义 |
| --- | --- | --- |
| 导线 | `sch_PrimitiveWire.create(line, net?, color?, lineWidth?, lineType?)`（`d.ts:L44400`）；`sch_SourcePrimitiveWire.add(options)`（`d.ts:L46670`，options 接口 L46532） | 连通只看是否同一 **WIRE 组**（容差 0.25 源码单位=2.5mil）。正交十字中段交叉**不连通**；画布 `create` 会在落点自动打断既有线，`Source...add` **不吸附、不自动打断、每次新建组**，且同次调用内共线相邻段会被合并（`d.ts:L44274-L44331` 类注释），T 型拆段须分次调用。坐标须精确落在引脚原始坐标上，线段水平/垂直 |
| 第 2 参 `net` | 同上（`d.ts:L44329` 备注） | `net` 只是**追加候选名而非重命名**：并入已有组时返回宿主名；两侧传不同网名并入同组会报 `ONENETNAME`；不同网络导线**共线重叠会被静默短接且仍返回 `ok:true`**（L44327） |
| NetLabel 网络标签 | `sch_PrimitiveAttribute.createNetLabel(x, y, net)`（`@beta`，`d.ts:L35865`）；`sch_SourcePrimitiveAttribute.addNetLabel({...身份, net, x, y, rotation?, mirror?})`（`d.ts:L45601`，接口 L45525） | **在 `PrimitiveAttribute` 类不在 Text 类**；`sch_PrimitiveAttribute.create()` 是无效空方法（`L35706`） |
| Power/Ground | `sch_PrimitiveComponent.createNetFlag('Power'\|'Ground'\|'AnalogGround'\|'ProtectGround', net, x, y, rotation?, mirror?)`（`d.ts:L40371`）；Source `addNetFlag({...身份, type: ESCH_SourcePrimitiveComponentNetFlagType, net, x, y, ...})`（`L46176`、接口 `L45876`） | `rotation=0` 电源朝上（引脚在下）、地朝下（引脚在上），反挂显式 `180`；Source `type` 用大写枚举，与画布字符串大小写不同 |
| NetPort 端口 | `sch_PrimitiveComponent.createNetPort('IN'\|'OUT'\|'BI', net, x, y, rotation?, mirror?)`（`d.ts:L40408`） | 跨页/模块边界带方向连接；改名用 `setState_Name` |
| NC 脚 | `sch_SourcePin.setNoConnect(options)`（`d.ts:L45447`） | 查手册确认空脚后打 NC，勿批量把所有未用脚设 NC |
| Bus 总线 | `sch_PrimitiveBus.create(busName, line, ...)`（`d.ts:L36372`） | `busName` 为总线名，连线正交规则同导线 |
| CBB 电路块 | `sch_PrimitiveComponent.createCbbSymbol`（`d.ts:L40478`）、`sch_SourcePrimitiveComponent.addCbbCircuitFromFile`（从 `.epro` 放电路图块，v4.1.128+，`L46156`） | 可直接承载项目「电路区块包」复用 |

**NetLabel 为何对 AI 复杂原理图更稳（及边界）**：项目 `edaScripts.mjs` L92 每脚 `create([[p.x,p.y,p.x+dx,p.y]], w.net)` 拉短线，指望 `net` 参数命名连通，既有「不同组单靠同名参数不保证连通」的风险，又有固定 `+dx` 未按引脚出线朝向导致朝器件内部穿线、共线重叠静默短接、T 型中段单端点不渲染 junction 而报 `SHOWFLOATING/SHOWDANDLING`（`d.ts:L44291`）的风险。改用短引线末端贴 **NetLabel** 后，网络由标签名逻辑合并，AI 无需为远端连接做几何避障。但按官方 `enh-skill/references/wiring.md`：**去耦/上拉/分压等本地阻容必须用正交实体导线就近接回芯片引脚**（只写同名标签会被判 `rc_no_physical_path`），跨模块信号才用 NetLabel（优先放水平段中间或拐角）、跨页用 NetPort，电源/地用 NetFlag 放独占线端（末段引线建议约 20 个原理图单位）。

原理图侧另有 `sch_Document.autoLayout(props?)`（`d.ts:L32262`）与 `sch_Document.autoRouting(props?)`（`d.ts:L32235`，options 接口 L31778/L31796）：默认处理全部器件/未布线网络，但新建件 `save()` 前 `getState_UniqueId()` 可能为空串需先 `save()` 或传 `props.netlist`，且 **netflag/netport 需零长度锚点导线才生效**。实际效果未核实，需实机探针确认。

### 2.3 网表、导入生成与 Design→Update PCB 增量同步

- **取/导/写网表**：`sch_Netlist.getNetlist(type?)`（`d.ts:L33320`，默认 `'JLCEDA'` 返回 JSON、连接在各元件 `pinInfoMap`，按网络分组文本传 `'Protel2'`，须传枚举值字符串）；`sch_ManufactureData.getNetlistFile(fileName?, netlistType?)`（`d.ts:L32957`）与 `getBomFile`（`L32940`）返回 `File`，但**依赖画布重建**，Source 写后必须先 `sch_Document.waitForAllDocsConsistent({timeoutMs})`（等一致性屏障，`d.ts:L32374`）。`sch_Netlist.updateNetlist(type, netlist, netType?)`（导入网表，`d.ts:L33347`）的 `netType` 三态为「生成导线连通 / 仅飞线 / `NONE`」，返回 `false` 表示只读/占用/缺页/元件绑不上库等；它是往已有器件写连接，**不会自动排出整页布局**。原理图 DRC：`sch_Drc.check(strict, userInterface, includeVerboseError)`（`d.ts:L32445`）——`strict:true` 时 warning 也使布尔为 false；verbose 返回数组须按 `type` 自行过滤 `warn`。
- **增量同步保留已布线链路**（官方顺序）：
  1. 原理图写入全部 await → 激活目标原理图页 → `sch_Document.save()`（`d.ts:L32105`；headless 下可能假 `true`，须核磁盘）→ `sch_SourceDocument.waitForPersistReady({projectId})`（落盘屏障，`d.ts:L45039`；云工程 `notApplicable:true` 算成功，`PERSIST_TIMEOUT` 可加大超时重试，`PERSIST_FAILED` 是真错）→ `waitForAllDocsConsistent()`（返回 `{ok,timeout}`；`ok:false,timeout:false` 表示未激活原理图导致接口不可用而非超时）。
  2. 切到 PCB：`dmt_EditorControl.openDocument`（`d.ts:L625`）→ `activateDocument`（`L900`）→ `waitForDocumentReady`（`L1216`；lazy 标签不激活不加载）→ `pcb_Document.importChanges(uuid?)`（原理图导入变更到 PCB，`d.ts:L9905`）。本机 d.ts **只有 1 个参数 `uuid`**，默认即「跳过确认弹窗、全量差异导入并等完成」（项目 `edaScripts.mjs` L116 传 `(uuid, true)` 的第 2 参多余，建议改 `importChanges()`）。返回后按 `d.ts:L9892-9901` 官方模板回读 `pcb_PrimitiveComponent` 与 `pcb_Net.getNetlist()` 核对位号和网络，再 `pcb_Document.save()`（`d.ts:L10002`）并用 `sys_FileSystem.readFileFromFileSystem`（`d.ts:L50064`）核 `.epcb2` 的 mtime/size。
  3. **保留布线的关键是 `Unique ID`**：删除器件再 `add` 会分配新 `gge<N>`，`importChanges` 当新器件处理，旧布局布线关联断开（`d.ts:L46266` 官方警告）。改型号/参数必须用 `sch_SourcePrimitiveComponent.replace`（`L46244`）或 `update`（`L46200`）。反向 PCB→原理图同步用 `sch_Document.importChanges(force?)`（`force:true` 跳过弹窗，`d.ts:L32093`）。
- **工程与板建模/外部导入**：`dmt_Project.createProject(projectFriendlyName, projectName?, teamUuid?, folderUuid?, description?, collaborationMode?, fileFormat?)`（`d.ts:L2258`）：**不初始化任何文档**，`fileFormat` 传 `"eprj3"` 枚举值而非 `"EPRJ3"`。显式建页/建板：`dmt_Schematic.createSchematic()`、`dmt_Pcb.createPcb()`（官方示例见 `d.ts:L32046/L9916`）与 `dmt_Board.createBoard(schematicUuid?, pcbUuid?)`（绑定原理图+PCB，`d.ts:L201`），配 `dmt_Project.waitForReady(projectUuid?, timeoutMs?)`（`d.ts:L2439`）。归档导入导出：`sys_FileManager.getProjectFile`（需下载工程权限，`d.ts:L49443`）与 `importProjectByProjectFile(file, fileType, ...)`（`d.ts:L49750/L49775`），后者直接支持导入 `KiCad`、`Altium Designer`、`PADS`、`EAGLE`、`OrCAD` 等外部工程——通用电路板可直接承接 KiCad/AD。

---

## 3. PCB 自动化 API

### 3.1 布局、板框、铺铜、内电层、过孔

- **自动布局与锁定**：`pcb_Document.autoLayout()`（阻塞，`d.ts:L10417`）/`startAutoLayout()`（作业句柄，`L10530`）+ `getAutoJobStatus`/`cancelAutoJob`；布局文件导入导出 `importAutoLayoutJsonFile`（`L9968`）/`pcb_ManufactureData.getAutoLayoutJsonFile`（`L13620`）。移动锁定用 `pcb_PrimitiveComponent.modify(id, {...})`（接口 `d.ts:L24725`）：`x/y` 单位 mil、顶层 `rotation` 逆时针正，**锁定字段名是 `primitiveLock` 不是 `locked`**（`L24735`）。板框项目用 `pcb_PrimitivePolyline.create("", 11, poly, 10, false)`（layer 11，`edaScripts.mjs` L182）已在用，配 `zoomToBoardOutline()`（`d.ts:L10350`）。
- **铺铜**：`pcb_PrimitivePour.create(net, layer, complexPolygon, pourFillMethod?, preserveSilos?, pourName?, pourPriority?, lineWidth?, primitiveLock?)`（建覆铜边框，`d.ts:L29035`），填充方式枚举 `EPCB_PrimitivePourFillMethod`：`GRID45="45grid"`、`GRID="90grid"`、`SOLID="solid"`（`L20354`）。**填充 `pcb_PrimitivePoured` 不支持 create/modify（空方法，`L29305/L29343`）**——必须建完或改线后调 `pcb_PrimitivePour.rebuildAllCopperRegions()`（重建全部含内电层，`L29232`）或 `rebuildCopperRegionsByLayer(layer)`（`L29270`）；未激活文档时抛错，多铺铜时耗时较长。项目 `SKILL.md` L58 虽要求「重新铺铜并清孤岛」，但 `edaScripts.mjs` 主流程根本没建铺铜也没调重建；补 GND 铺铜对电源完整性收益很大，铺后须跑 DRC 查孤岛铜皮。
- **内电层与走线/过孔**：`pcb_Layer.setTheNumberOfCopperLayers(2|4|...)`（`d.ts:L12371`）、`modifyLayer(layer, {type, name,...})`（`L12540`，内电层 `type` 为 `'PLANE'`，即 `EPCB_LayerType.INTERNAL_ELECTRICAL`，见 `L12065/L12147`）、叠层 `getStackup`/`overwriteCurrentPhysicalStackingConfiguration`（`L12679/L12669`）。走线 `pcb_PrimitiveLine.create(net, layer, startX, startY, endX, endY, lineWidth?, primitiveLock?)`（`d.ts:L27326`）、过孔 `pcb_PrimitiveVia.create(net, x, y, holeDiameter, diameter, viaType?, ...)`（`d.ts:L30840`）。保留 `SKILL.md` L63 实测补救：线端点恰在过孔心判点接触 `No Connection`，须补铜盘内共线搭接子段。

### 3.2 规则 API（全在 `pcb_Drc`，无独立 `PCB_Rule` 类）

- 全局配置：`getCurrentRuleConfiguration()`（`d.ts:L10850`）与 `overwriteCurrentRuleConfiguration(cfg)`（`L10990`），读 `Physics.Track`（线宽）、`Physics['Via Size']`（过孔）、`Physics['Differential Pair']`、`Spacing['Safe Spacing']` 等。命名配置 `saveRuleConfiguration(cfg,name,allowOverwrite?)`（`L10898`）。
- 网络类/专属规则：`getNetRules()`（`d.ts:L11015`）/`overwriteNetRules(netRules)`（`L11038`）。**大坑**：`overwriteNetRules` 不校验规则名是否存在；类条目与 `sub` 成员各存一套字段须同时改并回读；`getNetRules` 里的 `Track`/`Via Size` 常是**规则名字符串或 `'default'`** 而非数值，须拿名字去 `getCurrentRuleConfiguration()` 二次查表（官方完整取值路径表见 `d.ts:L9564-L9588` 的 `engineConfig` 说明，单位 mil）。
- 网络类/差分/等长：`createNetClass(name, nets, color)`（`d.ts:L11119`）/`getAllNetClasses`（`L11231`）；`createDifferentialPair(name, positiveNet, negativeNet)`（`L11259`）/`getAllDifferentialPairs`（`L11412`，返回值结构 v3.4 有变更须防御）；`createEqualLengthNetGroup(name, nets, color)`（`L11429`）；焊盘对组 `createPadPairGroup`（`L11554`）与 `getPadPairGroupMinWireLength`（`L11632`，mil）。

### 3.3 `autoRouting` 底层、900s 与 DSN/SES

- **底层**（`d.ts` 直接证据）：默认优化 `FASTER=0` / `COMPLETION=1`（枚举 `d.ts:L9175`）走**内核自带布线器**，固定 45°（`cornerStyle` 已废弃，`L9540`），`existingPrimitiveMode` 默认保留已有线孔（`L9548`）。**`ULTRA_FAST=2` 不是内核功能**：官方 `@privateRemarks` 明确它由**外部扩展**通过 `pcb_Document.executeUltraFastAutoRoutingJob` 提供（`d.ts:L9192`），只能用于 `startAutoRouting` 且规则配置走 `engineConfig`（`IPCB_AutoRouteEngineConfig` `L9290`）；本机未激活该扩展时后台报 `UNSUPPORTED`（`L10504`），传给阻塞 `autoRouting` 直接报错（`L9185`）。
- **慢 / `success:false` / 900s 白跑**：阻塞 `autoRouting` 有 **900 秒硬上限，`--timeout` 覆盖不了**；超时、失败或 `cancelAutoJob` 都**丢弃已算几何**，作业只在 `completed` 时提交（`d.ts:L10403`）。`IPCB_AutoRoutingResult.success` 只表示流程走完，**不代表全布通**，须看 `successNetsCount` 和 `failedNets`（`d.ts:L9616-L9629`）。其它诱因：器件在板框外（项目 `outOfBoard`）、`layers` 传停用层被忽略、间距过严或已有重叠短路。建议用作业模型 `startAutoRouting`（`L10504`）+ `getAutoJobStatus`（`L10545`）+ `getAutoJobLog`（`L10576`），未布通网络按 `RoutingNets` 分批补（`L9535`）。
- **DSN/SES 离线 Freerouting 闭环（官方支持）**：
  1. `pcb_ManufactureData.getDsnFile(fileName?)`（导出 DSN，`d.ts:L13570`）→ `saveFileToFileSystem` 落盘。
  2. EDA 外跑 `java -jar freerouting.jar -de in.dsn -do out.ses`（不占会话、无 900s 限制）。
  3. `pcb_Document.importAutoRouteSesFile(autoRouteFile)`（导入 SES，`@beta`，`d.ts:L9941`），参数 `File` 用 `sys_FileSystem.readFileFromFileSystem`（`L50064`）读入。**SES 是否清旧线、DSN 带多少高级约束未在 d.ts 写明，需实机探针确认**，导回后必须重铺铜+DRC。
  4. 另有官方 JSON 通道：`getAutoRouteJsonFile`（`d.ts:L13586`）/`importAutoRouteJsonFile`（`d.ts:L9932`）。项目已有自研 `lib/octoRouter.mjs`，若能对齐此 JSON schema 即可导回外部布线结果；**schema 未在 d.ts 展开，需实机导出样本确认**。

### 3.4 DRC、未连接与制造导出

- **DRC**：`pcb_Drc.check(strict, userInterface, includeVerboseError)`（`d.ts:L10801`）布尔模式适合门禁，`includeVerboseError:true` 返回**分组树**（顶层长度是类别数非错误数）。推荐新版 `pcb_Drc.checkDetailed({includeGroups?})`（执行并返回展平结果，`d.ts:L11658`）与 `getDrcResult()`（只读上次结果，`L11645`），返回 `IPCB_DrcResult`（`d.ts:L10746`：`state`、`totalCount`、`failedItems`、`violations`）；抛 `INCOMPLETE_RESULT` 或 `failedItems>0` 不得视为通过。项目 `lib/pcbVerify.mjs` L480-481 已用 `check`+`getDrcResult`，可升级为 `checkDetailed` 直接消费 `violations`。
- **未连接数/飞线**：`pcb_Document.getRatlines(options?)`（分页读飞线，纯只读 v4.1.93+，`d.ts:L10328`），返回 `IPCB_Ratline`（`L9133`：`net/startId/endId/start/end/length`）；先 `startCalculatingRatline()`（`L10032`）并查 `getCalculatingRatlineStatus()`（`L10009`）确保算完。与项目纯铜皮几何并查集互补（一个查未连，一个查跨网短路）。分页参数结构用 `doc api` 查 `IPCB_RatlineQueryOptions`（未逐一核实字段名）。
- **制造导出（`pcb_ManufactureData`）**：Gerber `getGerberFile(...)`（默认与「一键导出」一致：MM、4:5、真实铜层+钻孔，`d.ts:L12943`）；BOM `getBomFile(...)`（`L13187`）；CPL 贴片坐标官方叫 **`getPickAndPlaceFile(fileName?, 'xlsx'|'csv', unit?)`**（`L13043`——**不存在 `getCplFile`，勿编造**）；3D STEP `get3DFile(fileName?, 'step'|'obj', ...)`（`L12991`，**只有 STEP 导入的元件模型才体现在导出 STEP 里**）；另有 DXF（`L13272`）、PDF（`L13415`）、IPC-2581（`L13507`，失败可能返回 2 字节空文件须查大小）、ODB++（`L13540`）。**格式陷阱**：BOM/CPL 的 `'csv'` 实为带 `FF FE` BOM 的 **UTF-16LE 制表符分隔文本**，解析须按 UTF-16LE + `\t`。写盘一律 `createDirectoryInFileSystem`（`d.ts:L50129`）+ `saveFileToFileSystem` 并查 boolean 与文件大小（`saveFile` 是下载/弹框路径，`d.ts:L50054`）。

---

## 4. 官方 Skill 精读：5–10 条对照项目

精读来源：`easyeda-cli-skill` `SKILL.md` 全文（169 行）、`easyeda-enhanced-schematic-skill`（`SKILL.md`+`wiring.md`+`pin_cli.py` 等）、`easyeda-api-skill/SKILL.md`。`enh-skill` 提供了官方 Python 离线 `.eprj3` 编译与回读范式；`api-skill` 定位扩展内 API 知识，其 `sys_Storage` 桥适合扩展间通信，外部 Node 用原生 CLI 已最短。下表对照项目正式 `SKILL.md`（`D:\扩展板\skills\lceda-carrier\SKILL.md`）与 `edaScripts.mjs`：

| # | 官方规则（来源） | 项目现状 | 具体差距与改法 |
| --- | --- | --- | --- |
| 1 | 禁固定 sleep，用四大屏障：`waitForReady`/`waitForDocumentReady`（先 activate）/`waitForAllDocsConsistent`/`waitForPersistReady`（`cli-skill` 屏障表） | `edaScripts.mjs` L22 sleep 3000、L38 每 5 次 **`openProject` 重开**、L47 sleep 1500、L72 sleep 300 | `openProject` 会丢弃未保存变更（`d.ts:L2217`）；删掉重开循环，全换屏障（签名见 2.3 节） |
| 2 | `createProject` 第 3 参是 `teamUuid`；`open --path` 直接开指定工程并复用 `sessionId`（`d.ts:L2258`、`cli-skill`） | `edaScripts.mjs` L18 第 3 参传了磁盘路径 `A.projectsDir`；`bridge.mjs` L133 不传 `--path` | **参数错位 bug**：把 `A.projectsDir` 塞给 `teamUuid` 导致落点跑偏；改传 `undefined` 查真实落盘目录，或离线生成后 `open --path ... --mode offline`（`"eprj3"` 传值写法正确） |
| 3 | Source `properties` 不传内部键、整表更新并查内层 `ok`（`cli-skill` Source 节） | `edaScripts.mjs` L68-71 画布放置只改 `designator`，未核对封装/型号；Source 调用少 | 改走 Source 时先 `get` 合并再提交；画布放置后回读 `JLCEDA` 网表核对 `Footprint`/`supplierId` |
| 4 | NetLabel 在 Attribute 类；`net` 参数仅候选名；本地阻容实线、跨模块标签/端口、NC 用 `setNoConnect`（`cli-skill`、`wiring.md`） | `edaScripts.mjs` L92 每脚固定拉 `p.x+dx` 线传 `w.net` | 跨模块改 `createNetLabel`/`addNetLabel`，本地按 `getGeometry` 原始引脚坐标与朝向走正交实线（详见 2.2） |
| 5 | 自动布线用 `startAutoRouting` 作业到 `completed`，`success` 非布通判据（`cli-skill` PCB 节） | `edaScripts.mjs` L274 无参阻塞 `autoRouting()`、L316 `autoRouting(props)`；`SKILL.md` L66 写了 `success` 不足信但代码仍直返 `ar` | 主流程改作业模型并按 `failedNets`/`getRatlines` 验收；不默认传 `optimization:2`（极速引擎未必存在） |
| 6 | headless 原理图 PNG 用 `getPngFile`；`getPngFile`/`getSvgFile` 多页同名 `schematic.zip` 须改名（`enh-skill/snapshot.js:132`、`d.ts:L33113`） | `edaScripts.mjs` L293-299 `zoomToAllPrimitives`+`getCurrentRenderedAreaImage` 转 base64 | 原理图换 `getPngFile`；PCB 黑屏时不伪造截图验收，大图写盘而非长 base64 返回 |
| 7 | `--code-file -` 走 stdin；`REQUEST_TIMEOUT` 先查 `executionState` 再重试；只关自己 session，可见窗口 `--destroy`（`cli-skill` invoke/Finish 节） | `bridge.mjs` L166 写临时 js；L141 关闭会话 catch 吞错；L156 回退 `alive[0]` | 换 stdin 传码（须 `spawn` 手写 `child.stdin.end`，`execFile` 无 `input` 选项）；关闭失败入报告；禁动 `origin:user` 会话；`SKILL.md` L44 `keepSessionOpen:true` 后须补一句关闭要 `--destroy true` 防泄漏 |
| 8 | 离线写 `.eprj3` → `format validate` → 复制副本 `open --mode offline` 回读网表/DRC/BOM，采集前后用 `getDocumentSource()` 比对无漂移（`enh-skill` `pin_cli.py`/`pin_native.py`/`snapshot.js`） | 全部靠画布 API 在线搭图；未接 `format validate` 门禁 | `format validate` 有 ERROR 时可能外层 `ok:true` 内层 `value.ok:false`（`pin_cli.py` 的 `call()` 已剥外层信封故只查 `fmt['ok']`），Node 侧两层都要判；`sys_FileManager.getDocumentSource()`（`d.ts:L49501`）可做改动守卫 |
| 9 | 文档渐进查（`--search→--class-name→--method-name`），签名以本机 `--help`/`doc` 为准（`cli-skill`） | `SKILL.md` 有网络名大写、过孔点接触等实测经验，但缺 Source/NetLabel/屏障/增量保线/制造导出内容；`D:\扩展板\tools\eda\` 有旧探针 JSON | 保留实测经验，把本报告 2、3 节 API 补入 Skill 参考，并注明旧缓存 JSON 仅参考、以 `doc api` 实时查询为准 |

---

## 5. 按 ROI 分档行动建议

「离线验证」= 不需要 EDA 客户端（Node 单测、mock CLI、格式静态校验）；「开独立会话验证」= 必须新开专用离线副本会话实测，**严禁拿用户正在用的窗口试验**。

### 5.1 立刻能用

1. **`lib/bridge.mjs` 调用卫生与会话安全**（改 L80-174）：换 `spawn` + `--code-file -` 经 stdin 传代码，返回/附带 `logs`、`durationMs`；加 `doctor`；`openSession` 支持 `--path`、`--mode`；删掉 L156 `alive[0]` 回退并校验 `origin==='cli'`；`closeSession` 错误不吞。**API/CLI**：`doctor`、`open --path --mode`、`invoke --code-file -`（`cli-node.js` Schema）。**收益**：防误关用户窗口、免临时文件与命令行长度坑、排障有日志。**验证**：参数/信封解析离线单测；stdin 大代码与多会话并行开独立会话验证。
2. **修 `createProject` 参数与建板就绪链**（改 `lib/edaScripts.mjs` L18-46）：第 3 参 `teamUuid` 改 `undefined`、第 6 参按需 `undefined`，删掉 `openProject` 重开轮询，换 `dmt_Project.waitForReady` + `dmt_Schematic.createSchematic`/`dmt_Pcb.createPcb` + `dmt_Board.createBoard` + `waitForDocumentReady`（签名见 2.3）。**收益**：工程落点正确、不丢未保存数据、消除盲睡。**验证**：参数顺序离线 mock 验证；落盘目录与板绑定开独立会话验证。
3. **原理图双轨连接与 NC**（改 `lib/edaScripts.mjs` L68-96、`lib/wiring.mjs`；同步正式与模板 `SKILL.md`）：本地阻容按 `sch_SourcePin.getGeometry` 正交实线就近接，跨模块信号用 `sch_PrimitiveAttribute.createNetLabel`（或 Source `addNetLabel`），电源地用 `createNetFlag`，NC 用 `sch_SourcePin.setNoConnect`；写后 `waitForAllDocsConsistent` 再 `getNetlist('Protel2')` 逐脚核。**收益**：根治短线假连通/共线短接。**验证**：折线几何离线算；网表与 `ONENETNAME/SHOWFLOATING` DRC 开独立会话验证。
4. **原生截图与制造导出工具**（改 `lib/edaScripts.mjs` L292-302、`lib/tools.mjs`）：原理图截图换 `sch_ManufactureData.getPngFile`；新增封装 `getGerberFile`/`getBomFile`/`getPickAndPlaceFile`/`get3DFile` 经 `saveFileToFileSystem` 写盘回路径，BOM/CPL 按 UTF-16LE TSV 解析。**收益**：去黑屏、直接产出投产包。**验证**：TSV 解析离线单测；各导出在 headless 的产出开独立会话验证。
5. **挂官方 MCP 作逃生口**（改 README/客户端配置示例）：配置样例给出 `lceda-pro.exe --mcp stdio` 接入方式（先跑 `--help` 确认入口参数），供 Agent 自助 `doc api`+`invoke`。**收益**：通用电路板遇到未封装 API 不被 MCP 发版卡脖子。**验证**：`--help` 只读命令离线终端验证，不连已有会话。

### 5.2 下个版本做

1. **自动布线作业化 + 铺铜重建 + 飞线验收**（改 `lib/edaScripts.mjs` L274-282/L305-319、`lib/tools.mjs` 的 `auto_route_pcb`）：用 `pcb_Document.startAutoRouting`（默认引擎，`RoutingNets` 分批）轮询 `getAutoJobStatus` 到 `completed`；加 `pcb_PrimitivePour.create` 建 GND 铜区并 `rebuildAllCopperRegions()`；用 `getRatlines` 剩余数与 `failedNets` 验收。**收益**：消除 900s 清零假成功，铺铜降飞线与回流阻抗。**验证**：状态机/分批队列离线单测；铺铜耗时、孤岛 DRC 与飞线变化开独立会话验证。
2. **规则与 DRC 展平封装**（改 `lib/electricalRules.mjs`/`layoutRules.mjs` 或新增规则模块、`lib/pcbVerify.mjs` L480 一带）：封装 `getCurrentRuleConfiguration`/`overwriteCurrentRuleConfiguration` 模板、`createNetClass`+`getNetRules`/`overwriteNetRules`（同步 `sub`）及差分/等长创建接口；DRC 换 `checkDetailed` 读 `IPCB_DrcResult`。**收益**：把「人工去 EDA 加粗主干」变成自动下发与自动验收规则。**验证**：规则映射离线样本测试；真实线宽生效与 `violations` 结构开独立会话验证。
3. **增量改板保 `Unique ID` 与落盘核验**（改 `lib/edaScripts.mjs` 编辑分支、`lib/build.mjs` 收尾）：改板用 `sch_SourcePrimitiveComponent.update`/`replace`（禁 remove+add），`importChanges()` 无参并回读核对，`save()` 后 `waitForPersistReady` + 读 `.epcb2` mtime；核心器件 `pcb_PrimitiveComponent.modify` 传 `primitiveLock:true`。**收益**：二次改板不丢已布线、不断 PCB 关联。**验证**：必须开独立会话做两轮改板 diff 实测。
4. **离线 `.eprj3` 编译 + `format validate` 门禁**（改 `lib/build.mjs` 入口，新增离线格式模块）：参考官方 `pin_native.py` 与 `easyeda-eprj3-skill`/`easyeda-format-skill` 生成记录流，字段先查 `doc format --class-name`，生成后跑 `format validate`（内外两层 `ok` 都查）再 `open --path` 回读。**收益**：建原理图从百次 `invoke` 缩为秒级离线编译，天然可并行。**验证**：记录流与 `format validate` 离线验证；EDA 打开与网表一致性开独立会话验证。

### 5.3 需要实机验证（必须开独立会话探针）

- **C1：DSN→Freerouting→SES**：用 `getDsnFile`（`d.ts:L13570`）与 `importAutoRouteSesFile`（`L9941`）。确认 DSN 约束完整性、SES 导回是否清旧线及是否弹窗。**验证**：独立 2 层离线板先预布几条线再导回，比导线数、`getRatlines` 与 `checkDetailed`。同时确认本机 Java/Freerouting 环境（Java 依赖在 EDA 之外）。
- **C2：自研布线 JSON 导回**：用 `getAutoRouteJsonFile`（`d.ts:L13586`）/ `importAutoRouteJsonFile`（`d.ts:L9932`）对接 `lib/octoRouter.mjs`。先在一块已布通小板导出 JSON 反推坐标系与层字段，再改一根线试导回；若格式难对齐，自研结果继续用 `pcb_PrimitiveLine.create`/`pcb_PrimitiveVia.create` 落画布即可。
- **C3：极速引擎 `ULTRA_FAST`（`optimization:2`）可用性**：在独立会话跑小 `startAutoRouting({optimization:2})` 立即查 `getAutoJobStatus` 是否报 `UNSUPPORTED`，并用只读 `doc external --session <id>` 查有无 `pcb_Document.executeUltraFastAutoRoutingJob`（`d.ts:L9192`），再实测 `engineConfig`（`IPCB_AutoRouteEngineConfig` `d.ts:L9290`）线宽/差分参数生效情况。
- **C4：原生自动布局与原理图自动布线**：独立草稿上试 `pcb_Document.autoLayout`/`startAutoLayout` 与 `sch_Document.autoLayout`/`autoRouting`（`d.ts:L10417/L32262/L32235`），重点验证前后 `Protel2` 网表逐脚 diff 不变（不串网）与零长度锚点导线要求。
- **C5：Beta 网标行为与工程/CBB 边界**：实测 `createNetLabel`（`d.ts:L35865`）标签与导线绑定偏移/间距容忍度（移线后查网表）；headless 下 `sys_FileManager.getProjectFile`（`L49443`）是否弹权限框；`addCbbCircuitFromFile`（`L46156`）重名冲突码 `CBB_NAME_CONFLICT` 与改名策略。CLI `--mcp stdio` 实际启动 flag 以本机只读 `lceda-pro.exe --help`/`--mcp --help` 为准（不连任何运行会话）。
