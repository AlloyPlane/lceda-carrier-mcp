# 嘉立创EDA 插排扩展板 / 电路区块集成板 自动生成 MCP（lceda-carrier-mcp）

给**任何一个现成的主流智能体**（Qoder、DeepSeek Harness、Claude、Cursor、支持 MCP 的其它 Agent）用：**AI 不用从零画电路，而是像搭积木一样从两个货架挑现成的包——① 插排卡槽包（板上焊插座，外插现成模块），② 电路区块包（把稳压芯片+电容电阻等成熟小电路直接焊在主板上）。AI 只需写一份“连线表 JSON”（支持 `slots` 和 `blocks` 混拼），本服务就自动在嘉立创EDA专业版里建工程、放器件、连线、转 PCB、摆位置、画板框和丝印、自动布线、逐焊盘核对网络，并把工程文件和截图交回来。**

除了 MCP 接口（含连接时自动发给 AI 的开工说明 `instructions` 和 3 个预置工作流程模板 `prompts`），本包还附带**独立命令行 `cli.mjs`** 和**嘉立创 `.eext` 扩展插件**（同一份核心逻辑，多种外壳接入）。

> 名词白话注释：
> - **MCP（Model Context Protocol，模型上下文协议）**：一套让 AI 调用外部工具的通用接口标准。AI 看到的不是一堆文件夹，而是一个个带说明和参数说明的“工具按钮”（比如 `build_carrier_pcb`）。
> - **stdio（标准输入输出）**：本 MCP 的运行方式。AI 客户端把本服务启动成一个子进程，通过它的输入输出管道收发 JSON 消息，不需要另开网络端口。
> - **插排 / 卡槽扩展板**：一块 PCB（印制电路板，上面有铜线和焊盘的板子），板上只焊“插座/排母/端子座”（统称卡槽），现成的模块（主控板、陀螺仪、驱动板等）插上去用，板上不重新设计模块内部电路。
> - **电路区块（circuit block）**：一个成熟可复用的小电路单元（如“5V 转 3.3V 稳压电路”），由若干真实元器件和内部接线组成，对外只暴露几个接线端口（如输入电压 `VIN`、3.3V 输出 `OUT_3V3`、地 `GND`）。使用者只连端口，区块内部的电容和连线由引擎自动带上。
> - **连线表 JSON**：一份写清楚“用哪些卡槽和区块、哪几个端口或引脚要连在一起（同一个网络）”的数据文件。
> - **网络（Net）**：原理图和 PCB 里“电气上连在一起的一组焊盘”的名字。比如所有叫 `GND` 的焊盘在电气上视为接通；自动布线也会按网络把该连的焊盘用铜线连起来。
> - **丝印（Silkscreen）**：PCB 表面印的文字（引脚名、模块名、提示字），只起标识作用，不通电。
> - **自动布线（Auto Routing）**：EDA 软件根据各焊盘所属的网络，自动在板子上画出铜线连接。

---

## 1. 运行前提（对方电脑需要什么）

1. **Windows 10/11**（本 MCP 通过嘉立创 CLI 调用，目前针对 Windows 验证）。
2. **嘉立创EDA专业版**（本地版，推荐 **4.1.148 或更新版本**，本机实测目录 `D:\LCEDA-Pro-4.1.148\lceda-pro.exe`；旧版 4.1.78 目录 `D:\lceda-pro\lceda-pro.exe` 同样可用。需带有 `lceda-pro` 命令行功能的 4.x 专业版）。安装后在命令行能执行 `lceda-pro.exe --help` 看到 `open / invoke / session` 等命令。
3. **Node.js >= 18**（只用 Node 内置模块，**零第三方依赖，不需要 npm install**）。检查方法：命令行运行 `node -v` 能打印版本号。
4. 嘉立创EDA专业版里的**系统元件库可用**（离线/半离线库即可，因为器件通过立创商城编号 `lcsc` 或库内 `deviceUuid` 获取）。
5. 建议先手动打开嘉立创EDA专业版（保持软件处于运行状态），这样本 MCP 新建独立会话时是在已运行的软件里多开一个隐藏标签页，速度最快、最稳。

