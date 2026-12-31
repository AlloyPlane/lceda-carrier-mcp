# 电路区块包（circuit-block）格式规范（白话版）

## 1. 这是什么

电路区块包描述一个可以反复复用的小电路单元，比如“5V 转 3.3V 稳压电源”。展开（把区块包里的零件和连线换算成现有建板链路认识的卡槽、引脚、网络）之后，它会变成若干个普通器件实例，直接复用现有的自动画原理图、转 PCB、自动布线流程，不需要额外的 EDA 脚本。

先解释几个词：

- **区块包（block pack）**：一份 JSON 文件，描述一种电路单元（比如 LDO 稳压电路）。
- **区块实例**：在连线表里真正摆出来的一个区块，有唯一实例 id（如 `电源1`），同一个区块包可以摆出多个实例。
- **零件（part）**：区块里的一颗具体元件，比如稳压芯片 U、输入电容 CIN。
- **引脚引用（pin ref）**：指明“哪个零件的第几脚”的字符串，格式固定为 `零件ref.脚号`，例如 `U.3`（U 的第 3 脚）。
- **内部网络（internalNet）**：区块内部本来就接在一起的一组脚，比如稳压芯片输出脚和输出电容上端。
- **端口（port）**：区块对外提供的接线点（简称端子），用户在连线表里用 `区块实例id.端口名`（如 `电源1.OUT_3V3`）来接线，不用关心内部是哪几脚。
- **立创编号（lcsc）**：嘉立创商城的零件货号（如 `C12345`），软件按它去库里找对应的符号和封装。
- **位号（designator）**：原理图上零件旁边的编号，如 `U1`、`C1`。

## 2. 放在哪里、怎么被加载

`loadBlockPacks(extraDirs)` 按下面的顺序扫描目录，只读目录**最顶层**的 `*.json` 文件，**不会进子目录**：

1. 内置目录 `block-packs/`
2. 环境变量 `LCEDA_BLOCK_PACKS_DIR`（多个目录用英文分号 `;` 分隔）
3. 调用时传入的 `extraDirs` 数组

后面的目录里如果有相同 `id` 的包，会覆盖前面的同名包。

形状不合格（字段缺失、类型不对、脚号越界等）的文件会被放进返回值的 `invalidFiles`（每项为 `{ file, errors }`），不会进入可用列表。

**草稿不加载规则**：还没填真实立创编号和脚号的草稿，请用 `.draft.json` 后缀放进 `block-packs/_draft/` 子目录。因为加载器只看顶层且只看正式位置，`_draft/` 里的草稿绝不会被当成正式包加载。

## 3. 顶层字段

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `kind` | 是 | 固定写 `"circuit-block"` |
| `id` | 是 | 区块包唯一 id，字符串，如 `"ldo-5v-to-3v3"` |
| `name` | 否 | 中文名字，如 `"5V转3.3V电源区块"` |
| `silkTitle` | 否 | 印在 PCB 丝印上的区块标题（建议用简短英文数字，如 `"5V-3V3"`），不填则用实例 id |
| `verifiedLevel` | 否 | 验证等级：`L0-reference`（参考资料未实测，默认）、`L1-simulated`（仅仿真）、`L2-board-tested`（打板实测过）、`L3-pilot-batch`（小批量验证过） |
| `testEvidence` | L2/L3 必填 | 实测证据对象（含 `boardRev`/`testedAt`/`reportPath` 等，和卡槽包一致） |
| `lcscVerified` | 否 | 立创编号是否核对过，布尔值；为 `false` 时即使写了 L2/L3 也按未实测处理 |
| `unverifiedNote` | 否 | 未实测时印在板子上的提醒字，默认 `"参考图未实测"`；超过 12 个字会自动截断并在警告里提示 |
| `sizeMm` | 否 | `[宽, 高]`，区块参考尺寸（毫米） |
| `footprintNotes` | 否 | 布局注意事项的文字说明，如“电容紧贴芯片” |
| `parts` | 是 | 零件数组，至少 1 个 |
| `internalNets` | 否 | 内部网络数组，见第 5 节 |
| `ports` | 是 | 对外端口数组，至少 1 个，见第 6 节 |
| `designGuide` | 否 | 给 AI 看的“原理与变通说明书”对象，说明电路原理、每个零件为啥存在、什么绝不能删、超范围怎么改，见第 9 节 |
| `removableGroups` | 否 | 允许整块省掉的功能支路白名单对象（如指示灯、USB 口），见第 10 节 |
| `thermalModel` | 否 | 稳压器热模型对象：`{ "kind": "linear", "maxDissipationW": 正数 }`（线性稳压器 LDO）或 `{ "kind": "switching", "efficiency": 0~1 }`（开关电源，仅作信息提示），见第 12 节 |
| `deriveChecklist` | 否 | 字符串数组，派生草稿的核对清单（派生新区块时要逐条核对的事项），只校验类型不参与电气核算 |

