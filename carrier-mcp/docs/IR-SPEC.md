# 扩展板中间格式（IR）白话说明 v1.0

## 1. IR 是什么

IR（Intermediate Representation，中间表示）就是**中间格式**：一份已经检查过、网络展开好、器件位号排好的标准 JSON。
它上接人写的"意图"（连线表：哪几个卡槽、哪些脚连到哪个网络），下接施工脚本（嘉立创EDA的建板脚本，或者以后别的 EDA 软件脚本）。

好处很简单：
- 校验、展开简写、分位号、排原理图坐标只做一次，施工端拿到 IR 就能直接干活，不用再去猜人写的简写。
- 换软件只换"最后一公里"的施工脚本，前面的连线意图和规则检查完全复用。

## 2. 连线表的简化写法（规范化）

代码位置：`lib/wiring.mjs` 导出 `normalizeWiringPlan(rawPlan)`（纯函数：不改传入的原对象，返回一份深拷贝新对象，深拷贝就是连嵌套的数组/对象也复制一份新的）。

`nets` 支持两种写法，校验时都会统一展开成 `[{ name, pins: [...] }]` 数组：

1. 原来的数组写法（`connect`、`endpoints` 字段名也照样认）：
   ```json
   "nets": [{ "name": "I2C_SDA", "pins": ["主控.IO15", "陀螺仪.SDA"] }]
   ```
2. 以网络为中心的对象简写（键是网络名，值是引脚引用数组）：
   ```json
   "nets": {
     "GND": ["主控.GND", "陀螺仪.GND"],
     "I2C_SDA": ["主控.IO15", "陀螺仪.SDA"]
   }
   ```
   - 如果某个网络的值不是数组，会报错 `网络 "X" 的引脚列表必须是数组`，不会直接崩溃抛异常。
   - 引脚引用支持 `"槽位.信号"`、`"槽位.脚号"`、`"槽位.子件.脚号"`。如果一个网络叫 `"主控"`（只写槽位名、没写具体脚），会给出提示：`请写明具体信号或脚号（如 "主控.IO15" 或 "主控.GND"）`，不会瞎猜你连哪根脚。

`validateWiringTable` 内部会先调 `normalizeWiringPlan`，并把结果放在返回值顶层的 `normalizedPlan` 和 `resolved.normalizedPlan` 上（原有返回字段和错误文案全部保持不变）。此外 `issues` 数组提供结构化错误条目（每条 `{ path, code, message, options?, hint? }`，其中 `path` 是出错的 JSON 位置，如 `nets[0].pins[1]`；`code` 是错误类别代号；`hint` 是给人看的修复建议；`options` 是该槽位可选的信号名列表），方便程序或 AI 自动改错。目前会出的 `code` 有：`MISSING_PROJECT_NAME`、`EMPTY_SLOTS`、`UNKNOWN_SLOT`、`UNKNOWN_SIGNAL`、`PIN_IN_MULTIPLE_NETS`、`HIGH_CURRENT_FORBIDDEN`、`PINOUT_UNVERIFIED`、`MECHANICS_UNVERIFIED` 等。

## 3. buildIR 的用法

代码位置：`lib/ir.mjs` 导出纯函数 `buildIR(plan, packMap)`（不读写文件、不启动嘉立创）。
`packMap` 可以是 `Map`（键为包 id）、`{ byId: Map }`、普通对象 `{ "包id": 包对象 }` 或 `{ byId: 普通对象 }`。

命令行试一下（在项目根目录执行，只读本地文件、不碰 EDA）：

```bash
node -e "import fs from 'node:fs'; import { loadPacks } from './lib/packs.mjs'; import { buildIR } from './lib/ir.mjs'; const plan = JSON.parse(fs.readFileSync('examples/wiring-s3-mpu-pca-bts.json', 'utf8')); console.log(JSON.stringify(buildIR(plan, loadPacks().byId), null, 2));"
```

将来 `node cli.mjs ir` 命令输出的就是这份 IR JSON（`cli.mjs` 入口由命令行层收口）。

## 4. 校验通过时（`ok: true`）各字段含义

顶层固定返回：
`{ ok, irVersion, sourceFormat, project, components, placements, nets, expectedNets, safety, meta }`