> 本 MCP 默认在**独立的隐藏会话（session）**里干活，干完用 `session close --destroy true` 彻底关闭销毁，**不会改动你当前正在看的工程和窗口，也不会残留隐藏窗口吃内存**。

---

## 2. 接入配置（给 AI 客户端 / Agent）

### 2.1 mcpServers 配置写法

把 `examples/mcp-config.example.json` 抄进你的 MCP 客户端配置文件，把路径改成解压后的真实路径（注意 JSON 里反斜杠要写成 `\\`）：

```json
{
  "mcpServers": {
    "lceda-carrier": {
      "command": "node",
      "args": ["D:\\tools\\lceda-carrier-mcp\\server.mjs"],
      "env": {
        "LCEDA_PRO_EXE": "D:\\LCEDA-Pro-4.1.148\\lceda-pro.exe"
      }
    }
  }
}
```

也支持 `Content-Length` 头封装的 MCP 消息帧和普通按行分隔 JSON（换行符分隔 JSON-RPC），两种客户端都能直接对接。

### 2.2 可配置项（环境变量 / 本地配置文件 / 调用参数）

| 配置项 | 环境变量 | `config.local.json` 字段 | 作用与默认值 |
|---|---|---|---|
| 嘉立创EDA主程序路径 | `LCEDA_PRO_EXE` | `exePath` | `lceda-pro.exe` 全路径。默认依次找：显式入参 `exePath` → 环境变量 → 同目录 `config.local.json` → `D:\LCEDA-Pro-4.1.148\lceda-pro.exe` → `D:\lceda-pro\lceda-pro.exe` → `D:\LCEDA-Pro\lceda-pro.exe` → `C:\Program Files\LCEDA-Pro\lceda-pro.exe` 等常见路径 |
| 工程保存目录 | `LCEDA_PROJECTS_DIR` | 调用参数 `plan.projectsDir` | 新建工程存哪。默认自动读取嘉立创 `config.json` 旁边的 `projects` 目录（例如 `D:\Users\<用户名>\Documents\LCEDA-Pro\projects`） |
| 默认系统库 UUID | `LCEDA_SYS_LIB` | `sysLib` | 元件库 UUID，默认 `0819f05c4eef4c71ace90d822a990e87` |
| 额外插排模块包目录 | `LCEDA_PACKS_DIR` | 调用参数 `packsDirs` | 放自定义卡槽模块包 JSON 的文件夹；多个用英文分号 `;` 分隔 |
| 额外电路区块包目录 | `LCEDA_BLOCK_PACKS_DIR` | 调用参数 `blockPacksDirs` | 放自定义电路区块包 JSON 的文件夹；多个用英文分号 `;` 分隔 |
| 指定已有会话 | `LCEDA_SESSION` | 调用参数 `sessionId` | 一般不用设；默认新建独立会话，不影响当前打开的窗口 |

也可以在包根目录复制 `config.local.example.json` 为 `config.local.json` 填写本机路径。**`config.local.json` 和 `work/` 属于本机私有文件，分发给别人时自动不会打进压缩包。**

---

## 3. 和嘉立创官方自带 MCP 的关系

嘉立创EDA专业版本身自带官方 MCP（运行 `lceda-pro.exe --mcp stdio` 或 `lceda-pro.exe --mcp http --port 3030 --token <令牌>` 可启动）。两者不冲突，定位不同：

- **官方 MCP**：提供嘉立创 EDA 的底层细粒度工具，适合让 AI 手动一步步做通用电路设计。
- **本 MCP（lceda-carrier-mcp）**：专门为“模块插排/卡槽扩展板 + 电路区块集成板”封装的高层复用流水线，把“复用现成卡槽包/电路区块包→本地安全校验→原理图放器件连线→转PCB（强制导入）→精确摆位→板框→丝印（含中文与未核实/未实测标注）→自动布线→逐焊盘核对网络→存盘截图”固化成一条可靠流程。遇到本 MCP 没封装的细粒度操作（导出 Gerber、导出 BOM、微调某条线等），可以用内置逃生口工具 `run_eda_js`，也可以同时挂载官方 MCP 配合使用。

