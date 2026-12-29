# 模块包 JSON 字段规范（SCHEMA）

> 本文描述 `packs/*.json`（以及 `community-packs/`、`LCEDA_PACKS_DIR` / `packsDirs` 指向目录里的 JSON）每个字段是什么、必不必填、工具怎么用。**以代码实际读取为准**：标"工具读取"的字段 `lib/` 里真的会读；标"仅文档/预留"的字段第一版只做形状校验，不参与连线与生成。
>
> 所有新增字段（第三组）都是**可选**的。现有 7 个内置包一个字段都不用改，照样加载、照样校验。

---

## 第一组：现有字段（必填 / 可选）

### 顶层字段

| 字段 | 类型 | 必填 | 工具怎么用 |
|---|---|---|---|
| `id` | 字符串 | **必填** | 模块包唯一 id。连线表 `slots[].pack` 用它引用；多个目录里出现同名 `id` 时，**后加载的覆盖先加载的**（内置 `packs/` < `LCEDA_PACKS_DIR` < 调用参数 `packsDirs`）。建议用小写字母、数字、连字符，如 `esp32-s3-devkitc-1-44p`。 |
| `name` | 字符串 | 建议 | 人读的名字，`list_slot_packs` 原样输出。类型不是字符串会被拒。 |
| `description` | 字符串 | 可选 | 一段话说明适用范围与注意事项，`list_slot_packs` 原样输出。 |
| `pinoutVerified` | 布尔 | **事实必填**（缺省视为 `true`） | **针序是否对着实物丝印照片逐脚核对过**。`false` 时连线表默认被拦（要显式 `options.allowUnverifiedPinout=true` 放行），放行后 PCB 丝印印"针序待核"。只有真核对过才写 `true`。 |
| `mechanicsVerified` | 布尔 | **事实必填**（缺省视为 `true`） | **孔数/封装/脚距是否核实过**。`false` 时默认被拦（要显式 `options.allowProvisionalMechanics=true`）。 |
| `pinoutNote` | 字符串 | 可选 | 针序来源说明；被拦时原样出现在报错里，告诉用户为什么没核实。 |
| `mechanicsNote` | 字符串 | 可选 | 孔数未核实的原因说明；被拦时出现在报错里。 |
| `silkTitle` | 字符串 | 可选 | 卡槽丝印大标题（如 `ESP32-S3`）。不填则用 `id` 去掉非字母数字后截前 24 个字符。**约定：写硬件芯片名，不写项目代号**。 |
| `silkUnverifiedNote` | 字符串 | 可选 | `pinoutVerified=false` 时 PCB 上印的提示文字，缺省为 `针序待核`。 |
| `pinAliases` | 对象（别名 → 真实信号名） | 可选 | 引脚引用时的别名表，如 `{ "3.3V": "3V3", "EN": "RST" }`。写连线表时 `主控.3.3V` 等价于 `主控.3V3`。 |
| `forbiddenSignals` | 字符串数组 | 可选（仅文档） | 声明这些信号禁止进本卡槽。当前代码**不读取**此字段——大电流网络 `B+/B-/M+/M-` 的拦截是全局硬编码在 `lib/wiring.mjs` 里的，与是否填此字段无关。写它是为了人读。 |
| `category` | 字符串 | 可选（仅文档） | 分类标签（如 `mcu_socket`）。代码不读取。 |
| `mechanical` | 对象 | 可选（仅透传） | 机械参数说明，如 `{ "pitchMm": 2.54, "rows": 2, "type": "排母 2.54mm 22P 单排 ×2" }`。`list_slot_packs` 原样输出到 `mechanical` 字段；布局计算不读它（布局用 `instances[]` 里的 `sizeMm` 等）。 |

### `instances[]`（每个元素 = 卡槽里的一个物理器件/插座）

