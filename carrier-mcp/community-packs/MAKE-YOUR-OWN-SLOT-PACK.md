# 大白话教程：自己造一个复用模块包（卡槽包）

> 面向：手里有一块新模块（传感器、电机驱动、音频板、自定义排母座子……），想把它做成**一个 JSON 文件**发给别人，别人拿过去就能在嘉立创 EDA 专业版里一键摆出插座、连上原理图、画出占地框。
>
> 本文所有字段、默认值、校验规则都已对着本仓库代码（`lib/packs.mjs`、`lib/wiring.mjs`、`lib/edaScripts.mjs`）逐条核实过，不是猜的。

---

## 0. 先搞懂：模块包是个啥？

**比喻：模块包就像给模块定制的一张“插座模具卡”。**

- 模块本体相当于饼干，卡槽包相当于饼干模具：模具上写清了“用几只脚的排母来插（`lcsc`）、一共几个孔（`pinCount`）、第 1 个孔到第 N 个孔分别叫什么名（`pinMap`）、这块饼干本体占多大地方、排针在饼干的偏上还是偏下（`sizeMm` + `bodyOutlineMm`）”。
- 模具**不包含饼干电路本身**（不把模块内部的电阻电容画进你的底板），只负责在底板上放**插它的排母/端子**，并把每个脚引到你要的网络名（如 `3V3`、`GND`、`SDA`）。

**最小能跑的例子**（这就是一块 4 脚 I2C 模块的完整可用包，存成 `my-i2c-4p.json` 就能用）：

```json
{
  "id": "my-i2c-4p",
  "name": "我的 4P I2C 模块排母座",
  "pinoutVerified": true,
  "mechanicsVerified": true,
  "pinoutNote": "已对着模块正面丝印照片逐脚核对：从左到右 GND VCC SDA SCL",
  "mechanicsNote": "卡尺实测排母间距 2.54mm，共 4 孔",
  "silkTitle": "MY-I2C",
  "mechanical": { "pitchMm": 2.54, "rows": 1, "type": "排母 2.54mm 1×4 单排" },
  "instances": [
    {
      "subKey": "MAIN",
      "label": "4P 排母",
      "lcsc": "C2718488",
      "footprintName": "HDR-F_2.54_1x4P",
      "pinCount": 4,
      "pinPitchMm": 2.54,
      "sizeMm": [14, 6],
      "relCenterMm": [7, 5],
      "labelSide": "bottom",
      "padLayoutNote": "脚号 pad 1 在左（方形焊盘），从左到右 1..4",
      "pinMap": { "1": "GND", "2": "VCC", "3": "SDA", "4": "SCL" }
    }
  ]
}
```

---

## 1. 怎么让工具加载你做的包？

三种方式，任选一个（白话解释：**工具内置 `packs/` 目录先加载，你指定的目录后加载；遇到同一个 `id`，后加载的把你的包顶掉内置的**）：

1. **调 MCP 工具时传 `packsDirs` 参数**（最常用，精准指定本次用哪个文件夹）：
   - `list_slot_packs` / `validate_carrier_plan` / `build_carrier_pcb` 都支持传 `"packsDirs": ["D:/我的模块包"]`。
   - 注意：`packsDirs` 是**工具调用参数或命令行参数**，写进 `plan.json`（连线表）里是不生效的。
2. **命令行 CLI 加 `--packs-dir <目录>`**：
   ```bash
   node carrier-mcp/cli.mjs validate --plan my-plan.json --packs-dir "D:/我的模块包"
   ```
   可以传多次 `--packs-dir` 加载多个目录。
3. **设环境变量 `LCEDA_PACKS_DIR`**：适合长期放你自己的私有模块库，MCP 启动时自动带上。Windows 路径写法示例：`LCEDA_PACKS_DIR=D:\我的模块包`。

**发给别人时**：对方根本不需要改你仓库的源码，只要解压你的文件夹，然后让 AI 调用工具时带上 `packsDirs: ["解压出来的文件夹路径"]` 就行。连 `list_slot_packs` 也会把它的针脚表列出来给 AI 看。

---

## 2. 从零造一个新包：按这 5 步走

1. **抄模板**：复制 `community-packs/pack-template.json.txt`，另存为 `<你的id>.json`（注意后缀必须是 `.json`，`.json.txt` 不会被扫描加载）。把里面所有 `_comment` 开头的说明字段在定稿前删掉（工具虽然会忽略它们，但留着文件乱）。
2. **定排母/端子型号（`lcsc`、`pinCount`）**：
   - `lcsc` 是立创商城元器件编号（相当于器件在立创库里身份证号），工具优先拿它去嘉立创系统库找真实封装和符号。找不到时再用 `deviceUuid` 兜底。
   - 下方第 4 节有**本次已在嘉立创 EDA 里实测过脚数的排母编号表**，直接查表抄最稳；表里没有的去立创商城搜“排母 2.54 1xNP 直针”，点开商品页看封装与脚数。