---

## 4. 七个工具 + 预置提示词（prompts）一览

| 工具名 | 干什么 | 关键入参 | 关键返回 |
|---|---|---|---|
| `check_environment` | 检查 exe 路径、工程目录、在线会话列表、已加载卡槽包与区块包数量及坏文件 | `exePath?`, `blockPacksDirs?` | `ok, exePath, projectsDir, aliveSessions, packCount, blockPackCount, invalidPackFiles` |
| `list_slot_packs` | 【货架1】列出全部卡槽模块包及每个焊盘脚号对应的信号名（写插排连线表前**必调**） | `packsDirs?` | `count, packs[]`（含 `pinoutVerified`、`mechanicsVerified`、`verifiedLevel`、`signals`、`pinMapByPinNumber`） |
| `list_block_packs` | 【货架2】列出全部可复用电路区块包（零件清单、对外端口 ports、验证等级） | `blockPacksDirs?` | `count, blockPacks[]`（含 `parts`、`ports`、`verifiedLevel`、`unverifiedNote`、`howToReference`） |
| `validate_wiring_table` | 只校验连线表（支持 `slots`、`blocks` 混拼），**完全不碰嘉立创EDA** | `plan` 或 `planPath`，可选 `includeIr`, `packsDirs`, `blockPacksDirs` | `ok, errors[], issues[]`（含 `path/code/options/hint`）`, warnings[], summary, blockSummary`；`includeIr:true` 时另带 `ir` |
| `build_carrier_pcb` | 一键把区块展开并建工程→连线→转PCB→摆位板框丝印→自动布线→核网络→存盘截图 | `plan` 或 `planPath`，可选 `autoRoute, headless, keepSessionOpen, allowUnverifiedPinout, allowProvisionalMechanics, screenshotPath, exePath` | `ok, stage, projectDir, projectFile, netVerification{mismatches}, autoRouting, designators, blockSummary, screenshotPath, warnings, selfCheck, nextSteps`（校验失败时 `stage:'validate'` 并带 `issues`） |
| `auto_route_pcb` | 对指定会话中的某块 PCB 补跑自动布线并保存 | `sessionId?`, `pcbUuid?`, `netNames?` | 嘉立创返回的布线统计 |
| `run_eda_js` | 逃生口：在指定（或第一个在线）嘉立创会话执行任意 EDA API JS 代码 | `code`（async 函数体，用 `__CLI__.args` 取参数），`args?`, `sessionId?`, `timeoutMs?` | `{ ok, sessionId, value }` |

**AI 连接时自动收到的帮助（不用手动喂）**：
- `initialize.instructions`：MCP 握手时服务端自动下发给 AI 的中文开工说明（两类货架怎么查、5 步流程、大电流红线、诚实验收标准）。任何兼容 MCP 的客户端连上就能读到。
- `prompts/list` 与 `prompts/get` 提供 3 个预置工作流程模板：`carrier-board-workflow`（插排拼板）、`block-board-workflow`（电路区块集成板）、`repair-wiring-errors`（按 `issues` 最小改动修连线表）。

### 标准调用顺序（强烈建议智能体严格照做）

1. `check_environment` → 确认 `ok: true` 且 `packCount` / `blockPackCount` 符合预期。
2. 按需求调 `list_slot_packs` 和/或 `list_block_packs` → 优先挑现成包，别从零编排脚序。
3. 写**连线表 JSON**（`nets` 推荐用对象简写），先调 `validate_wiring_table`。
   - 若 `ok: false`：按 `issues` 里的 `path / code / options / hint` **只改出错字段**，最多重试 3 轮，不要整份重写。如果是“针序未核实 / 区块未实测”拦截，**必须向用户说明风险并得到同意**后才设 `allowUnverifiedPinout: true`。
