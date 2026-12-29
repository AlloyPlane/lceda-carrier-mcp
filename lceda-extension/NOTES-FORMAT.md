# 嘉立创EDA专业版 `.eext` 扩展格式与运行机制核查笔记

本文记录为了开发「插排与电路区块生成器」扩展，实际阅读了哪些文件、从源码里确认了哪些结论，以及哪些事项因为**不能启动嘉立创软件实测**而标记为「未确认」。

所有参考仓库与客户端文件均**只读查看**，没有执行下载仓库里的任何脚本、`npm install` 或 `npm run build`，没有启动嘉立创软件，也没有修改 `D:\扩展板\carrier-mcp\`。

---

## 一、依据文件清单（全部真实读过）

### 1. 官方扩展 SDK 源码（只读克隆到 `D:\lxtx\easyeda-api-sdk`，来源 gitee `easyeda-api-sdk`）

| 文件路径 | 读到的关键内容 |
| --- | --- |
| `D:\lxtx\easyeda-api-sdk\extension.json` | 官方默认字段清单、`categories` 是字符串 `"Other"`、`entry: "./dist/index"`、`headerMenus` 中 `home/sch/pcb` 的结构（`id/title/menuItems[{id,title,registerFn}]`）、默认 `engines.eda = "^3.2.0"` |
| `D:\lxtx\easyeda-api-sdk\build\utils.ts` | `testUuid` 要求 `/^[a-z0-9]{32}$/` 且不全为 `0`；`getPackageFileList` 按 `.edaignore` 过滤并把 `\` 换成 `/`；`packageExtension` 用 `new JSZip()` + `zip.file(相对路径, 内容)` + `generateNodeStream({type:'nodebuffer', streamFiles:true, compression:'DEFLATE', compressionOptions:{level:9}})` |
| `D:\lxtx\easyeda-api-sdk\build\packaged.ts` | 产物文件名固定为 `${name}_v${version}.eext`；如果 `uuid` 为空或非法会自动生成随机 UUID 写回 `extension.json` |
| `D:\lxtx\easyeda-api-sdk\build\build.ts` | 官方正式包输出在 `build/dist/${name}_v${version}.eext`；`packageExtension(ROOT_DIR, formalPackagePath)` 的第二个参数是输出文件完整路径 |
| `D:\lxtx\easyeda-api-sdk\config\esbuild.common.ts` | 入口编译参数：`entryPoints: {index: './src/index'}`、`bundle: true`、`platform: 'browser'`、`format: 'iife'`、**`globalName: 'edaEsbuildExportName'`** |
| `D:\lxtx\easyeda-api-sdk\src\index.ts` | 入口示例用 `export function activate(...)` 与 `export function about()`，注释说明 `headerMenus` 里的方法名要与 `export` 出来的函数名一致；`about()` 调 `eda.sys_Dialog.showInformationMessage(content, title)` |
| `D:\lxtx\easyeda-api-sdk\iframe\index.html` | 官方 iframe 示例就是一个普通静态 HTML，放扩展根目录的 `iframe/` 下 |
| `D:\lxtx\easyeda-api-sdk\.edaignore` | 忽略 `.git/`、`build/`、`src/`、`node_modules/` 等；注意它用的是**以 `/` 开头的路径规则** |

### 2. 本机已安装客户端的前端/接口资产（只读分析，从未启动软件）

客户端 `.eext` 导入器、入口沙箱、`sys_*` 代理和 iframe 实现并不在 SDK 仓库里，而是打包在本机安装目录的 `pro-api` 与 `pro-ui` 压缩脚本中。以下是实际逐段定位阅读的文件：

- 版本 **4.1.78**：
  - `D:\LCEDA-Pro\resources\app\assets\pro-api\0.3.53.61b2011d\api.js`
    - 导入器：`async function Kc(e)`、`class Xc`（配置读取）、`function Bl`（UUID 校验）、`function p3`（name 字符校验）、`function d3`（semver 校验）、`function wo` 与 `function RP`（`entry` 路径归一化）、`async function hh` 与 `mh`（从 IndexedDB 读扩展文件）
    - 激活与执行：`function b2` / `var T2`（读取 locales、插入 `headerMenus`、注册 `activationEvents`）、`class ki`（`insertHeaderMenus` / `resolveHeaderMenuRegisterFnStr` / `isShowAtHeaderMenu`）、`function Ia`（加载入口文本并拼接 `registerFn` 调用代码）、`function Ou`（`AsyncFunction` + `with (sandbox)` + Proxy）、`function Nu`（沙箱键表）
    - 菜单点击链路：`extensionApi.callFunctionInExtension` 订阅处（`i.split(".")` 后调 `Ia(n[0], n[1])`）
    - `SYS_IFrame` 代理类（`openIFrame/showIFrame/hideIFrame/closeIFrame/isIFrameAlreadyExist` 的参数处理）
    - `Q_`（导入末尾检查更新时读取 `engines.eda` 与当前客户端版本比对）
  - `D:\LCEDA-Pro\resources\app\assets\pro-api\0.3.53.61b2011d\api-types.d.ts`
    - `DMT_Project.createProject`、`openProject`、`IDMT_BoardItem`、`IDMT_ProjectItem`、`EDMT_ProjectFileFormat`、`EDMT_ProjectCollaborationMode`
    - `PCB_Document.importChanges`、`autoRouting`、`SCH_PrimitiveComponent.getAll` / `getAllPinsByPrimitiveId` / `create`、`SCH_PrimitiveWire.create`、`PCB_PrimitiveString.create`、`PCB_MathPolygon.createPolygon`、`PCB_PrimitivePolyline`、`LIB_Device.getByLcscIds`、`SYS_Dialog.showInformationMessage` 的精确签名与注释
  - `D:\LCEDA-Pro\resources\app\assets\pro-ui\4.1.78.435b55cf\js\ui.js`
    - iframe 实现类 **`dD`**（约偏移 `19697241` 起）：`static async openIFrame`、`iframeDialog`、`getHtmlData`、`getFileData`、`changeLabelAddress`、`showIFrame`、`closeIFrame`
    - 菜单命令拼装：`updateExtensionListMenu` / `handleExtensionHeaderMenus`（生成 `command: "runRegisteredExtensionFn(" + a.registerFn + ")"`）以及命令分发 `case "runRegisteredExtensionFn": xCn(Y)`、`function xCn(t){...publish("extensionApi.callFunctionInExtension", t)}`
    - `Kg.openReadFileDialog` 实现（就是临时 `document.createElement("input")` 设 `type="file"` 后 `click()`）
- 版本 **4.1.148**（本机另有并排安装目录 `D:\LCEDA-Pro-4.1.148`，同样只读核对）：
  - `D:\LCEDA-Pro-4.1.148\resources\app\assets\pro-api\0.3.117.5bee4478\api.js`（确认 `Ia` 末尾 `edaEsbuildExportName` 分发逻辑不变、`Nu` 里 `fetch` 仍禁用、`openIFrame` 代理签名不变、`importChanges` 代理变为单参数）
  - `D:\LCEDA-Pro-4.1.148\resources\app\assets\pro-api\0.3.117.5bee4478\api-types.d.ts`（确认 `importChanges` 新签名与注释说明）

### 3. 参考的现有 MCP 实现（只读参考已验证的 API 调用顺序，未修改）

- `D:\扩展板\carrier-mcp\lib\edaScripts.mjs`：`SCH_BUILD_BODY`、`PCB_BUILD_BODY`（里面是通过真实 EDA 跑通过的调用序列：建工程、`getAllBoardsInfo` 轮询、`openDocument`/`waitForDocumentReady`/`activateDocument`、按 LCSC 查器件、`sch_PrimitiveComponent.create` + `modify(designator)`、`getAllPinsByPrimitiveId` 取引脚坐标、`sch_PrimitiveWire.create([[x,y,x+dx,y]], net)`、`importChanges(schUuid, true)`、按焊盘包围盒中心摆位、11 层板框 `createPolygon` + `Polyline.create`、3 层丝印 `PrimitiveString.create` 13 参数、`autoRouting()`、逐焊盘 `getState_Net()` 对比）。
- `D:\扩展板\carrier-mcp\lib\wiring.mjs`、`lib\build.mjs`、`lib\packs.mjs`：卡槽连线表校验、选择器解析、布局算法（本插件纯逻辑按其移植并改为浏览器内运行）。
- `D:\扩展板\carrier-mcp\packs\*.json`（7 个包）与 `examples/*.json`：通过脚本 `scripts/sync-packs.mjs` 自动读入生成 `src/packs-data.js`。

### 4. 官方在线文档（实际抓取并提取正文核对）

- 扩展清单字段与命名规范：`https://prodocs.lceda.cn/cn/api/guide/extension-json.html`
- 内嵌框架（iframe）使用说明：`https://prodocs.lceda.cn/cn/api/guide/inline-frame.html`
- 入口与脚本调用机制（扩展脚本 vs 独立脚本）：`https://prodocs.lceda.cn/cn/api/guide/invoke-apis.html`
- 安装与导入扩展（V2/V3 菜单路径、外部交互权限说明）：`https://prodocs.lceda.cn/cn/api/user-guide/using-extension.html`
- 快速开始（目录结构、`.edaignore`、`entry`、导入步骤）：`https://prodocs.lceda.cn/cn/api/guide/how-to-start.html`

---

## 二、`.eext` 的真实格式结论

**结论：`.eext` 就是一个普通的标准 ZIP 压缩包，不是专有加密格式。**

依据链（两条独立证据互相印证）：

1. 官方打包源码 `D:\lxtx\easyeda-api-sdk\build\utils.ts` 的 `packageExtension` 使用 **JSZip**（`new JSZip()`），把扩展根目录下的文件以相对路径逐个 `zip.file(relativePath, ...)` 写入（`relativePath` 里的 `\` 已替换为 `/`），压缩参数为 **`compression: 'DEFLATE'`，level 9**。产物名字为 `${name}_v${version}.eext`（见 `build\packaged.ts`）。
2. 客户端导入器 `D:\LCEDA-Pro\...\pro-api\0.3.53.61b2011d\api.js` 里的 **`Kc`** 用 JSZip 解包：`await new g7.default().loadAsync(t)`（`t` 就是用户选中的 `.eext` 文件），然后执行 **`n.file("extension.json")`** 读取配置。也就是说：
   - **`extension.json` 必须直接位于 ZIP 的根目录**，不能多套一层同名文件夹（例如不能是 `carrier-block-builder/extension.json`）；
   - ZIP 内文件路径分隔符必须是正斜杠 `/`；
   - 导入器只关心 zip 内相对路径（如 `dist/index.js`、`iframe/index.html`），对文件后缀本身只按字符串键读取。

**导入时 `.edaignore` 也会生效**（很多人容易忽略）：
`Kc` 里读取包内 `n.file(".edaignore")` 的内容，经 `qb(u)` 按行拆分后用 ignore 库过滤 zip 内文件名，只有没被忽略的文件名才放进 `fileIndex` 并逐个写入 IndexedDB。
因此本插件放进 zip 的 `.edaignore` 只写了 `/build/`、`/src/`、`/scripts/`、`/node_modules/` 等规则，并用 `build.mjs` 断言这些规则绝不会误伤 `extension.json`、`dist/index.js`、`iframe/index.html`、`README.md` 本身。包内干脆也不放 `src/` 源码目录。

**本插件打包方式**：`build.mjs` 不用 Windows `tar -a`（Windows bsdtar 对 `.eext` 后缀的 `-a` 自动识别不可靠，且容易带上目录项或顶层目录），而是用 Node 内置 `zlib.deflateRawSync(data, { level: 9 })` + 标准 CRC32 多项式 `0xEDB88320` 查找表，手工拼本地文件头（`0x04034b50`）、中央目录（`0x02014b50`）与结尾记录（`0x06054b50`），压缩方法字段写 `8`（DEFLATE），通用标志写 `0x0800`（UTF-8 文件名），且只写文件项不写目录占位项。`extension.json` 固定放在 ZIP 第一个条目。

---

## 三、`extension.json` 字段与硬性校验规则

导入时 `Kc` 里的实际校验顺序（源码级）：

1. 未登录：提示 `Please log in first`，直接返回 false。
2. zip 根目录找不到 `extension.json`：提示不是有效的 EasyEDA Pro 扩展，拒绝。
3. `new Xc(JSON.parse(r))` 读取配置（`Xc` 类实际读取的字段：`name, uuid, displayName, description, version, publisher, engines, license, repository, categories, keywords, images, homepage, bugs, activationEvents, entry, dependentExtensions, headerMenus`。**注意：`author` 不在 `Xc` 里，写了不会显示也不会出错**）。
4. `uuid` 检查：`!uuid`、全 `0`（`00000000000000000000000000000000`）、`!Bl(uuid)`、以 `builtin` 开头 → 全部拒绝。
   - `Bl` 正则（4.1.78 源码）：`/^[a-z0-9]{32}$|^[a-z0-9]{8}-[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{12}$/`。
   - SDK `testUuid` 更严格，只收 32 位小写字母数字。为同时兼容两者，本插件用 32 位字符串：`"c3b2d1e0f9a84756b5c4d3e2f1a09876"`。
5. 必须存在非空的 `name`、`version`、`entry`（`if(!s.name||!s.version||!s.entry)` 拒绝）。官方文档另要求：
   - `name` 仅允许小写字母 `a-z`、数字 `0-9`、中划线 `-`，长度 5–30（对应源码里的 `p3` 正则 `/^[a-z0-9-]+$/`）。本插件用 `"carrier-block-builder"`（21 个字符）。
   - `version` 用标准语义化版本 `"0.1.0"`。
   - `entry` 非空字符串，本插件写 `"./dist/index"`（与官方模板完全一致）。
6. `entry` 实际文件定位：`T2` 激活扩展时执行 `e.config.entry = RP(e.config.entry)`，运行时 `Ia` 用 `mh(uuid, RP(entry))` 取文件文本。`RP`（配合 `wo`）的逻辑是：反斜杠换 `/`、去掉开头 `./` 或 `/`、不以 `.js` 结尾就补 `.js`、空值兜底 `index.js`。所以 `"./dist/index"` → 读取 zip 内的 **`dist/index.js`**。
7. `categories`：官方 `extension.json` 模板里就是**字符串** `"Other"`（不是数组），可选枚举见在线文档 `extension-json.html`（`Schematic / Symbol / PCB / Footprint / Panel / Library / Project / Other`）。
8. `images`：可选 `logo` 路径。本插件不打图片文件，写 `"images": {}`，避免编辑器尝试加载不存在的 `./images/logo.png`。
9. `engines.eda`：官方模板默认 `"^3.2.0"`。源码中 `Q_`（检查更新）会拿它与客户端版本比对，但不满足时只是“不提示商店更新”，**不会阻止导入或启用**（`Kc` 与 `T2` 都不因 `engines` 拒绝）。为保险起见本插件沿用官方模板的 `"^3.2.0"`。
10. `activationEvents`：本插件写 `{}`。因为 `headerMenus` 点击时 `Ia` 本身就会加载并执行入口文件（见下文），不需要启动时自动弹窗。

---

## 四、菜单注册与点击调用的完整链路

### 1. 声明结构

`headerMenus` 顶层键对应环境，官方文档列出：`home`、`blank`、`sch`、`symbol`、`pcb`、`footprint`、`pcbView`、`panel`、`panelView`（源码 `insertHeaderMenus` 还额外兼容 `schematic` 等别名，本插件只用文档标准键 `home`、`sch`、`pcb`）。本插件在这三个环境下都配了：

```json
{ "id": "carrierBlockMenu", "title": "插排生成",
  "menuItems": [
    { "id": "openCarrierBlockPanel", "title": "插排与电路区块生成器...", "registerFn": "openPanel" },
    { "id": "aboutCarrierBlockPanel", "title": "关于插排生成器", "registerFn": "about" }
  ]
}
```

规则（源码 + 在线文档一致）：
- `menuItems` 与 `registerFn` **互斥**：有 `menuItems` 的是父菜单组，有 `registerFn` 的是叶子菜单项；文档写明最多支持 2 层嵌套。本插件只嵌 1 层。
- 所有 `id` 和 `registerFn` 在 `ki` 里会被加上扩展 uuid 前缀，防止不同扩展之间撞名。

### 2. 默认菜单出现在哪里

手动导入 `.eext` 时，`Kc` 里 `isShowAtHeaderMenu` 默认取 `false`（重导入且原先设置过则沿用原值）。
源码 `updateExtensionListMenu` 的逻辑是：
- `f.isShowAtHeaderMenu` 为 true → 把菜单挂到顶部菜单栏（`Xu` 与对应环境菜单列表）；
- 为 false → 拼进 `id: "Advanced"`（**高级**）下拉菜单里。

所以用户导入后如果没勾选「显示在顶部菜单」，要去 **高级 → 插排生成** 找入口（README 已写明两种位置）。

### 3. 点击菜单到执行函数的链路（全程源码核实）

1. `ui.js` `handleExtensionHeaderMenus` 把叶子项转成 `command: "runRegisteredExtensionFn(" + a.registerFn + ")"`（此处字符串拼接无引号，但后面并不是用 JS eval 执行命令，而是当字符串解析）。
2. `ui.js` 菜单命令处理处 `case "runRegisteredExtensionFn": xCn(Y)`：这里的 `Y` 是字符串 `"<uuid>.openPanel"`，`xCn` 通过消息总线发布 `extensionApi.callFunctionInExtension`，载荷就是这个字符串。
3. `api.js` 订阅处：`let n = i.split("."); n.length === 2 && Ia(n[0], n[1])`。
4. `Ia(uuid, "openPanel")`：
   - 先检查 `uuid` 是否在 `T.loadedExtensions`（或内置列表）中——若扩展在管理器里被禁用（`isEnable = false`），不会执行；
   - 用 `mh(uuid, RP(n.config.entry))` 读出 `dist/index.js` 的全文；
   - 在全文末尾**追加字符串代码**：
     ```js
     if (typeof openPanel === 'function') {openPanel();}
     else if (edaEsbuildExportName && typeof edaEsbuildExportName.openPanel === 'function') {edaEsbuildExportName.openPanel();}
     ```
     （若菜单项配置传了额外参数对象 `argument_*`，也会一并传给函数；本插件不需要参数）。
5. `Ou` 把拼好的代码包成：
   ```js
   AsyncFunction('sandbox', 'with (sandbox) { ...代码... }')(proxyOfSandbox)
   ```
   并 `await` 执行。

**对本插件入口脚本写法的决定性影响**：
- `dist/index.js` 作为纯文本原样塞进 `AsyncFunction` 执行，**绝对不能保留 `export function` / `import ...` 语法**——否则一运行就是 `SyntaxError`（官方模板里的 `export function` 是给 esbuild 预编译用的，esbuild 编完变成 IIFE 才塞进 zip）。
- 官方 esbuild 配置（`config/esbuild.common.ts`）产出的是 `format: 'iife', globalName: 'edaEsbuildExportName'`，正好对应上面追加代码的第二个分支 `edaEsbuildExportName.<fn>`。
- 因此本插件 `src/index.js`（原样复制为 `dist/index.js`）直接写：
  `var edaEsbuildExportName = (function(){ ... return { openPanel, about, activate }; })();`
  - `var` 声明的作用域是外层 `AsyncFunction` 函数作用域，而 `with(sandbox)` 的 Proxy `has` 拦截只在 `sandbox` 对象本身含有该属性时才截获；`sandbox` 里没有 `edaEsbuildExportName` 这个键，所以末尾追加的 `edaEsbuildExportName.openPanel()` 能正确拿到本 IIFE 返回的对象。
  - 每次点菜单都会重新读 `dist/index.js` 全文重新跑一遍，`openPanel` 内部不依赖上次运行的全局状态，重开软件或重开面板都稳定。
  - 入口里引用的 `eda` 键在 `sandbox` 里真实存在（`sandbox.eda` 就是编辑器为本扩展构造的 API 实例），所以 `with(sandbox)` 会把 `eda` 正确解析到扩展 API 上。
  - 自检脚本已用同样的 `AsyncFunction + with + Proxy` 结构实测模拟执行通过（包括 `openPanel` 首次开窗与二次复用、`about`、`activate`）。

---

## 五、UI 面板（HTML / iframe）机制结论

### 1. 调用入口

`eda.sys_IFrame.openIFrame(htmlFileName, width, height, id, props)`（类型定义与源码代理一致）：
- 属于扩展脚本 API（`SYS_IFrame`）。官方文档 `invoke-apis.html` 明确写：**独立脚本（不走扩展入口的独立脚本运行器）不能调用 `SYS_IFrame`**。本插件在扩展入口里调用，符合要求。
- `sys_IFrame`、`sys_Dialog` **不需要外部交互权限**（不在 `Kc` 与权限检查名单内）。
- `htmlFileName` 传 `'/iframe/index.html'`：官方文档 `inline-frame.html` 说明路径以扩展根目录为基准，支持 `/` 开头；源码 `dD.getFileData` 里用 `Tss` 把开头的 `./` 或 `/` 去掉后按 `iframe/index.html` 去 IndexedDB 查文件，所以写 `'/iframe/index.html'` 或 `'iframe/index.html'` 都能定位到 zip 里的 `iframe/index.html`。
- `id` 限制（代理源码显式抛错条件）：**不能包含 `.`（点）、空格、`|`（竖线）、`/`、`\`、`#`、`@`**。本插件固定用 `'carrier-block-panel'`。
- 内部窗口 DOM id：代理把 `id` 交给 `yi`/`BP` 拼成 `<extensionUuid>-carrier-block-panel`，再在前面加 `"iframe-"`，即 **`iframe-<extensionUuid>-carrier-block-panel`**。`showIFrame`/`closeIFrame`/`hideIFrame` 用同一套拼接规则，算出的 id 与 `openIFrame` 一致（已核对 `BP` 源码：单段 id 会补上本扩展 uuid）。
- `props` 支持的字段（见 `dD.iframeDialog` 源码）：`title`（窗口标题）、`width`/`height`（外框宽高，内部 iframe 高为 `height + 28` 由 `ne.open` 处理）、`maximizeButton`、`minimizeButton`、`grayscaleMask`（遮罩变灰，本插件传 `false`）。不要传 `buttonCallbackFn`、`onBeforeCloseCallFn` 这类函数属性——跨 RPC 桥序列化传不过去。
- 注意 `isIFrameAlreadyExist` 在 4.1.78 源码里是 **`return !1` 的桩函数**，不能用它判断窗口是否已存在。本插件改用：
  1. 先 `await eda.sys_IFrame.showIFrame('carrier-block-panel')`（源码 `dD.showIFrame` 是查 `document.getElementById(id)`，存在则设 `display = 'flex'` 并返回 `true`）；
  2. 若返回 false 或抛异常（已 try/catch），再 `openIFrame(...)` 新建。

### 2. 编辑器怎么加载 HTML、给不给 iframe 里的脚本 `eda` 对象

这是最关键的一节，结论来自 `pro-ui/.../ui.js` 中 `dD` 的源码原文：

1. `dD.getHtmlData(extensionUuid, htmlFileName)` 调 `getFileData`：通过 RPC `extensionApi.getExtensionFile`（对应 `api.js` 的 `hh`）从 IndexedDB `extensionsObjectStorage` 里按 `<uuid>|<path>` 取出 HTML 文件内容。
2. `changeLabelAddress(blob, uuid)` 处理文本中的资源引用后，用 `new Blob([o], {type: e.type})` 生成 Blob，最后 **`URL.createObjectURL(blob)` 作为 `<iframe src="...">`**。
   - 也就是说 iframe 页面是通过 **Blob URL** 加载的，地址是 `blob:...`，不是 `http://` 本地服务器。
   - 由此推论：iframe 内**不能**靠相对路径 `./foo.js` 去磁盘或服务器请求文件。`changeLabelAddress` 只会预替换 `src="/..."`、`href="/..."` 和 CSS `url('/...')`（正则要求前导 `/`）；不带 `/` 的相对 `src`/`href` 以及动态插入的标签不在预替换范围内（虽然 `dD` 还有对 `link` 的 `load` 后和全局 `error` 捕获时替换 `src/href` 的补救逻辑，但复杂且脆弱）。
   - **结论与做法**：本插件把 CSS、模块包 JSON 数据、核心生成逻辑（`logic.js`）、UI 逻辑**全部内联进唯一一个 `iframe/index.html`**，没有任何外链 `<script src>`、`<link href>` 或网络请求，从根上绕开非递归加载与 Blob 路径问题。
3. **`eda` 注入 iframe 的代码（原文逻辑摘录自 `dD` 内组件 `u` 的 `useLayoutEffect`）**：
   ```js
   let w = document.createElement('iframe');
   w.src = h; C.appendChild(w);
   let T = Sr(), I = [];
   for (let S of Object.keys(T._EXTAPI_SCRIPT_SPACES_[b]))
     (S === 'eda' || S.match(/^E[A-Z]{3}\_[A-Z]{1}[a-zA-Z0-9]+/)) && I.push(S);
   for (let S of I) w.contentWindow[S] = T._EXTAPI_SCRIPT_SPACES_[b][S];
   ```
   这段代码说明：
   - 编辑器在 `appendChild(w)` 后**同步**把扩展脚本空间里的 `eda` 对象以及所有 `E???_Xxx` 格式的枚举对象（如 `EPCB_...`、`ESCH_...`）直接挂到 **`iframe.contentWindow`** 上；
   - 这段赋值发生在浏览器解析执行 iframe 内部 `<script>` 之前，但本插件 UI 仍加了启动后轮询 `window.eda`（最多约 10 秒）并在顶部状态条提示连接状态，双保险；
   - iframe 里的 `window.eda` **就是主扩展脚本那个同一个 `eda` 对象**（同一份 `_EXTAPI_SCRIPT_SPACES_[extensionUuid].eda`）。这意味着：
     - 它具备完整扩展权限（`dmt_*`、`sch_*`、`pcb_*`、`lib_Device`、`sys_Dialog` 等全部可用）；
     - 在 iframe 里调用 `await eda.*` 与在扩展入口脚本里调用走同一套 RPC 通道，效果等同；
     - iframe 里的脚本是**普通网页脚本**，不受 `with(sandbox)` 沙箱限制！

---

## 六、扩展里能不能直接 `fetch` 或用文件选择器读本地 JSON（明确结论）

### 1. 主扩展脚本沙箱：不能直接 `fetch`，也摸不到 DOM 文件框

`Nu` 构造沙箱对象的源码结论（4.1.78 与 4.1.148 一致）：
- **`fetch` 被替换为固定报错的函数**：调用即 `Promise.reject(new Error("[ERROR][pro-api] 扩展内 fetch() 方法已被禁用！请使用 API SYS_ClientUrl 类内的方法替代"))`。
- **`alert` 也被禁用**（报错提示改用 `SYS_Dialog`）。
- **大量浏览器全局被显式设为 `undefined`**（在沙箱里取到的是 `undefined`）：
  `window`、`document`、`location`、`navigator`、`localStorage`、`sessionStorage`、`indexedDB`、`self`、`postMessage`、`$`、`eval`、`Function`、`queueMicrotask`、`structuredClone`、`AbortController`、`AbortSignal`、`Event`、`EventTarget`、`CustomEvent`、`Headers`、`Request`、`Response`、`WebSocket` 系列、`XMLHttpRequest` 系列、`Worker`、`SharedWorker`、`BroadcastChannel`、`URL`、`URLSearchParams`、`FileSystem*` 系列、`IDB*` 系列、`showOpenFilePicker`/`showSaveFilePicker` 等。
  （Proxy `Ou` 的 `get` 还会拦截下划线 `_` 开头的属性和黑名单 `H9` 中的 `globalThis`/`parent`/`top` 等，防止从沙箱逃逸拿到真 window。）
- `setTimeout` / `setInterval` 只允许传函数回调，传字符串代码会被拒绝。
- 可用：`eda` API、`console`、JS 内置对象（`Object/Array/JSON/Promise/Map/Set/Date/Math` 等）、受限 `crypto`（`randomUUID`、`getRandomValues`）、`setTimeout/setInterval` 函数形式。

### 2. 在扩展主脚本里读本地 JSON 的三条官方路线及其限制

- **路线 A：`fetch(...)`** → **不可行**，已被沙箱明确禁用。
- **路线 B：`eda.sys_ClientUrl.request(...)`（或 `sys_ClientUrl` 其他网络方法）**：
  - 需要扩展具备 **外部交互权限**（`isAllowExternalInteractions`）。
  - 手动导入 `.eext` 时，`Kc` 里 `isAllowExternalInteractions` **默认是 `false`**（除非导入界面勾了对应选项或用户事后在扩展管理器里手动打开）。没开权限调用这类接口会报错/抛异常。
  - 它的用途是请求 HTTP(S) 网络地址，不是读取用户本地磁盘文件。
- **路线 C：`eda.sys_FileSystem.openReadFileDialog(...)`**：
  - 源码（`api.js` 的 `g_` 类与 `ui.js` 的 `Kg.openReadFileDialog`）显示它就是弹一个浏览器 `<input type="file">`，返回选中文件的 `File` 对象（单选时是单个 `File`，多选时是数组），本身不是直接按路径读磁盘（按路径读磁盘的 `readFileFromFileSystem` 等才需要本地文件权限）。
  - 但在主脚本沙箱里没有 `window/document`，想让用户在主脚本里方便地点按钮、再看面板渲染内容很别扭；另外源码里 `o.click()` 后只监听 `change` 事件，**用户点“取消”不会触发 `change`，返回的 Promise 会一直挂着不返回**（4.1.78 源码如此，4.1.148 此处未逐字复核，标未确认）。官方文档另有“文件对话框接口需配合用户点击手势在限定时间内调用”的说明，具体时间阈值本文标记为**未确认**。
- **导入器安全提示的连带坑**：
  `Kc` 在导入解压每个文件时，只要文件名以 `.js` 或 `.ts` 结尾，就会用正则 `/(sys_ClientUrl|sys_FileSystem|sys_HeaderMenu|sys_RightClickMenu|sys_WebSocket|sys_Window)/` 扫描文本；一旦命中，就会弹出英文安全提示框（`Safety Tips`），告知用户该扩展调用了联网/本地文件接口、外部交互权限默认关闭。
  **本插件规避办法**：入口 `dist/index.js` 里只用 `eda.sys_IFrame` 和 `eda.sys_Dialog`，完全不出现上述 6 个关键字（`build.mjs` 里写了硬断言拦截）；逻辑全部放在 `iframe/index.html` 里，HTML 后缀也不是 `.js`/`.ts`。用户看到的导入过程干净无安全惊吓弹窗。

### 3. 最终采用的方案：iframe 网页里用原生 `<input type="file">`

因为 `dD` 把同一个 `eda` 注入到了 iframe 的 `contentWindow` 上，而 iframe 页面本身拥有正常的浏览器 `window` / `document` / DOM 能力：
- 面板里放一个 `<input type="file" accept=".json,application/json">`（默认隐藏）和「选择 JSON 文件…」按钮，用户点按钮 → 触发原生文件选择框 → `await file.text()` 读 UTF-8 文本 → `JSON.parse`（自动去掉 BOM `\uFEFF`）→ 填入大文本框。
- **不需要 `fetch`，不需要外部交互权限，不触发安全提示弹窗，读不到任意磁盘路径（仅限用户亲手选中的文件）**。
- 取消选择时只是不触发 `change`，界面不会有任何卡死。

---

## 七、生成逻辑用到的编辑器 API 与版本兼容结论

### 1. 调用顺序（沿用已在真实 EDA 验证过的 `carrier-mcp/lib/edaScripts.mjs` 流程）

1. 新建工程模式：
   `await eda.dmt_Project.createProject(projectName, 'carrier_' + Date.now().toString(36), undefined, undefined, desc, 1, 'eprj3')`
   （第 3、4 参按任务要求传 `undefined`，对应 `teamUuid` 和 `folderUuid`；`1` 对应 `EDMT_ProjectCollaborationMode.FREE`；`'eprj3'` 对应 `EDMT_ProjectFileFormat.EPRJ3`，仅半/全离线模式生效，在线环境服务端自定）
   → `openProject(puuid)` → 等 3 秒并轮询最多 40 秒 `getAllBoardsInfo()` 直到拿到带 `schematic.page.length` 和 `pcb` 的 Board（兜底查 `getCurrentProjectInfo().data[0]`）。
2. 当前工程模式：
   先用 `dmt_Project.getCurrentProjectInfo()` 确认有已打开工程，再从 `dmt_Board.getAllBoardsInfo()`（兜底 `cur.data`）取第一个同时具备原理图页和 PCB 的 Board。收集 `sch_PrimitiveComponent.getAll(undefined, true)` 的已有位号避免重名，并用已有器件坐标把新器件位置右移避让。
3. 原理图：
   - `dmt_EditorControl.openDocument(pageUuid)` → `waitForDocumentReady(tabId, 30000)` → `activateDocument(tabId)` → 等 1.5 秒（**必须激活目标原理图标签页后再画**）；
   - 器件查找优先 `lib_Device.getByLcscIds([lcsc], libraryUuid || 系统库默认uuid)`，失败再用 `lib_Device.get(deviceUuid, libraryUuid)` 兜底；
   - `sch_PrimitiveComponent.create(device, schX, schY, undefined, rotation, false, true, true)` → `modify(id, {designator})` → `getAllPinsByPrimitiveId(id)` 核对引脚数并取每个脚坐标；
   - 每个要接网络的引脚画一段 30 单位长的短导线并带上网络名：`sch_PrimitiveWire.create([[p.x, p.y, p.x+dx, p.y]], net)`（`dx` 方向按引脚朝向 `rot` 决定；`net` 参数即导线网络标签，源码注释明确支持第二参数指定网络名）；
   - `sch_Document.save()`。
4. PCB 导入变更：
   - 先 `openDocument(pcbUuid)` + `waitForDocumentReady` + `activateDocument` + 等 1.5 秒（4.1.148 官方 `importChanges` 注释示例明确要求 PCB 已打开且激活）；
   - `await eda.pcb_Document.importChanges(schUuid, true)`，失败重试最多共 3 次（每次间隔 1.5 秒），三次都 false 才报错中止。
   - 导入后轮询 `pcb_PrimitiveComponent.getAll()` 直到**本次目标位号全部出现**（在当前工程模式下不能用总数相等判断，因为原本就有器件）。
5. PCB 摆放：
   - 先按需 `modify(id, {rotation})`，再读该器件所有焊盘 `getAllPinsByPrimitiveId` 算焊盘包围盒中心 `(cx, cy)`，计算偏差后 `modify(id, {x: curX + (targetXMil - cx), y: curY + (targetYMil - cy)})`（PCB 坐标 y 向下为负，布局时已算好 `targetYMil = -tyMil`）。
6. 板框与丝印：
   - 板框：第 **11** 层。用 `eda.pcb_MathPolygon.createPolygon([x0,yTop,'L',x1,yTop,x1,yBot,x0,yBot,x0,yTop])` 生成多边形，再 `await eda.pcb_PrimitivePolyline.create('', 11, poly, 10, false)`。新建工程模式会先清理已有 11 层折线；当前工程模式若已有 11 层线则**不删也不重画**，改为提示人工调整板框。
   - 丝印：第 **3** 层。统一用 13 参数调用 `eda.pcb_PrimitiveString.create(3, x, y, text, font, fontSize, lineWidth, 5, rotation, false, 0, false, false)`，并做「坐标+文字」去重防止重复点生成时文字叠字：
     - 焊盘引脚名：按焊盘 Y 坐标分行（5mil 容差归组）排在排上方或下方，`rotation = 90`；单字母 `G` 统一改写为全称 `GND`；
     - 卡槽标题（`pack.silkTitle`）只印在卡槽第一个器件实例上；
     - 未核实提醒字（`pack.silkUnverifiedNote`，如 `针序待核` / `孔数待核` / `顺序待核`）：只要包内 `pinoutVerified === false` 或 `mechanicsVerified === false` 且用户勾选了放行，就在卡槽下方印出（用 `'宋体'` 字体以支持中文显示）。
7. 自动布线与核对：
   - `pcb_Document.save()` 后调用 `await eda.pcb_Document.autoRouting()`（放在独立 try/catch 内，异常或 `success=false` 只写进警告，不中断后面的网络核对）；
   - **核对前重新从 PCB 拉取最新器件与焊盘对象**（遵循 4.1.148 官方注释“导入/操作后请回读 PCB 图元，而非复用旧对象”的建议），对每个预期网络对应的 `(designator, pinNumber)` 找焊盘比对 `String(pad.getState_Net()) === String(expectedNet)`；
   - 只有 **`mismatches.length === 0` 且受检数等于预期脚数** 才置 `ok = true`（面板显示绿色通过）。

### 2. `importChanges` 在 4.1.78 与 4.1.148 的差异（已核对两版本地源码）

- **4.1.78**（`0.3.53.61b2011d`）：
  - 类型签名：`public importChanges(uuid?: string, force?: boolean): Promise<boolean>;`
  - 代理代码：`async importChanges(t,i=!1){ return await ...rpcCall("extensionApi.PCB_Document.importChanges", {uuid:t, force:i}) }` —— 第二参数 `force=true` 确实会传给后端，表示跳过导入确认框自动导入。
- **4.1.148**（`0.3.117.5bee4478`）：
  - 类型签名改为：`public importChanges(uuid?: string): Promise<boolean>;`
  - 代理代码变为：`async importChanges(t){ return await ...rpcCall("extensionApi.PCB_Document.importChanges", {uuid:t}) }` —— 只传 `uuid`。
  - 但官方类型注释新增说明：「**跳过导入确认，自动全量导入并等待导入完成后返回**」，即默认行为已经是不弹窗的全量导入。
- **结论**：统一写 `await eda.pcb_Document.importChanges(schUuid, true)` 在两个版本都安全有效。在 4.1.78 显式传 `force: true`；在 4.1.148 多余的第二参数被 JS 函数忽略，走新版默认的非交互全量导入。

---

## 八、未确认事项（需要在嘉立创软件里人工点过才能下结论）

以下各项**全部标为「未确认」**，原因是任务规定严禁启动嘉立创软件，本次只做了源码核对与 Node 模拟测试，没有真机运行：

1. **`.eext` 实际导入对话框与菜单显示**：`高级 → 扩展管理器 → 导入`（V2 的 `设置 → 扩展 → 扩展管理器... → 导入扩展`）在目标机器上的实际按钮位置、导入后 toast 提示、菜单是出现在顶部「插排生成」还是「高级 → 插排生成」——**未确认**（菜单文字位置依据 `updateExtensionListMenu` 源码与官方用户指南推断，实际 UI 渲染未跑过）。
2. **窗口重复点击的置前效果**：本插件在窗口已存在时调 `showIFrame`。源码 `dD.showIFrame` 只把 `display` 改回 `'flex'`，**没有把窗口移到最上层（z-index 置顶）的逻辑**；如果面板被其它编辑器窗口挡住，再点一次菜单能不能自动跳到最前面——**未确认**（关不掉的旧面板可手动关掉再点菜单重开）。
3. **新建工程归属与落盘位置**：`createProject` 第 3、4 参传 `undefined` 时，在不同登录状态（个人空间/团队空间）、不同运行模式（在线/半离线/全离线）下实际把工程建在哪个团队、哪个文件夹，以及 `fileFormat` 参数是否被服务端忽略——**未确认**。另外 `createProject` 在账号未开通云端新建权限或网络异常时是否返回 `undefined` 还是抛异常已做兼容处理，但真机表现**未确认**。
4. **当前工程模式的 `importChanges` 表现**：往已有其它器件和网络的工程里追加插排器件时，`importChanges(schUuid, true)` 是否会合并/改动非本次新增网络、是否会出现未预料到的确认弹窗——**未确认**。因此面板默认选中的是「新建工程生成」。
5. **原理图导线落点自动吸附与网络标签行为**：`sch_PrimitiveWire.create([[x,y,x+dx,y]], net)` 在符号缩放、栅格差异或引脚密集时，短导线端点是否一定落在引脚吸附点上——沿用了 `edaScripts.mjs` 的参数（已在 MCP 场景验证过同类封装），但扩展内 iframe 触发在目标版本的表现**未确认**（最后有逐焊盘网络核对兜底，连不上的脚会在 `mismatches` 里如实暴露出来，不会假报通过）。
6. **自动布线耗时、完成度与弹窗**：`autoRouting()` 不带参数时默认布哪些网络、运行时弹不弹进度框、大量 2.54mm 排母网络下能否 100% 布通、几分钟长任务在 iframe 里能否稳定 await 完——**未确认**。
7. **丝印中文字体渲染与位置美观度**：`'宋体'` 字体名在嘉立创丝印图元里的实际支持情况（不支持时是否回退默认字体、中文是否变成方块）、文字与焊盘间距是否合适——**未确认**，生成后需肉眼看 PCB 并检查 DRC。
8. **器件库联网查询稳定性**：`lib_Device.getByLcscIds` 在离线模式、个人库/系统库 UUID 差异（内置默认系统库 UUID `0819f05c4eef4c71ace90d822a990e87`）下能否稳定查到所有 7 个包的立创编号——**未确认**（脚本提供了 `deviceUuid` 兜底和 `sysLib`/`libraryUuid` 覆盖参数）。
9. **4.1.148 的 `sys_FileSystem.openReadFileDialog` 取消行为**：4.1.78 取消选择时 Promise 不返回已在源码确认；4.1.148 是否修复为取消返回 `undefined`——**未确认**（本插件 UI 不用这个 API，不受影响）。

---

## 九、本插件自身的验证记录（在允许范围内完成）

- `node build.mjs`：成功同步 7 个内置包并生成 `src/packs-data.js`、`dist/index.js`、自包含 `iframe/index.html`，输出 `dist/carrier-block-builder_v0.1.0.eext`；内置自研 ZIP 解析反向解压与 CRC32 校验全部通过。
- `node --check`：对 `build.mjs`、`src/index.js`、`src/logic.js`、`src/packs-data.js`、`scripts/sync-packs.mjs`、`scripts/self-test.mjs`、`dist/index.js` 以及 `iframe/index.html` 内 3 段 `<script>` 提取后的代码逐一执行，全部语法通过。
- Python 标准库校验：`py -c` 使用 `zipfile.ZipFile` 读取产物，`testzip()` 返回 `None`，`namelist()` 首项为 `extension.json`，所有条目压缩方式均为 `compress_type = 8`（DEFLATE），CRC 与解压内容正常。
- `node scripts/self-test.mjs`：17 项测试全部通过，包括规则拦截测试、复刻官方 `Nu/Ou/Ia` 的沙箱分发模拟、有状态模拟 `eda` 的全流程 `runBuild`（含 `importChanges` 前两次 false 第三次成功、网络被人为改错时能抓到 `mismatches`、未核实丝印字、当前工程避让位号并保留原板框）以及面板 UI 在模拟 DOM 中的运行冒烟测试。