3. **填针序 `pinMap`**（最重要，详见第 3.1 节）：先拍一张模块排针那一面**高清、正对丝印**的照片，从左到右把丝印抄下来，再确认 pad 1 落在哪一端。
4. **量尺寸填框（`sizeMm`、`bodyOutlineMm`）**：
   - `sizeMm` 写的是**插座器件本身**（排母塑料体）的占位宽高，例如单排 8P 排母约 `[24, 6]`mm；布局器用它算槽位中心、防重叠和画板框。
   - `bodyOutlineMm` 写的是**整个模块板子本体**的宽高（卡尺量，没量过就先别写，见第 4 节双框说明）。
5. **如实勾选核实状态**：`pinoutVerified`（针序核对过没）、`mechanicsVerified`（孔数/脚距核对过没）。核对过才写 `true`，没核对就写 `false` 并写清 `pinoutNote` 原因（详见第 5 节开关对比）。

---

## 3. 最容易踩坑的 6 个真实案例（每条配为什么 + 怎么改）

### 3.1 `pinMap` 的键是“焊盘号”，而且 pad 1 在左；顺序反了就整体倒过来

**规矩**：`pinMap` 的键必须是字符串 `"1"`、`"2"`……`"N"`，表示 **PCB 封装上的焊盘号**，不是随便排的序号。本仓库在用的 `HDR-TH` / `HDR-F` 系列 2.54mm 排母封装，实测 **1 号焊盘（方形焊盘）在最左边（x 最小那一端）**，从左到右依次是 1、2、3……N。

**真实事件**：做二合一音频模块（ICS43434 麦克风 + MAX98357 功放）时，模块正面丝印从左到右印着 `VCC GND LRCLK BCLK DIN WS SCK SD`，但装机方向要求 **SD 在最左边**（左边第 1 脚是 SD，右边最后 1 脚是 VCC），跟正面丝印从左往右读刚好相反。

**怎么改（控制变量对比，只差键值映射）**：

- 如果装好后**从左往右**依次是 `VCC GND LRCLK BCLK DIN WS SCK SD`（8 脚）：
  ```json
  "pinMap": { "1": "VCC", "2": "GND", "3": "LRCLK", "4": "BCLK", "5": "DIN", "6": "WS", "7": "SCK", "8": "SD" }
  ```
- 如果要求 **SD 在左**，装好后从左往右变成 `SD SCK WS DIN BCLK LRCLK GND VCC`（即把上面的值数组整个 reverse 倒过来）：
  ```json
  "pinMap": { "1": "SD", "2": "SCK", "3": "WS", "4": "DIN", "5": "BCLK", "6": "LRCLK", "7": "GND", "8": "VCC" }
  ```
  （这个包就在仓库里：`packs/audio-ics43434-max98357-10p.json`，文件名里的 `10p` 是历史早期暂定 10P 留下的 id，**id 一旦被人引用就不要随便改名**，内容已是正确的 8P `pinCount: 8`。）

**自检笨办法**：生成 PCB 后放大截图，肉眼从左往右读排母上方/下方的脚名小字，是不是跟你想要的左→右顺序一模一样。不要只看 JSON 觉得差不多——在嘉立创里实测确认 8 个脚从左到右 `SD SCK WS DIN BCLK LRCLK GND VCC` 花了不到 1 分钟，比焊错一块板划算得多。

### 3.2 `lcsc` 编号针数必须和 `pinCount` 一致

**真实事件**：二合一模块最早按猜测填了“暂定 10P”排母（`C56435384`），后来实拍针脚发现只有 8 个，就必须把 `lcsc` 换成 8P 排母编号 `C2833314`，同时把 `pinCount` 改成 `8`、`footprintName` 改成 8P 封装名。**只改 `pinMap` 不改 `lcsc` 是不行的**，因为生成时工具会检查原理图符号引脚数是否等于 `pinCount`，不等直接报错中止；而且改针数后需要重新生成工程替换真实封装，不是改根丝印线就能变的。

**已在嘉立创 EDA 实测脚数通过的常用插座编号对照表**：