- `ok`：布尔值，这里是 `true`。
- `irVersion`：IR 格式版本号，固定 `'1.0'`。以后字段改了会升版本，让施工端判断自己认不认。
- `sourceFormat`：来源格式标记，固定 `'wiring-table-v1'`，表示这份 IR 是从连线表 v1 生成的。
- `project`：工程级信息。
  - `name`：工程名（来自 `projectName`）。
  - `description`：工程描述（没填就是空字符串）。
  - `boardOutlineMm`：用户指定的板框尺寸 `{ widthMm, heightMm }`，没指定为 `null`。
  - `marginMm`：板边留白（毫米）。
  - `suggestedBoardMm`：按卡槽摆放算出的建议板宽板高 `[宽, 高]`（毫米）。
  - `options`：合并了默认值的完整选项（如 `allowUnverifiedPinout`、`autoRoute`、`silk` 等）。
- `components`：原理图要摆的物理器件列表，每个器件一项。
  - `refKey`：器件唯一键，格式 `"槽位id#子件key"`（如 `"主控#A"`），用来把连线对应到具体器件。
  - `slotId`、`subKey`：槽位 id 和子件 key（一个模块包可能拆成 A、B 两个排母）。
  - `designator`：位号（器件在板上的编号名，如 `J1`、`U2`；优先取槽位的 `designators[subKey]`，否则按 `'J' + 序号` 自动分配）。
  - `lcsc`、`deviceUuid`、`libraryUuid`：嘉立创商城编号和立创器件库/库 UUID（用来在原理图里调出正确器件和封装）。
  - `pinCount`：脚数。
  - `rotation`：放置旋转角度。
  - `schX`、`schY`：原理图坐标（默认按 `1800 + (i%5)*1800`、`1200 + floor(i/5)*900` 排成网格）。
- `placements`：PCB 摆位信息列表，由 `computeLayout` 算出的结果加上 `designator`、`schX`、`schY`。
  里面包含目标焊盘中心坐标 `targetXMil/targetYMil`（单位 mil，1 毫米 ≈ 39.37 mil）、丝印标题位置、焊盘名映射 `padNames`、`labelSide`、`unverifiedNote`（针序未核实时要印的提示字）等，和 `build.mjs` 传给 PCB 脚本的数据一致。
- `nets`：网络列表（一条网络 = 要连在一起的一组焊盘）。
  - `name`：网络名（如 `GND`、`I2C_SDA`）。
  - `pins`：该网络连接的引脚对象数组 `[{ designator, pinNumber }]`，例如 `{ "designator": "J1", "pinNumber": "4" }`。
  - `refs`：同一组引脚的可读字符串数组，格式 `"位号.脚号"`（如 `["J1.4", "J3.2"]`），方便人直接看。
- `expectedNets`：扁平的逐焊盘期望网络表 `[{ designator, pinNumber, net }]`，和施工脚本核对 PCB 网络时用的结构完全一致（一项对应一个焊盘应接的网络）。
- `safety`：安全相关摘要。
  - `highCurrentNets`：禁入卡槽的大电流网络名固定清单 `['B+', 'B-', 'M+', 'M-']`（大电流指电流很大、容易烧插排的信号回路，必须留在模块自带端子上）。
  - `unverifiedSlots`：包标记了针序或机械孔数未核实的槽位列表，每项 `{ slotId, pack, pinoutVerified, mechanicsVerified }`（布尔值为 `false` 表示那一项没核实）。
  - `allowUnverifiedPinout`、`allowProvisionalMechanics`：本次是否显式放行了未核实针序 / 暂定孔数。
- `meta`：元信息（附加说明数据）。
  - `generatedAt`：生成时间（ISO 8601 格式时间字符串）。
  - `generator`：生成器名，固定 `'lceda-carrier-mcp'`。

## 5. 校验失败时（`ok: false`）

不会抛异常，返回：
```json
{
  "ok": false,
  "irVersion": "1.0",
  "errors": ["人可读的错误文案数组"],
  "issues": [{ "path": "nets[0].pins[1]", "code": "UNKNOWN_SIGNAL", "message": "...", "options": ["IO1", "IO7"] }],
  "warnings": ["警告数组"]
}
```
此时不会有 `components` / `nets` 等施工数据，调用方看到 `ok:false` 就不该继续往下建板。