## 4. `parts` 零件字段

每个零件：

```json
{ "ref": "U", "lcsc": "C123456", "deviceUuid": null, "pinCount": 3, "offsetMm": [0, 0], "rotation": 0, "sizeMm": [5, 5], "labelSide": "bottom", "labelOffsetMm": 4.5, "partDesc": "LDO 3.3V" }
```

- `ref`：零件在区块内的短代号（必填，唯一，不能含点号或空格），如 `U`、`CIN`、`COUT`。
- `lcsc`：立创编号（和 `deviceUuid` 至少填一个）。草稿阶段一律填占位字符串 `"TODO_FILL_REAL_LCSC"`，**绝不编造真实编号**。
- `pinCount`：脚数，正整数（必填）。脚号只能是 `1` 到 `pinCount` 的整数。
- `offsetMm`：零件相对区块中心的摆放偏移 `[x, y]`（毫米）。不填则按序号自动排网格（每行 3 个、间距 8mm），避免互相重叠。
- `sizeMm`：摆放占位框尺寸 `[宽, 高]`，默认 `[max(4, pinCount*1.2), 4]`。
- `rotation`：旋转角度，默认 `0`。
- `labelSide`：脚位号丝印放哪侧，`top` 或 `bottom`，默认 `bottom`（脚少的贴片件标签放下面不容易压焊盘）。
- `labelOffsetMm`：丝印离中心距离，默认 `4.5`。
- `connector`（可选，对象）：声明这个零件是“要往外插线/插插头”的接口（螺丝端子、USB 母座、DC 座、排针、模块插座等）。填了之后，展开时会带进虚拟卡槽实例，引擎就能自动帮它做插拔净空和贴板边检查。不填表示普通内部元件，不做接口走廊检查。结构如下：