| 用途 | `lcsc` | 参考 `deviceUuid`（可填可不填） | 封装名（参考） | 脚距 pitchMm | 首尾脚跨距 mm = (N-1)×pitch |
|---|---|---|---|---|---|
| 2.54mm 1×4P 直插排母 | `C2718488` | — | `HDR-F_2.54_1x4P` | 2.54 | 7.62 |
| 2.54mm 1×6P 直插排母 | `C40877` | `ab1895ae0bab4bdab903edaafc647c59` | `HDR-TH_6P-P2.54-V-F` | 2.54 | 12.7 |
| 2.54mm 1×8P 直插排母 | `C2833314` | `0e38e28db54642f09a548036253a4f8e` | `HDR-TH_8P-P2.54-V-F` | 2.54 | 17.78 |
| 2.54mm 1×10P 直插排母 | `C56435384` | `66c1ec3293bf4baa860ae598ce3a7cbf` | `HDR-TH_10P-P2.54-V-F` | 2.54 | 22.86 |
| 2.54mm 1×22P 直插排母 | `C56435446` | `bf11668af1944ff2a5dc0d239580fe12` | `HDR-TH_22P-P2.54-V-F` | 2.54 | 53.34 |
| 5.08mm 2×4P 插拔式接线端子 | `C2975001` | — | `KF2EDGKVCH-5.08-2*4P` | 5.08 | —（双排端子，`sizeMm` 按端子盒尺寸写） |

> 注：`deviceUuid` 只是 `lcsc` 查不到时的兜底 uuid，填表时可以不写这一列（JSON 里省略 `deviceUuid` 字段即可），只写 `lcsc` 就能找到器件。

### 3.3 `pinCount` 必须等于 `pinMap` 键的个数

`pinMap` 写了 8 个键，`pinCount` 就必须是 `8`；少写一个键或写多一个，整包会被判进 `invalidPackFiles`（无效包文件清单），`list_slot_packs` 里根本看不到它。想检查自己的包有没有被拒，看工具返回的 `invalidPackFiles` 数组是不是空的。

### 3.4 中文字用默认“宋体”，别把 `font` 改成 `"default"`

**真实事件**：EDA 的默认英文字体 `"default"` 里没有中文字形，把含中文的丝印指定成 `default` 会缺字或显示异常。代码里只有卡槽大标题 `silkTitle` 用 `"default"` 字体，所以**`silkTitle` 请写英文/型号名**（如 `"MPU6050"`、`"ICS43434+MAX98357"`）。要印中文说明（如 `针序待核`、`外形24.5x13.6mm`），交给走 `"宋体"` 的 `silkUnverifiedNote` 和 `extraSilkTexts`（它的默认 `font` 就是 `"宋体"`，你不用写 `font` 字段也不会错）。

### 3.5 位置偏移的正负方向别记混（一张表记牢）

同样写“上下偏移”，代码里两组字段方向**正好相反**，这是最容易写反的地方：

| 字段 | 正数（+）往哪走 | 负数（-）往哪走 | 相对谁算 |
|---|---|---|---|
| `bodyOutlineMm.offsetMm[1]` | **向上** | **向下** | 该实例焊盘排中心 |
| `extraSilkTexts[].dyMm` | **向上** | **向下** | 该实例焊盘排中心 |
| `titleExtraGapMm` | **向下**（朝焊盘方向推） | **向上**（远离焊盘拉） | 大标题默认位置 |
| `unverifiedNoteExtraOffsetMm` | **向下** | **向上** | “针序待核”提示默认位置 |

**最小例子**：焊盘排中心记作高度 0mm，想让一行字印在焊盘上方 10mm，写 `"dyMm": 10`；想让外形框包住焊盘上方为主的区域、且框中心在焊盘上方 4.8mm，写 `"offsetMm": [0, 4.8]`。

### 3.6 多排排母只在一侧写 `bodyOutlineMm`，别两排都写同一个大框

**真实事件**：ESP32-S3 DevKitC-1 是上下两只 22P 排母（`subKey` 分别为 `A`、`B`，`relCenterMm` 分别是 `[29, 5]` 和 `[29, 27.86]`，两排中心距 22.86mm，每只排母封装盒 `sizeMm` 是 `[58, 6]`）。
如果只把两只排母当整体画一个外框，就要以 **A 排中心**为基准算中心偏移：
- 两排整体高度 = `22.86 + 6 = 28.86mm`，中心在 A 排与 B 排正中间，即 A 排中心**往下 11.43mm** → `offsetMm[1] = -11.43`。
- 本体宽 58mm，但用户要求往 **3V3 一侧（A 排 21/22 脚所在的右端）再外延 10mm 给蓝牙天线留空**，总宽变 `58 + 10 = 68mm`。左边缘不动、右边缘多出 10mm，框中心就比原来右移 5mm → `offsetMm[0] = 5`。
- 于是 `A` 实例写：
  ```json
  "bodyOutlineMm": { "sizeMm": [68, 28.86], "offsetMm": [5, -11.43] }
  ```
  `B` 实例写 `"bodyOutlineMm": null`（或者干脆不写这个键）。如果 B 也写同一个框，画出来就会叠两层线，EDA 里修改删除都很麻烦。