4. 调 `build_carrier_pcb`。
   - **看结果不能只看最外层 `ok` 或 `isError`**：必须确认返回体里 `stage === 'done'`、`netVerification.ok === true`、`netVerification.mismatches` 为空数组、`autoRouting.success === true`。
   - 成功后把 `projectFile`（工程文件路径）、`screenshotPath`（截图路径）、`blockSummary` 和 `warnings` 一并汇报给用户；自动通过不等于实物打板实测通过。

---

## 5. 连线表 JSON 完整规范

> 随包附带 `AGENT-PROMPT.md`：一份已经写好的中文任务提示词模板，直接连同 MCP 和接线图一起发给别的智能体就能用。

最直观的两份示例（就在 `examples/` 目录）：
- `wiring-verified-esp32-only.json`：**针序已核实**模块单独成板，不需要开任何放行开关。
- `wiring-s3-mpu-pca-bts.json`：4 个卡槽（ESP32 44脚 + MPU6050 + PCA9685 + BTS7960 控制端子）、6 个网络（GND、电源、I2C 两根、电机 PWM 两根），显式放行未核实针序并自动在板子丝印上标注“针序待核 / 顺序待核”。

完整字段说明：

```json
{
  "projectName": "我的机器人插排_01",
  "description": "给什么设备用的板子",
  "options": {
    "autoRoute": true,
    "silk": true,
    "isolatedSession": true,
    "headless": true,
    "keepSessionOpen": false,
    "allowUnverifiedPinout": false,
    "allowProvisionalMechanics": false,
    "boardMarginMm": 10,
    "gapXMm": 14,
    "gapYMm": 16,
    "maxBoardWidthMm": 150
  },
  "slots": [
    { "id": "主控", "pack": "esp32-s3-devkitc-1-44p" },
    { "id": "陀螺仪", "pack": "mpu6050-gy521-8p", "originMm": [80, 20] }
  ],
  "nets": [
    { "name": "GND", "pins": ["主控.GND", "陀螺仪.GND"] },
    { "name": "I2C_SDA", "pins": ["主控.IO15", "陀螺仪.SDA"] }
  ]
}
```

### 5.1 引脚怎么引用（`pins` 里的字符串）

统一格式是 `"槽位id.选择器"`（槽位 id 不能含英文句点 `.` 或空格）。“选择器”支持四种写法：

1. **按信号名**：如 `主控.IO15`、`陀螺仪.SDA`、`陀螺仪.VCC`。支持大小写不敏感匹配，支持 `GPIO15` 自动对应 `IO15`，支持模块包 `pinAliases` 别名（如 ESP32 包写了 `"3.3V": "3V3"`、`"EN": "RST"`）。
   - **同名信号一次全连**：例如写 `主控.GND`，会把该模块包里所有名字为 `GND` 的焊盘全部并入这个网络（不用怕漏掉某一个 GND 脚）。如果只想连某一个特定的 GND 脚，请用脚号写法。
2. **按脚号（单器件模块包）**：如 `陀螺仪.1`、`电机控制.3`。这里数字是**焊盘脚号（pad number）**，不是“从左往右数第几个孔”。
3. **按子件脚号（多排母模块包）**：像 ESP32 包有 `A`（上排）和 `B`（下排）两个排母，写脚号必须带子件 key，如 `主控.A.19`、`主控:B.22`（`.` 或 `:` 分隔都支持）。如果多器件包只写 `主控.19` 会报错并提示你补上子件 key。
4. **引脚纯摆放不连线**：不在 `nets` 里出现的脚就不画导线，但 PCB 上照样有焊盘和丝印，用户以后拿杜邦线自己接（这正是插排很常见的用法）。

### 5.2 两种写网络的方式（二选一或混用）

- 顶层数组式（推荐，按网络归类清楚）：
  `"nets": [{ "name": "I2C_SDA", "pins": ["主控.IO15", "陀螺仪.SDA"] }]`
  （`pins` 字段名也可写成 `connect` 或 `endpoints`）
- 槽位内简写式（按模块归口）：
  `"slots": [{ "id": "陀螺仪", "pack": "mpu6050-gy521-8p", "wiring": { "SDA": "I2C_SDA", "SCL": "I2C_SCL", "GND": "GND" } }]`