```json
{ "kind": "usb-a", "edge": "top", "plugClearanceMm": 15, "protrudeMm": 0.8 }
```

  - `kind`（可选字符串）：接口种类，推荐写 `"usb-a"`、`"usb-c"`、`"terminal"`（接线端子）、`"dc-jack"`（直流电源座）、`"pin-header"`（排针/插针）、`"module-socket"`（模块插座）之一；也可以写其它非空字符串，此时按通用接口处理。
  - `edge`（**声明 `connector` 时必填**）：`"top"`、`"bottom"`、`"left"`、`"right"` 之一，表示在**未旋转的本地坐标系**下接口开口朝哪一边。坐标方向白话记法：x 向右为正、y 向下为正，所以 `top` = y 负方向（即板上边缘方向）、`bottom` = y 正方向、`left` = x 负方向、`right` = x 正方向。如果实例在连线表里设了 `rotation`，引擎会自动把开口方向换算到整板方向。
  - `plugClearanceMm`（可选正数 mm）：接口开口正前方需要留空的净空走廊深度（即从零件外接盒前沿往开口方向量、宽度取零件外接盒宽/高的矩形区域）。不填时按种类的参考默认值：`usb-a` = 15、`usb-c` = 12、`terminal` = 12、`dc-jack` = 15、`pin-header` = 10、`module-socket` = 15，其它自定义 `kind` 默认参考 12。
  - `protrudeMm`（可选非负数 mm）：壳体前嘴建议探出板边的毫米数（参考 0.5~1mm，仅作提示记录，引擎不会据此自动开缺口）。注意：引擎自动生成的板框是按外接范围外扩边距的矩形，**不会自动给 USB/DC 壳体切缺口或加安装孔**，所以填了 `protrudeMm` 也必须在下单前人工核对板框、外壳开孔或手动开缺口。

  **检查方式与后果**：声明了 `connector` 的接口零件会在 `validate_wiring_table`（以及 `build_carrier_pcb` 内部校验）时自动做“开口正前方走廊是否被其它零件挡住（`PORT_FRONT_BLOCKED`）”“USB/DC 母座是否缩在板内离板边太远（`PORT_EDGE_SETBACK`）”等几何检查，结果以 `warnings` / `layoutChecks` 提醒，**不阻断 `ok`**（不影响校验通过标志）。看到这类提醒应在出板前调整包内 `offsetMm` 或用实例 `originMm` 消除，确实保留的要向用户说明。

#### 布局规划原则（写区块 `offsetMm` 时照这个顺序考虑）

按优先级从高到低摆，不要先追求对称好看再硬塞接口：

1. **接口朝外贴边、前方留走廊**：输入端子朝输入侧板边（如左边缘）、输出端子朝输出侧板边（如右边缘）、USB/DC 母座朝上（`edge: "top"`）或实际出线侧板边。接口零件本身要作为本区块该方向最靠外的零件（例如 `JUSB` 外接盒上沿等于全区块零件最小 y、`JIN` 左沿等于最小 x、`JOUT` 右沿等于最大 x），这样它们向外的净空走廊落在零件包络之外，天然不会被同区块其它零件挡住，也不会触发母座缩在板内的提醒。多芯片模块/排针同理，开口前 `plugClearanceMm` 内别摆电容电阻。
2. **功率回路短、不走回头路**：大电流路径按真实拓扑方向成线或紧凑 L 形排布（例如降压电路“输入端子 → 输入电容/芯片输入侧 → 芯片 → 续流二极管/电感 → 输出电容 → 输出端子”）。高频去耦陶瓷电容紧贴芯片电源引脚侧（盒边间隙 2~4mm），续流二极管紧贴芯片开关侧，电感紧接其后；开关节点（SW）周围留干净，丝印标签朝空区一侧放。
3. **元件外接盒别重叠、留好焊间隙**：任意两颗零件的 `sizeMm` 外接盒不能重叠，边缘到边缘间隙建议 ≥2.5mm（最密也不要小于 2.0mm），给烙铁/热风枪、焊盘和位号丝印留位置。`labelSide` 只能选 `top` 或 `bottom`，`labelOffsetMm` 别把丝印字推进邻居窄缝或焊盘上。
4. **极性与朝向一致、分类归位**：同类极性件（电解电容、二极管、LED、端子）极性脚朝向尽量一致，方便贴片和目检；指示灯限流电阻和 LED 放在安静的次要位置（如靠下边缘空区，远离续流二极管和开关节点），LED 靠近板边可见但别挡端子接线。
5. **铝电解远离热源**：输入/输出铝电解电容怕热，放在上游或下游冷侧，与芯片散热区（如 TO-263 背板正上方及周围）保持 ≥5mm 盒边距离，别放在散热背板正上方或紧贴芯片热区。
6. **包络紧凑匀称、整板给插拔侧留板外空间**：区块内零件群的总外接包络控制在功能需要的紧凑尺寸，顶层 `sizeMm` 填包络尺寸加少量余量（它是“区块参考宽×高”的参考值）。摆到整板里时，用区块实例/槽位的 `originMm` 把接口开口那侧对准整板对应板边，并在连线表里给插拔方向留出板外空间（不要把接口开口朝向另一块卡槽或板中心），再用 `validate_wiring_table` 的 `layoutChecks` 复核净空。注意自动板框只按焊盘/外框加 `boardMarginMm` 外扩矩形，**不会自动放 M3 安装孔**，需要固定孔时请人工核对补孔。