| 字段 | 类型 | 必填 | 工具怎么用 |
|---|---|---|---|
| `subKey` | 字符串 | **必填** | 子件标识，同一包内不可重复。多器件包（如 ESP32 上下两排）用 `A`、`B` 区分；引用写 `槽位id.子件key.脚号`。 |
| `lcsc` | 字符串 | `lcsc` 或 `deviceUuid` 至少一个 | 立创商城编号（如 `C56435446`）。优先用它去系统库取器件。 |
| `deviceUuid` | 字符串 | 同上 | `lcsc` 找不到时的兜底器件 uuid。 |
| `libraryUuid` | 字符串 | 可选 | 指定器件所在库 uuid；不填用默认系统库。 |
| `pinMap` | 对象（脚号字符串 → 信号名或 `null`） | **必填** | **键永远是 PCB 焊盘号字符串**，不是从左到右的序号。值为 `null` 表示该脚只能按脚号引用，不印引脚名小字。 |
| `pinCount` | 正整数 | 建议 | 焊盘数。**工具读取**：填了就必须等于 `pinMap` 的键数，否则整包判无效；不填则用 `pinMap` 键数代替。 |
| `pinPitchMm` | 数字 | 可选 | 脚距；不填 `sizeMm` 时用来估算卡槽宽度（默认 2.54）。 |
| `sizeMm` | `[宽, 高]`（毫米） | 建议 | 器件占位大小，用于排版与板框计算。 |
| `relCenterMm` | `[x, y]`（毫米） | 建议 | 本子件中心相对卡槽参考点的位置。 |
| `rotation` | 数字 | 可选 | 本子件旋转角（度）。槽位级 `slots[].rotation` 优先。 |
| `labelSide` | `"top"` / `"bottom"` | 可选 | 引脚名小字印在这排的上方还是下方，默认 `top`。 |
| `labelOffsetMm` | 数字 | 可选 | 引脚名小字相对焊盘的偏移，默认 3.5。 |
| `silkFontSize` | 数字 | 可选 | 引脚小字号，默认 44。 |
| `label` | 字符串 | 可选 | 人读子件名，`list_slot_packs` 输出，缺省用 `subKey`。 |
| `footprintName` | 字符串 | 可选 | 封装名说明，`list_slot_packs` 原样输出。 |
| `padLayoutNote` | 字符串 | 可选 | 焊盘排列说明（如"pad 1 在左"），`list_slot_packs` 原样输出。 |

---

## 第二组：工具在运行时附加的字段（不要写进 JSON）

| 字段 | 来源 | 含义 |
|---|---|---|
| `__file` | `loadPacks` | 本 JSON 的绝对路径。 |
| `_verified` | `loadPacks` | `{ level, source }`，见下面"映射规则"。由规则层计算，**不写回 JSON**。 |

---

## 第三组：新增可选字段（社区贡献用，全部可选）

> 填了类型不对 → **整包进 `invalidPackFiles` 并说明原因**（宁可拒绝，不静默忽略）。不填 → 不影响现有包。

| 字段 | 类型 | 说明 |
|---|---|---|
| `packVersion` | 字符串，如 `"1.0.0"` | 本模块包自己的版本号。改了引脚、封装、机械尺寸就应该升版本。 |
| `applicableModule` | 字符串，一句话 | 适用什么实物模块，如 `"乐鑫官方 ESP32-S3-DevKitC-1 v1.1"`。 |
| `datasheetUrl` | `http(s)://` 链接 | 数据手册 / 规格书链接。**贡献到 community-packs 时必填**（工具只校验形状，是否必填由贡献清单把关）。 |
| `license` | 对象 | `{ "hardware": "...", "docs": "..." }`。推荐硬件 `CERN-OHL-W`、文档 `CC BY-SA`。不要用 NC（禁商用）或 ND（禁改）。 |
| `verifiedLevel` | 枚举字符串 | 四级之一：`L0-reference`（只照参考图） / `L1-simulated`（软件 ERC/DRC 与仿真通过） / `L2-board-tested`（真打板、焊好、逐项实测通过） / `L3-pilot-batch`（小批量贴片一致）。**填 `L2` 或 `L3` 时必须同时提供 `testEvidence`**，否则整包判无效。 |
| `testEvidence` | 对象 | 测试证据。字段：`boardRev`（板版本，字符串或数字）、`testedAt`（可解析的日期字符串，如 `"2026-12-29"`）、`reportPath`（测试报告相对路径）、`items`（测试项清单数组）。`verifiedLevel` ≥ L2 时必填。 |
| `rotationOffset` | 数字 **或** 对象 | 贴片旋转修正（度）。数字 = 全包统一；对象 = 按封装族分别写，如 `{ "SOT-23": 90, "QFN-24": { "fixOffsetDeg": 180, "positionOffsetMm": [0, 0] } }`。**第一版只做形状校验与文档说明，不参与生成**。 |
| `ports` | 数组 | 为"集成板电路区块"预留的对外端口。**第一版只校验形状，不参与连线**。每项字段见下表。 |