### 5.3 布局与板框选项（`options` 或单个 `slot` 内）

- 自动布局默认把卡槽从左到右排，排不下按 `maxBoardWidthMm`（默认 150mm）折行。相邻间距由 `gapXMm`（默认 14mm）、`gapYMm`（默认 16mm）控制，四周留边 `boardMarginMm`（默认 10mm）。
- 某个槽想固定位置：在该 `slot` 对象里写 `"originMm": [x毫米, y毫米]`（指该卡槽最左上焊盘在板内的位置，y 向下增长）。
- 单个槽旋转：`"rotation": 90`（角度，写在该 `slot` 上）。
- 自定义位号（如 U1、J10）：`"designators": { "MAIN": "J10" }` 或双排的 `"designators": { "A": "J1", "B": "J2" }`。不写默认按 `J1、J2…` 顺序分配。
- 固定板框尺寸：顶层写 `"boardOutlineMm": { "widthMm": 120, "heightMm": 80 }`（板子内框宽高毫米数）。不写则按焊盘实际范围加 `boardMarginMm` 自动框出。
- 丝印开关：`options.silk`（总开关，默认 true）、`options.pinLabels`（引脚名小字开关，默认 true）。槽标题取模块包的 `silkTitle`；`pinoutVerified` 为 false 的包自动在槽下方用宋体写上 `silkUnverifiedNote`（如“针序待核”）。

---

## 6. 内置安全铁律（本 MCP 强制拦截，不可绕过的不包括显式确认开关）

1. **大电流线绝不进插排**：网络名是 `B+`、`B-`、`M+`、`M-`（忽略大小写和空格，例如 `b+`、`M -` 也会拦）时，直接报错拒绝。原因是 BTS7960 电机驱动的电池正负极与电机线电流很大，插排只接它的 8 根控制信号线，大电流必须留在模块自带螺丝端子上。
2. **同一物理焊盘不许同时接两个不同网络**：例如把某脚同时放进 `5V` 和 `GND` 网络，会直接拦截（防电源短路）。
3. **针序未核实默认拦截**：`pinoutVerified: false` 的模块包，不设 `allowUnverifiedPinout: true` 就不让生成；显式放行后也会给出警告，并在 PCB 丝印上注明“针序待核/顺序待核”。
4. **孔数/机械尺寸未核实默认拦截**：`mechanicsVerified: false`（如音频转换器暂定 1×10 孔卡槽）必须显式设 `allowProvisionalMechanics: true` 才放行。
5. **连线表不合法时绝不碰 EDA**：`build_carrier_pcb` 第一步先跑校验，不通过就返回 `{ ok:false, stage:'validate', errors:[...] }`，不会新建工程也不会动任何窗口。
6. **符号引脚数与封装脚数核对**：原理图放完器件后会数符号引脚数，跟模块包声明的 `pinCount` 不一致直接抛错中止，防止选错封装器件。
7. **逐焊盘网络回读核对**：转完 PCB 并自动布线后，会把连线表里要求连的每一个焊盘在 PCB 上的实际 `net` 再读回来比对，任何不一致都会写进 `netVerification.mismatches`。

---

## 7. 内置模块包清单与新增自己的卡槽

### 7.1 内置 7 个模块包（`packs/*.json`）

| 模块包 id | 插的模块 | 卡槽结构 | 针序已核实? | 孔数已核实? |
|---|---|---|---|---|
| `esp32-s3-devkitc-1-44p` | ESP32-S3 DevKitC-1 44脚（乐鑫官方 v1.1 针序） | 22P 排母 ×2（间距 22.86mm） | 是 | 是 |
| `mpu6050-gy521-8p` | MPU6050 / GY-521 陀螺仪 | 8P 排母 | 否（网查常见顺序） | 是 |
| `pca9685-16ch-servo` | PCA9685 16路舵机板控制侧 | 6P 排母（控制侧暂定） | 否（参考 Adafruit 顺序） | 是 |
| `bts7960-ctrl-2x4` | BTS7960 驱动板的控制信号转换 | KVCH 5.08mm 2×4 一体端子座（仅 8 根控制线） | 否 | 是 |
| `audio-ics43434-max98357-10p` | 音频 A 款二合一转换器（ICS43434+MAX98357） | 暂定 1×10 排母 | 否 | 否（默认拦） |
| `audio-es8311-ns4150b-10p` | 音频 B 款编解码功放转换器（ES8311+NS4150B） | 暂定 1×10 排母 | 否 | 否（默认拦） |
| `audio-es7210-es8311-ns4150b-10p` | 音频 AEC 三芯片转换器（ES7210+ES8311+NS4150B） | 暂定 1×10 排母 | 否 | 否（默认拦） |