## 5. `internalNets` 内部网络

```json
{ "name": "IN_NODE", "pins": ["U.3", "CIN.1"] }
```

- 同一组里的脚在电气上连在一起。展开后，只要组里任意一脚被外部网络引用，**整组其余的脚都会自动并进该外部网络**。
- **同一个脚不能出现在两个不同的 `internalNets` 里**，否则形状校验直接报错。
- 没有被 `internalNets` 收纳、但出现在某个 `port.pins` 里的脚，会按端口归为一组（比如 GND 端口的所有地脚自然是一组）。

## 6. `ports` 对外端口

```json
{ "name": "VIN", "type": "power", "direction": "in", "voltage": 5, "maxCurrentA": 0.5, "net": "IN_NODE" }
{ "name": "GND", "type": "power", "direction": "bidirectional", "voltage": 0, "maxCurrentA": 0.5, "pins": ["U.1", "CIN.2", "COUT.2"] }
```

- `name`：端口名（唯一，不能含点号或空格）。
- `pins`：直接列出该端口包含的引脚，格式 `零件ref.脚号`。
- `net`：填写某个 `internalNets` 的 `name`，自动取该内部网络的全部脚。
- `pins` 和 `net` **至少填一个，两个都填时取并集**。引用的零件必须存在、脚号不能超过 `pinCount`，否则报错。
- `type`：可选，`power`/`signal`/`i2c`/`spi`/`uart`/`gpio`/`analog`/`pwm`/`other`。
  - **当 `type` 明确写 `"power"` 时，必须同时填 `voltage`（电压数值）和 `maxCurrentA`（正数，最大电流安培）**，否则形状校验不通过、进 `invalidFiles`。
- `direction`：可选，`in`/`out`/`bidirectional`。
- `voltageRangeV`（可选，`[min, max]` 两个有限数字且 `min < max`）：该电源端口的**建议工作电压窗口**（单位伏特）。`direction:"in"` 时是输入建议窗口（喂给它的电压最好落在这个范围），`direction:"out"` 时是输出范围。填了之后校验时会自动核算“输入是否超出建议窗口”（见第 12 节）。填成 `[16, 8]` 这种下限不小于上限的会被形状校验拒绝。

多个端口映射同一组内部网络时：第一个端口名写进器件的信号表，后面的同名等效端口会自动做**别名**（alias，就是另一个名字也能查到同一批脚），用别名引用同样有效。

## 7. 连线表怎么用（`blocks` + `nets`）

在普通连线表 JSON 里增加 `blocks` 数组即可：

- `slots` 放普通卡槽（排母），`blocks` 放电路区块实例。两者至少有一个非空，且 id 不能重名、不能含点号。
- `blocks` 每项：`{ "id": "电源1", "pack": "ldo-5v-to-3v3", "originMm": [20, 20] }`（`originMm` 可选，指定摆放位置）。此外还支持可选的 `omitGroups`（整组省掉白名单支路）和 `partShiftMm`（微调内部零件位置），完整用法见第 11 节。
- `nets` 支持数组 `[{ "name": "3V3", "pins": [...] }]`，也支持对象简写 `{ "3V3": [...] }`；展开后统一变成数组。
- `nets.pins` 里可以写：
  - `区块实例id.端口名`（推荐，如 `电源1.OUT_3V3`，会自动带上该节点所有内部零件脚）；
  - `区块实例id.零件ref.脚号`（三段式精确脚，如 `电源1.CIN.2`，适合指定不属于任何端口的内部脚）；
  - 普通卡槽引用（如 `主控.3V3`）。