---

## 4. 双框（外形线 + 警戒线）与 mm 标注怎么调？

### 4.1 双框规则

- 填了 `bodyOutlineMm` 后，工具自动在同一个中心画两个矩形框（画在顶层丝印层 layer 3）：
  - **细框（外形线）**：大小 = `bodyOutlineMm.sizeMm`，线宽固定 6 mil。
  - **粗框（警戒线）**：大小 = 宽和高各加 `2 × guardMarginMm`，线宽固定 12 mil。`guardMarginMm` 在连线表 `options.guardMarginMm` 里设，**默认 1.5mm**。
- **领域范围**就是粗框里面的区域：插模块时提醒相邻模块别伸进来。所以两个相邻模块摆位时，光让细框不挨着还不够，**让两者的粗框也别重叠，最好粗框之间再留 5mm 以上手指捏模块的空间**。

### 4.2 控制变量对比：`guardMarginMm` 改与不改差在哪

保持同一个 `bodyOutlineMm: { "sizeMm": [24.5, 13.6], "offsetMm": [0, 4.8] }` 不变：

| `options.guardMarginMm` | 细框尺寸 | 粗框（警戒线）尺寸 | 效果 |
|---|---|---|---|
| `1.5`（不写时的默认） | 24.5 × 13.6 | **27.5 × 16.6** | 粗框比细框四边各宽出一圈 1.5mm 余量 |
| `0` | 24.5 × 13.6 | **不画粗框** | 只剩细框，没有领域外扩提醒 |

### 4.3 想印 mm 尺寸说明：用 `extraSilkTexts`

完整可抄写法（方向：正数向上；字号 `fontSize` 和线宽 `lineWidth` 单位是 **mil**（千分之一英寸，80mil≈2mm 字高））：

```json
{
  "labelSide": "bottom",
  "labelOffsetMm": 7.5,
  "titleExtraGapMm": 0.6,
  "bodyOutlineMm": { "sizeMm": [24.5, 13.6], "offsetMm": [0, 4.8] },
  "extraSilkTexts": [
    { "text": "外形24.5x13.6mm", "dxMm": 0, "dyMm": 8.0, "fontSize": 68, "lineWidth": 8 },
    { "text": "领域27.5x16.6mm", "dxMm": 0, "dyMm": 16.4, "fontSize": 72, "lineWidth": 8 },
    { "text": "8P P2.54 跨17.78mm", "dxMm": 0, "dyMm": 20.4, "fontSize": 72, "lineWidth": 8 }
  ]
}
```

注意上面文字里写了 `领域27.5x16.6mm`，前提就是 `guardMarginMm` 保持默认 `1.5`。如果你把 `guardMarginMm` 改成了别的数，`extraSilkTexts` 里的文字不会自动跟着算，需要你自己手动把数字改一致（代码只负责画框，不会解析你的文字去改数）。

---

## 5. 核实开关（`pinoutVerified` / `mechanicsVerified`）控制变量对比

这两个布尔值是**保护别人别照错图纸打板的保险丝**，不是摆设：

| 包里的写法 | 别人直接跑 `validate` / `build`（不开特殊开关） | 别人显式打开对应放行开关后 | PCB 丝印上的表现 |
|---|---|---|---|
| `"pinoutVerified": true`（且 `pinMap` 格式合法） | **通过**针序检查 | 同样通过 | 印正常引脚名，不印“针序待核” |
| `"pinoutVerified": false` | **被拦截**，报错并提示看 `pinoutNote` | 连线表 `options` 里加 `"allowUnverifiedPinout": true` 才放行 | 额外印出 `silkUnverifiedNote`（默认“针序待核”，用宋体） |
| `"mechanicsVerified": false` | **被拦截**（孔数/脚距未核实） | 连线表 `options` 里加 `"allowProvisionalMechanics": true` 才放行 | 正常出封装，但校验结果里带提醒 |