> 卡槽的丝印大标题一律用**硬件芯片名**（如 `ICS43434+MAX98357`），不用项目代号或方案代号，免得以后看不懂插的是哪块转换板。

### 7.2 新增/覆盖模块包：只加 JSON 文件，不改一行核心代码

三种放法（优先级从低到高，后面同名 `id` 覆盖前面）：
1. 放进本包 `packs/` 目录（跟着包一起走）。
2. 放进自己的文件夹，通过环境变量 `LCEDA_PACKS_DIR` 指过去（可多个分号分隔）。
3. 调用工具时临时传参数 `packsDirs: ["D:\\我的卡槽包"]`。

模块包 JSON 结构（`pinMap` 的**键永远是 PCB 焊盘号字符串**，不是从左到右序号）：

```json
{
  "id": "my-sensor-4p",
  "name": "我的传感器 4P 插座",
  "pinoutVerified": false,
  "mechanicsVerified": true,
  "pinoutNote": "还没拍实物丝印核对",
  "silkTitle": "MY-SENSOR",
  "silkUnverifiedNote": "针序待核",
  "mechanical": { "pitchMm": 2.54, "rows": 1, "type": "排母 2.54mm 4P" },
  "pinAliases": { "VDD": "VCC" },
  "instances": [
    {
      "subKey": "MAIN",
      "label": "4P 排母",
      "lcsc": "C2833314",
      "deviceUuid": "0e38e28db54642f09a548036253a4f8e",
      "pinCount": 8,
      "pinPitchMm": 2.54,
      "sizeMm": [24, 6],
      "relCenterMm": [12, 5],
      "labelSide": "bottom",
      "labelOffsetMm": 3.5,
      "pinMap": { "1": "VCC", "2": "GND", "3": "SCL", "4": "SDA", "5": null, "6": null, "7": null, "8": null }
    }
  ]
}
```

字段要点：
- `lcsc`（立创商城编号，形如 `C56435446`）优先用来在系统库里拿器件；找不到时用 `deviceUuid` 兜底。填了就确保该器件符号引脚数等于 `pinCount`，且封装孔数、脚距对得上模块（否则摆上去脚数或孔距不对）。
- `pinMap` 里信号名写 `null` 表示这个脚只给脚号引用（例如 `音频.1`），不在板上印引脚名小字。
- **双排交叉脚号警告（真实踩坑）**：像 `bts7960-ctrl-2x4` 用的 KVCH 2×4 端子座，封装焊盘排列是交叉编号的——下排从左到右是 `1,3,5,7`，上排从左到右是 `2,4,6,8`。但原理图符号的第 N 脚对应 PCB 的 N 号焊盘（已实测验证）。所以 `pinMap` 必须按“脚号 n → 脚号 n 的信号”写，不能按从左到右的视觉顺序顺次填，否则 1 和 2 就错位了。
- 一个模块有多排插座（如 ESP32 的上下两排）时，在 `instances` 里写多个元素，`subKey` 分别取 `A`、`B`，`relCenterMm` 写各自相对卡槽参考点的中心位置 `[x, y]`（毫米），`labelSide` 控制引脚小字印在这排上方（`top`）还是下方（`bottom`）。
- `pinoutVerified` 只有在你**真的对着实物丝印照片逐脚核对过**之后才改成 `true`；否则保持 `false`，让安全门和丝印提醒发挥作用。