- 位号自动分配：按零件 `ref` 首字母决定前缀（`R/C/U/L/D/Q/Y/J` 用该字母，其余用 `U`），自动递增并避开卡槽位号，不用手填。
- 内部互连（没有任何外部网络引用的内部组，且脚数 ≥ 2）会自动生成 `NINT_<哈希>_<序号>` 形式的内部网络，在原理图上标同名网络并转 PCB 连通。
- **防短路**：同一个电气节点（内部组）如果被两个不同名字的外部网络同时引用（比如把 `5V` 和 `3V3` 都接上去），展开会直接报错拒绝合并。
- **未实测安全门**：只要区块未实测（非 L2/L3 或 `lcscVerified: false`），生成的虚拟卡槽包 `pinoutVerified` 就是 `false`，丝印会印提醒字。此时必须显式设置 `options.allowUnverifiedPinout: true` 才能过现有连线表校验（materialize 不会偷偷帮你改成 `true`）。

## 8. 现有草稿与示例的重要说明

- `block-packs/_draft/ldo-5v-to-3v3.draft.json`：`lcsc` 全部是 `"TODO_FILL_REAL_LCSC"` 占位；U 的脚 1/2/3 定义（哪个脚是输入、哪个是输出、哪个是地）**只是常见 SOT-23 LDO 的占位写法，脚号待查真实器件后核对**，不能直接下单。
- `block-packs/_draft/esp32s3-min-system.draft.json`：只是“核心模组 + 两个电源去耦电容”的结构示例。模组 `pinCount` 和端口/内部网络的脚号**全是未核实的占位值**，模组的真实引脚定义要查具体模组手册后再填，不能直接下单。
- `examples/block-psu-skeleton.example.json`：演示 `blocks` + `nets` 写法的骨架示例，里面引用的 `ldo-5v-to-3v3` 和 `esp32s3-min-system` 目前只有 `_draft/` 草稿，且 **lcsc 还没填真实编号、脚号未核，不能直接拿去建板下单**。要正式使用前，把草稿核对后改名为 `.json` 放到 `block-packs/` 顶层（或自建正式目录），并填好真实立创编号与脚号。

## 9. `designGuide`：给 AI 看的“原理与变通说明书”

复用电路区块不是把整块板的零件和坐标死板照抄。`designGuide` 用白话写清楚“这块电路为什么这样接、哪些能动、哪些动了会烧板”，让智能体懂原理后再动手。`list_block_packs` 返回的每个区块条目里会带 `designGuide`（没有则为 `null`），`materializeBlockPlan`（展开）返回的 `blockSummary` 每项也会原样带出。

字段约定（全部可选，但一旦填写就必须符合类型，`validateBlockPackShape` 会逐项检查）：

| 字段 | 类型 | 写什么 |
| --- | --- | --- |
| `summary` | 字符串 | 一句话说清这块电路干什么、核心拓扑（电路结构骨架，比如 Buck 降压、LDO 线性稳压） |
| `principle` | 字符串 | 白话工作原理：电怎么流、电压怎么稳住、关键节点（如开关电源的 SW 开关节点）是什么。术语第一次出现紧跟一句白话解释 |
| `partsWhy` | 普通对象 | key 必须是 `parts` 里真实存在的零件 `ref`，value 为字符串：这个零件为什么存在、删了会怎样。不许写 `parts` 里没有的 ref |
| `nonNegotiable` | 字符串数组 | 绝不能省或不能乱动的底线及原因：比如续流二极管型号底线、高频旁路电容位置、反馈回路、输入耐压与降额（不跑满极限留余量） |
| `flexibleNotes` | 字符串数组 | 可以怎么按需求灵活变通：省哪条支路、输入电压/电流余量、热耗估算公式、微调位置的注意点 |
| `adaptScenarios` | 数组 | 超出现成区块参数时的派生改型思路。每项必须是 `{ "scenario": "场景描述", "approach": "按原理怎么改" }` 两个字符串字段的普通对象 |
| `layoutLogic` | 字符串 | 为什么这么摆（功率回路短、输入电容近芯片、接口朝外留走廊、噪声远离反馈），微调布局时要守住什么 |
| `mixNotes` | 字符串 | 和其它电路/开发板插排混拼时的共地、电源对顶（两个电源互相倒灌）、电流预算注意点 |

