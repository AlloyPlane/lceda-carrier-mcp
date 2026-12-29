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

多个端口映射同一组内部网络时：第一个端口名写进器件的信号表，后面的同名等效端口会自动做**别名**（alias，就是另一个名字也能查到同一批脚），用别名引用同样有效。

## 7. 连线表怎么用（`blocks` + `nets`）

在普通连线表 JSON 里增加 `blocks` 数组即可：

- `slots` 放普通卡槽（排母），`blocks` 放电路区块实例。两者至少有一个非空，且 id 不能重名、不能含点号。
- `blocks` 每项：`{ "id": "电源1", "pack": "ldo-5v-to-3v3", "originMm": [20, 20] }`（`originMm` 可选，指定摆放位置）。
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