### 7.3 模块包新字段与社区贡献

完整字段说明见 **`packs/SCHEMA.md`**（每个字段的白话含义、必不必填、工具怎么用、哪些情况整包判无效）。贡献流程见 **`community-packs/CONTRIBUTING.md`**。

- **新字段全部可选，旧包一个都不用改**：`packVersion`、`applicableModule`、`datasheetUrl`、`license{hardware, docs}`、`verifiedLevel`、`testEvidence{boardRev, testedAt, reportPath, items}`、`rotationOffset`、`ports[]`。不填不影响现有 7 个包的加载与校验；填了类型不对则整包进 `invalidPackFiles` 并说明原因（宁可拒绝，不静默忽略）。
- **验证等级推导一句话**：不填 `verifiedLevel` 时由规则层按旧字段推导——`pinoutVerified` 与 `mechanicsVerified` 都为 `true` → `L2-board-tested`，否则 → `L0-reference`；`list_slot_packs` 每个包输出 `verifiedLevel: { level, source: "declared" | "derived", note }`。**推导出来的等级是换算，不是实测**；要声明实测等级须显式写 `verifiedLevel` 并附 `testEvidence`（≥ L2 必填）。
- **`ports[]` 为集成板电路区块预留**：第一版只做形状校验（端口名重复拒绝、`type: "power"` 缺 `voltage` 或 `maxCurrentA` 报错），**不参与连线**。
- **`community-packs/` 目录**目前只有说明、模板（`pack-template.json.txt`，故意不用 `.json` 后缀以免被当成真实包加载）与测试报告模板，没有任何真实模块包。工具不会自动扫这个目录；用 `packsDirs` 参数或 `LCEDA_PACKS_DIR` 环境变量指过去即可加载，同名 `id` 覆盖内置包。
- 轻量自测（不开 EDA）：`node test/light-check.mjs`。

---

## 8. 实测踩过的坑（换电脑排查时先看这里）

1. **`importChanges` 必须传第二个参数 `true`**：嘉立创内部函数是 `importChanges(uuid, force)`。只传 `schematicUuid` 时返回 `true`（看着像成功），但 PCB 上一个器件都没进来！本 MCP 已固定写 `importChanges(schematicUuid, true)`，若两次返回 false 会直接报错。
2. **脚本返回值不能只看 `ok:true`**：嘉立创 CLI `invoke` 的 `ok:true` 只代表“JS 代码跑完没抛异常”。所以本 MCP 在脚本里对关键业务结果（放器件失败、脚数不符、转PCB失败、画板框失败）一律主动 `throw`，在 Node 侧再把业务结果（焊盘网络比对、布线成功数）算成 `ok`。
3. **中文与路径编码**：Node 调 CLI 时脚本代码写入 UTF-8 临时文件用 `--code-file` 传入，参数用 `--args` JSON 传入（UTF-16 原生进程参数），避免命令行中文变成乱码。中文丝印用字体 `'宋体'`、`fontSize=70`、`lineWidth=4`，避免默认字体把汉字糊成一团；`GND` 必须写全称不能写 `G`。
4. **原理图引脚坐标是裸坐标**：原理图引脚没有 `getState_Net()`，本 MCP 按引脚坐标沿引脚朝向拉一小段导线（stub）并给这段导线指定网络名（`sch_PrimitiveWire.create([[x,y,x2,y2]], netName)`），转 PCB 后对应焊盘就会带上这个网络。
5. **选型搜索避坑**：不要在脚本里调 `lib_Device.searchByProperties`（实测会卡死超时）；用 `lib_Device.getByLcscIds([lcsc], sysLib)` 最快最稳。器件对象要用 `getByLcscIds` 返回的完整对象传给 `sch_PrimitiveComponent.create`。
6. **隐藏会话截图可能为空**：`headless: true` 的隐藏会话没有可见渲染画布时 `getCurrentRenderedAreaImage` 可能拿不到图，此时工程与布线数据仍然完整写盘，结果里会带 warning，不影响 `ok`（网络核对为准）。想要好看截图，可传 `headless: false, keepSessionOpen: true`，或者稍后用 `run_eda_js` 对打开的 PCB 截图。
7. **会话清理**：本 MCP 自己开的会话在结束时都会执行 `session close --session <id> --destroy true`（`--destroy true` 才会连窗口渲染进程一起销毁）。如果你手动用 `run_eda_js` 开了新会话，请同样带 `--destroy true` 关闭，别只关标签页。
8. **新建工程后 Board 数据是异步初始化的**：`createProject` 返回 uuid 后，磁盘上先有 `.eprj3` 元数据文件，板子/原理图/PCB 数据要过一会儿才初始化完。立刻只查一次 `getAllBoardsInfo()` 可能拿到空数组。本 MCP 会最多轮询等待 40 秒（同时兜底查 `getCurrentProjectInfo().data`），并在中途补发一次 `openProject`。
9. **重开已保存的旧工程（实测重要坑）**：不要用 `lceda-pro open --path <工程> --headless false`（新可见窗口实测 invoke 会超时），也不要在新建空白会话里调 `eda.dmt_Project.openProject(旧工程uuid)`（实测直接返回 `false`，随后 `openDocument` 会永久挂起直到 invoke 超时）。**正确姿势**：`lceda-pro open --path "<工程.eprj3路径>" --headless true`，拿到 sessionId 后 `invoke` 立即可用；脚本内先用 `getCurrentProjectInfo().data` 里是否有目标 `pcbUuid` 轮询确认（注意 `getCurrentProjectInfo().uuid` 是另一套内部库 uuid，不等于 `.eprj3` 文件名对应的工程 uuid），再 `openDocument(pcbUuid)`。
10. **run_eda_js 脚本内定位当前 PCB 页**：请用 `const tabId = await eda.dmt_EditorControl.openDocument(pcbUuid)` 拿到 `tabId` 再 `activateDocument(tabId)`，然后再调 `getAll()` 读器件/丝印，避免读到当前激活的其他文档（如原理图页）数据。