## 10. `removableGroups`：允许整组省掉的支路白名单

`removableGroups` 声明“哪些功能支路可以像拆积木一样整组拿掉而不伤主电路”，结构如下：

```json
{
  "removableGroups": {
    "led-indicator": {
      "parts": ["R1", "DLED"],
      "why": "不用电源指示灯时可整组省掉，不影响主输出电压"
    }
  }
}
```

声明与校验红线：

- 顶层 `removableGroups` 必须是普通对象；组名 key 必须是非空字符串，**不能含空格或点号**。
- 每组的 `parts` 必须是**非空字符串数组**，引用的零件 `ref` 必须在 `parts` 里真实存在，同一组内 ref 不能重复；`why` 可选，填了必须是字符串（写明省了为什么不碍事）。
- **只能放可独立省去的功能支路**（如指示灯、附加 USB 口、额外风扇接口等）。**功率回路主件别放进去**（芯片 U、电感 L1、续流二极管 DFW、输入电容 CIN/CIN_HF、输出电容 COUT、反馈取样网络等），这些一旦拆掉电路就失去稳压或烧毁。
- **引擎静态安全红线**：形状校验时会模拟“单独删掉这一组的 `parts`”，只要任意一个端口（`port.pins` 与 `port.net` 对应内部网络 pins 的并集）剩余引脚数为 0（被删空），`validateBlockPackShape` 就会报错拒绝加载（提示“该可裁剪组会把端口 X 的引脚删空，不允许声明”）。这条红线是防止白名单里混进供电主干。

## 11. 区块实例的按需裁剪与微调：`omitGroups` 与 `partShiftMm`

在连线表的 `blocks[i]`（区块实例）上，除了 `id`、`pack`、`originMm`、`rotation`，还可以写两个可选字段：

```json
{
  "blocks": [
    {
      "id": "电源1",
      "pack": "lm2596-5v-buck-charger",
      "originMm": [20, 20],
      "omitGroups": ["led-indicator"],
      "partShiftMm": { "JUSB": [0, -2] }
    }
  ]
}
```

- `omitGroups`：`string[]`，要整组省掉的功能组名列表，只能填该区块包 `removableGroups` 里声明过的 key。
  - 不是数组、或数组元素不是字符串 → 报错。
  - 组名不在白名单里（例如想删 `power-loop`、或者随便编个名字想删掉芯片/电感/续流二极管/输入电容等功率主件）→ 报错，`errors` 里会列出**可用组名及各组的 `why`**，并提示功率回路主件不允许裁剪。
  - 生效后，被省零件不会出现在展开后的 `instances`、`designators`（位号表）、`pinMap`、内部网络和外部展开网络里；含被省零件脚的内部网络 pin 会被剔除，剔完为空的网络整条丢弃，所以不会留下悬空网络。例如省掉 `usb-port`（只含 `JUSB`）后，只有 `JUSB.2`/`JUSB.3` 的 `USB_DCP_NODE` 会整条自动消失。