### `ports[]` 每项

| 字段 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `name` | 字符串 | **必填** | 端口名，同一包内不可重复（重复则整包无效）。 |
| `type` | 枚举字符串 | 可选 | `power` / `signal` / `i2c` / `spi` / `uart` / `gpio` / `analog` / `pwm` / `other`。 |
| `direction` | 枚举字符串 | 可选 | `in` / `out` / `bidirectional`。 |
| `voltage` | 字符串或数字 | **`type` 为 `power` 时必填** | 允许电压，如 `"3.3V"` 或 `3.3`。 |
| `maxCurrentA` | 正数 | **`type` 为 `power` 时必填** | 电流上限（安培），必须 > 0。 |
| `pullup` | 布尔 | 可选 | 本区块是否自带该信号的上拉电阻。 |
| `notes` | 字符串 | 可选 | 备注。 |

第一版 `ports` 的校验规则只有两条：**端口名重复拒绝**；**`type: "power"` 缺 `voltage` 或 `maxCurrentA`（或 `maxCurrentA` ≤ 0）报错**。其他字段只查类型。

### 下划线开头的字段

`validatePackShape` 对未知字段一律不报错，所以以 `_` 开头的字段（如 `_comment`）**不会让包变无效**，工具也不会读它。但为了保持包文件干净，**提交前请删掉 `_comment` 之类的注释字段**（模板文件里保留它们只是为了解释）。

---

## 映射规则：不填 `verifiedLevel` 时怎么推导

`lib/packs.mjs` 导出纯函数 `deriveVerifiedLevel(pack)`，加载时把结果挂到 `pack._verified`，`list_slot_packs` 每个包都会输出 `verifiedLevel: { level, source, note }`：

1. 包里显式写了合法的 `verifiedLevel` → 直接用它，`source = "declared"`。
2. 否则按旧字段推导，`source = "derived"`，`level` 一律 **`L0-reference`**（电路验证维度未实测）；同时输出 `legacyPinoutVerified`（针序是否已核实）和 `legacyMechanicsVerified`（孔数机械是否已核实）两个布尔值保留旧标签结论。

**为什么推导一律落 L0**：旧标签核实的是插座针序与机械尺寸，不是电路打板实测。把插座核完推导成 `L2-board-tested`，下游按等级筛选时就会误当成电路实测过。想要真正的实测等级，必须显式写 `verifiedLevel` 并附 `testEvidence`。

对应到内置包：`esp32-s3-devkitc-1-44p`（旧两个 true）→ `level: L0-reference` / derived + `legacyPinoutVerified: true`；`bts7960-ctrl-2x4`（`pinoutVerified: false`）→ `level: L0-reference` / derived + `legacyPinoutVerified: false`。

---

## 整包判无效（进 `invalidPackFiles`）的情况汇总

- 不是 JSON 对象、缺字符串 `id`、`instances` 不是非空数组
- `name` / `pinoutVerified` / `mechanicsVerified` / `pinAliases` / `forbiddenSignals` 类型不对
- 某个 `instance` 缺 `subKey`、`subKey` 重复、缺 `lcsc` 与 `deviceUuid`、缺 `pinMap`
- 某个 `instance` 的 `pinCount` 不等于 `pinMap` 键数
- 第三组任一新字段类型不对
- `verifiedLevel` 不在枚举内，或 ≥ L2 却没有 `testEvidence`
- `ports` 不是数组、端口缺 `name`、端口名重复、`type`/`direction` 不在枚举内、`power` 类型缺 `voltage` 或 `maxCurrentA`