**真实建议**：如果你只是网上找了张别人的接线图、还没拿实物排针一根根对过，就写 `"pinoutVerified": false` 并在 `pinoutNote` 里写清“来源是 XX 链接，未对实物照片核实”。别人下载后想先试画板子，他自己会开 `allowUnverifiedPinout`；等你自己实物核对通过了，再把 `pinoutVerified` 改成 `true` 升一版 `packVersion`（版本号）发新版。

另外还有个第三组字段 `verifiedLevel`（实测等级：`L0-reference` 参考级 / `L1-simulated` 仿真级 / `L2-board-tested` 真打板实测 / `L3-pilot-batch` 小批量一致）：不填的话工具会一律推导成 `L0-reference`（因为插座针序核实不等于整块电路打板实测过）。只有你真打板焊好测过，才填 `L2-board-tested` 并附 `testEvidence` 测试证据对象，否则会因缺 `testEvidence` 判整包无效。

---

## 6. 做完后怎么自检 + 怎么连线用它

### 6.1 离线自检（不开嘉立创，10 秒出结果）

1. 确认文件名以 `.json` 结尾，放在你自己的文件夹（比如 `D:\我的包`）里，别混在工具内置 `packs/` 里改源码。
2. 写一个最小连线表 `my-test-plan.json` 引用它（`pack` 填你的包 `id`）：

```json
{
  "projectName": "TestMyPack",
  "slots": [
    { "id": "S1", "pack": "my-i2c-4p", "originMm": [20, 20] }
  ],
  "nets": [
    { "name": "GND", "pins": ["S1.GND"] },
    { "name": "3V3", "pins": ["S1.VCC"] }
  ],
  "options": {
    "allowUnverifiedPinout": true,
    "allowProvisionalMechanics": true,
    "autoRoute": false
  }
}
```

> 连线的写法规律：单器件包用 `槽位id.信号名`（如 `S1.VCC`）；多器件包按脚号写 `槽位id.子件key.脚号`（如 ESP32 写 `主控.A.21`）。同名信号（如多个模块都有 `GND`）写在同一个 `net` 的 `pins` 数组里，工具会把它们全部连到一起。

3. 跑校验命令：

```bash
node carrier-mcp/cli.mjs validate --plan my-test-plan.json --packs-dir "D:\我的包"
```

- 输出 `ok: true` → 包格式和连线都没问题，可以真去 EDA 生成。
- 报错提示 `针序未核实` 但你确定要试跑 → 检查 `plan.json` 的 `options` 里 `allowUnverifiedPinout` / `allowProvisionalMechanics` 是否设成了 `true`（上面的模板已经帮你设了 `true`）。
- 找不到包 → 检查文件名后缀是不是 `.json`、包里的 `id` 跟 `slots[].pack` 拼写是不是完全一致（区分大小写）。

### 6.2 生成到嘉立创 EDA 看效果

离线校验通过后，直接用仓库自带命令行生成（会新开一个独立 EDA 窗口，不动你别的工程）：

```bash
node carrier-mcp/cli.mjs build --plan my-test-plan.json --packs-dir "D:\我的包" --out my-test.png --no-route
```

生成完先看 `my-test.png` 截图，再放大 EDA 画布检查三件事：
1. 排母脚位小字从左到右顺序对不对（特别是 SD/SCK、SDA/SCL 这种容易镜像反的）；
2. 细框、粗框有没有把模块本体和天线区都框进去；
3. 尺寸文字有没有互相压住（压住了就微调 `dyMm`、`fontSize` 或 `labelOffsetMm` 再跑一次）。

---

## 7. 打包发给别人时怎么发最省心

最推荐**一个文件夹压缩成 zip** 发过去，里面放：

1. 你的 `<模块id>.json` 文件（如果是带演示参数的覆盖包，也可以再附一个干净版）；
2. 一张你实测跑出来的 PCB 丝印截图 PNG（别人没装工具前先看图就知道对不对）；
3. 一小段 `README.md` 或微信文字，写清三句话：
   - 这个包插的是哪款实物模块（最好带购买链接或模块照片）；
   - `pinoutVerified` 是 true 还是 false（针序到底核过没有）；
   - 让对方把 JSON 放进一个文件夹，调工具时传 `packsDirs: ["那个文件夹路径"]` 就能用。

> 仓库内置模块包本身就是很好的参考样本：在 `carrier-mcp/packs/` 下，比如 8P 音频 `audio-ics43434-max98357-10p.json`、MPU6050 `mpu6050-gy521-6p.json`、双 22P 开发板 `esp32-s3-devkitc-1-44p.json`，都是可以直接抄结构改字段的真实模板。完整字段总表见 `carrier-mcp/packs/SCHEMA.md`。