- `partShiftMm`：普通对象 `{ "<零件ref>": [dx, dy] }`，把该零件在区块包内的摆放位置在原有相对偏移 `offsetMm` 基础上平移 `[dx, dy]` **毫米（mm）**（原来没写 `offsetMm` 时，以区块包原始序号算出的默认网格坐标为基准，裁剪其它零件不会让基准跳动）。
  - `[dx, dy]` 必须是两个有限数字，且 **单轴绝对值上限 20（即 `-20 <= dx <= 20`、`-20 <= dy <= 20`）**，防止零件乱移飞出板外；超界、非数字或数组长度不对都会报错。
  - ref 不存在 → 报错并列出可用零件 ref；ref 已经被 `omitGroups` 省掉 → 报错提示矛盾（“已省掉的零件不能再位移”）。
  - **只改坐标，不改电气连线**：展开后的 `plan.nets` 与不位移时完全一致。
  - 位移后 `validate_wiring_table` / `build_carrier_pcb` 会自动经过端口净空与重叠几何检查（如接口正前方插拔走廊被挡 `PORT_FRONT_BLOCKED` 等），结果只产生 `layoutChecks` / `warnings` 提醒，**不改 `ok`**（不阻断校验通过）。
- 裁剪/位移后的结果回执：`materializeBlockPlan` 返回的 `blockSummary[i]` 除了原有的 `blockId`、`pack`、`partsCount`（此时等于裁剪后剩余零件数）、`designators` 等字段外，还包含：
  - `designGuide`：区块包的原理说明书（没有则 `null`）；
  - `removableGroups`：区块包的完整可裁剪组白名单（没有则 `null`），方便下一轮继续决策；
  - `appliedOmitGroups`：本次实际生效的省略组名数组（无则 `[]`）；
  - `appliedPartShiftMm`：本次实际生效的位移对象（如 `{ "JUSB": [0, -2] }`，无则 `{}`）。

### 超出区块能力时的派生改型流程（不要硬改或乱删）

当需求超出现成区块的电压、电流或接口能力（比如固定 5V 的 LM2596S-5.0 想输出 3.3V、要 5A 持续大电流、想把 USB-A 换 USB-C）：

1. **先读 `designGuide.adaptScenarios`**：按里面写的电路原理思路改电路结构（例如换对应电压型号芯片或加外部反馈分压电阻、换高电流 Buck 拓扑、USB-C 加 CC 脚 5.1kΩ 下拉电阻），而不是硬拉 FB 脚或在固定电压版上乱加电阻。
2. **新建派生区块包 JSON**：复制原包结构后改型号、零件、`internalNets`、`ports`，放到一个**自定义目录**（不要直接改坏内置包）。
3. **加载**：调用 MCP 工具（如 `list_block_packs`、`validate_wiring_table`、`build_carrier_pcb`）时传 `blockPacksDirs: ["你的目录路径"]`（命令行对应 `--block-packs-dir`），代码里对应 `loadBlockPacks(extraDirs)` 的数组参数。
4. **核实真实器件**：所有新增或替换零件的 LCSC（立创商城元器件编号）和封装脚序都必须重新在真实器件库核对，绝不编造。
5. **保持 L0 标注**：新派生的区块包 `verifiedLevel` 保持 `"L0-reference"`，`unverifiedNote` 保持参考图未实测提醒；连线表校验时若需要放行未实测区块，向用户说明风险后再开 `options.allowUnverifiedPinout: true`。

## 12. 电气自动核算：把说明书里的文字警告变成校验时自动算出的提醒

以前“电压接错、电流超预算、输入超出建议窗口、线性稳压器发热”这些警告只写在 `designGuide` 的文字里，要靠人读。现在只要区块包端口声明了 `voltage` / `maxCurrentA` / `voltageRangeV`，顶层声明了 `thermalModel`，`validate_wiring_table`（以及 `build_carrier_pcb` 内部校验）就会**按连线表实际接法自动算一遍**，结果放进返回值的 `warnings` 和新数组 `electricalChecks`。

**铁律：只提醒、不阻断。** 电气核算结果绝不改变 `ok`，也绝不往 `errors` 里写任何东西；核算模块内部有 try/catch 兜底，就算它自己崩溃也不会让校验失败。想关掉这组提醒，在连线表里写 `options.electricalCheck: false` 即可。