---

## 9. 怎么打包发给别人 & 怎么跑自测

- 打包干净压缩包（自动排除 `work/`、`config.local.json`）：
  在本目录执行 `npm run pack-dist`，会在上一级目录生成 `lceda-carrier-mcp-v1.0.0.zip`。
  对方解压后只需要把 `mcpServers` 里的 `args` 指到解压目录的 `server.mjs` 即可。
- 本机端到端自测（会通过真实 MCP stdio 调起服务、跑安全负向测试、真实建一块 4 卡槽测试板并转 PCB 自动布线、再重开工程核对网络与中文丝印）：
  在本目录执行 `npm test`（或 `node test/run-e2e.mjs`）。测试会新建 `TEST_MCP插排_时间戳` 命名的工程，**不会碰你已打开的工程**。
- 轻量自测（**不启动嘉立创 EDA**，只走 stdio 调 `tools/list`、`check_environment`、`list_slot_packs`、`validate_wiring_table`，几秒跑完）：
  `node test/light-check.mjs`。断言 6 个工具名不变、7 个内置包全部有效、`verifiedLevel` 推导正确、两个示例连线表通过。

---

## 10. 下单打板前还要人工确认的事

MCP 负责“把连线表准确变成有铜线连接的 PCB”，以下事情仍需人把关：
- **核对实物针序**：所有标了“针序待核 / 顺序待核”的卡槽，拍模块实物丝印照片逐脚比对，确认无误并同步检查转换器插头侧的线序。
- **检查 DRC 与铜皮间距线宽**：自动布线后跑一遍嘉立创 DRC（设计规则检查，检查线宽、间距、短路等是否合规），电流较大的电源网络（如 5V）手动加粗或铺铜。
- **供电电压匹配**：确认各模块供电电压一致（例如 3.3V 逻辑脚不要误接 5V 信号），必要时外接电源在模块侧独立供电并共地（GND 连在一起）。
- **卡槽方向**：确认排母/端子座在 PCB 上的正反面（顶层/底层）、插拔方向与外壳空间不冲突。