`electricalChecks` 每一项结构固定为：

```json
{ "code": "THERMAL_DISSIPATION", "severity": "warn", "net": null, "message": "……白话提醒……", "hint": "……建议怎么办……", "slotId": "稳压1" }
```

- `code`：下面 4 个之一；`severity` 永远是 `"warn"`；`net` 是相关网络名（与网络无关的提醒为 `null`）；`message` / `hint` 都是中文白话；`slotId` 是相关槽位/区块实例 id（与具体槽位无关时省略该字段）。同一 `code` 最多报 5 条，避免刷屏。

| code | 什么时候报 | 怎么算 |
| --- | --- | --- |
| `VOLTAGE_MISMATCH` | 电压不匹配 | ① 同一网络上两个 `type:"power"` 端口（都声明了 `voltage` 且都不是 0）电压不同 → “两个电源口接到一起会互相顶牛”；② 网络名解析出电压 X（如 `3V3`、`5V`、`12V`）但某端口声明 Y ≠ X → “网络名写着 X，端口声明 Y，确认没接错”；③ 网络名是 `GND`/`地`/`0V` 而某端口电压 ≠ 0 → “把带电压的电源口接进了地线” |
| `CURRENT_BUDGET_EXCEEDED` | 电流超预算 | 同一网络里**恰好一个** `direction:"out"` 电源端口（已声明 `maxCurrentA`）当电源，把同网络所有 `direction:"in"` 电源端口的 `maxCurrentA` 相加；超过电源端口就报。有多个电源口时不报（可能并联，不乱报） |
| `INPUT_WINDOW_EXCEEDED` | 输入超出建议窗口 | 对带 `voltageRangeV` 的 `direction:"in"` 端口，取同网络电源端口（`out` 端口的 `voltage`）作为输入电压；没有电源端口就用网络名解析出的电压。超出 `[min, max]` 就报。例如 5V 喂 AMS1117（窗口 4.5~12）属正常不报 |
| `THERMAL_DISSIPATION` | 线性稳压器发热 | 对 `thermalModel.kind === "linear"` 的区块：`Vin` 取其 `in` 端口所在网络的电源电压（没有电源端口就用该 `in` 端口自身 `voltage`），`Vout` 取其 `out` 端口 `voltage`，`I` 取其 `out` 端口 `maxCurrentA`；`P = (Vin − Vout) × I`，若 `P > maxDissipationW` 就报，文案含完整算式和数字，hint 给出降额电流（`maxDissipationW / (Vin − Vout)`，保留 2 位小数）、加强铺铜、改用开关降压三条建议。`Vin ≤ Vout` 时不报 |

几点说明：

- **卡槽包一侧只靠网络名提示**：普通插排卡槽包（`packs/` 目录）不声明电压/电流，所以卡槽引脚解析不到端口，只参与“网络名 vs 区块端口”的比较。只有电路区块（展开成虚拟卡槽包时带 `blockPorts` / `blockThermal` 透传字段）才提供端口声明。
- `thermalModel.kind === "switching"`（开关电源）的 `efficiency` 目前只作为信息透传（`blockSummary[i].thermalModel`），不参与发热计算——开关电源不是靠“吃掉压差”稳压，不能用同一个公式算。
- `maxDissipationW` 是**估算口径**：按该封装在普通铺铜、自然散热下能稳妥散掉的最大瓦数填（例如 AMS1117 的 SOT-223 小封装普通铺铜约 0.8W），实际铺铜面积更大或加了散热焊盘/开窗上锡时可按实际情况调整这个数。
- 网络名解析电压的规则：`GND`/`地`/`0V` → 0；`3V3`/`5V0` 这类 `数字V数字` 短写 → 小数；`3.3V`、`12V`、`24V` 这类 `数字V` → 对应数值（大小写不敏感，前面不能紧跟数字）。解析不到（如 `SIG_A`、`VCC`）就不做网络名提示。
