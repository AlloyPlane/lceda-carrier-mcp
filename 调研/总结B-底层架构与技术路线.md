# 总结B · 底层架构与技术路线

> 范围：围绕"底层架构、自动化闭环、简化、技术路线"一条线，对照现有代码（`carrier-mcp/`）和调研 01~06 给出可落地建议。只读整理，未改代码、未联网；未确认处标"待核实"。

## 1. 一句话结论

现有代码已经是"规则层（wiring.mjs）/ 执行层（edaScripts.mjs）"的雏形，缺的是一个显式的 **IR**（Intermediate Representation，中间表示：规则层校验、补默认值后产出的"规范化完整 JSON"，执行层只认它）；先把 IR 定下来并让执行层只吃 IR，之后加集成板区块、换 KiCad、训练小模型都只改一层，不动其他层。

## 2. 三层架构落地表

| 层 | 现状（已有文件 / 函数） | 要补什么 | 产出物 |
|---|---|---|---|
| 意图层（人 / AI 写连线表、选区块） | `examples/wiring-s3-mpu-pca-bts.json`；`AGENT-PROMPT.md` 六步提示词；`packs/*.json` 模块包 | 字段减半（见第 3 节）；新增 `blocks[]` 选区块；加 `schema_version`（02 调研第三节第 1 条） | 更短的连线表 + 区块包 JSON |
| 规则层（校验、默认值推导、安全红线、产出 IR） | `wiring.mjs`：`validateWiringTable`（结构校验、`HIGH_CURRENT_NETS` 红线、单脚双网络拦截、未核实针序拦截）、`resolveSelector`（信号名→脚号）、`computeLayout`（mm 布局）；`packs.mjs`：`validatePackShape` | 新增 `derive()`（默认值推导）和 `toIR()`（产出 IR）两个纯函数；错误输出带 `fix` 字段（见第 3 节）；新增电流 / 间距 / 禁区规则（第 5 节） | `ir.json`（规范化完整 JSON）+ 结构化 `errors[]` |
| 执行层（只认 IR，调嘉立创 / 以后换 KiCad） | `edaScripts.mjs`：`SCH_BUILD_BODY`（建工程、放器件、按网络名连线）、`PCB_BUILD_BODY`（importChanges、摆位、板框、丝印、逐焊盘回读）、`AUTO_ROUTE_BODY`；`bridge.mjs`：`EdaBridge.openSession / invoke / closeSession`（CLI 会话） | 把 `build.mjs` 里散落的"IR 拼装"（位号分配、`components`/`wires`/`placements` 三个数组）搬进规则层 `toIR`；执行层只保留"IR → 脚本参数"的平移；声明 `capabilities`（02 调研第三节第 7 条） | 嘉立创工程 + `netVerification` 回读报告 |

说明：现有 `build.mjs` 第 51~88 行把"位号分配 + components/wires/placements 组装"写死在主流程里，这部分本质是规则层的事，应上收；执行层脚本体（`edaScripts.mjs`）已经是"参数进、结果出"的纯执行，边界基本干净。

## 3. IR 示例 + 连线表"减半"前后对比

### 3.1 IR 精简示例（规则层产出，执行层只认这个）

```json
{
  "schema_version": "2",
  "project": { "name": "示例_ESP32四卡槽", "engine": "lceda-pro" },
  "components": [
    { "ref": "J1", "block": "esp32-s3-devkitc-1-44p", "sub": "A", "lcsc": "C56435446",
      "pins": { "15": { "sig": "IO7", "net": "I2C_SCL", "role": "io" }, "1": { "sig": "GND", "net": "GND", "role": "pwr" } } }
  ],
  "nets": [
    { "name": "I2C_SCL", "class": "signal", "widthMm": 0.25, "layer": "top",
      "pins": ["J1.15", "U2.SCL"] },
    { "name": "GND", "class": "power", "widthMm": 1.0, "layer": "top",
      "pins": ["J1.1", "U2.GND", "J3.GND"] }
  ],
  "constraints": { "boardMm": [60, 40], "keepout": [], "adjacent": [] },
  "safety": { "maxCurrentA": { "GND": 1.0 }, "verified": { "esp32-s3-devkitc-1-44p": true } }
}
```

要点：`components[].pins` 是"脚号→信号名→网络名→角色"四元组，执行层不用再回头查模块包；`nets[].widthMm/layer/class` 全是规则层推导好的，执行层不再做任何判断。

### 3.2 连线表"减半"前后对比

| 现在（`examples/wiring-s3-mpu-pca-bts.json`） | 减半后（意图层写法） | 省掉的规则 |
|---|---|---|
| `options` 8 个字段（`autoRoute`、`silk`、`isolatedSession`、`headless`、`keepSessionOpen`、`allowUnverifiedPinout`、`allowProvisionalMechanics`、`maxBoardWidthMm`） | 不写 `options` | 全部由 `derive()` 给默认值；只有与默认不同时才写 |
| `{ "name": "GND", "pins": ["主控.GND", "陀螺仪.GND", "舵机.GND", "电机控制.GND"] }` | `"GND": ["主控", "陀螺仪", "舵机", "电机控制"]` | 以网络为中心（06 调研第三节第 2 条）：省掉 `name`/`pins` 包装；省掉 `.GND` 后缀，规则层按信号名自动匹配到该槽所有 GND 脚 |
| `{ "name": "I2C_SDA", "pins": ["主控.IO15", "陀螺仪.SDA", "舵机.SDA"] }` | `"SDA": ["主控.IO15", "陀螺仪", "舵机"]` | 裸槽位 id = 该槽上与网络名同名的信号脚 |
| `{ "id": "主控", "pack": "esp32-s3-devkitc-1-44p" }` | `"主控": "esp32-s3-devkitc-1-44p"` | `slots[]` 数组改 `id→pack` 映射，省掉 `id`/`pack` 两个键名 |
| 每个 `nets[]` 项 | 可选 `"widthMm"`、`"layer"` | 缺省按信号名推导：GND/VCC/3V3/5V → 1.0mm，其他 → 0.25mm（具体数值待核实，应由 `block pack` 的 `netDefaults` 给出，不是写死在代码里） |

减半后完整示例（意图层）：

```json
{ "schema_version": "2", "project": "示例_ESP32四卡槽",
  "slots": { "主控": "esp32-s3-devkitc-1-44p", "陀螺仪": "mpu6050-gy521-8p" },
  "nets": { "GND": ["主控", "陀螺仪"], "SDA": ["主控.IO15", "陀螺仪"], "SCL": ["主控.IO7", "陀螺仪"] } }
```

推导规则（`derive()`，全部纯函数，不依赖 JSON Schema 校验器的 `default` 行为，见 06 调研第三节第 4 条）：
- `projectName` 缺省 → 取 `project`；`description` 缺省 → 空串。
- `options.*` 缺省 → 与现有 `validateWiringTable` 第 87~96 行相同的默认表。
- 裸槽位 id → `resolveSelector` 按"网络名 = 信号名"补脚号；找不到同名信号则报错并列出可选信号（已有逻辑）。
- `widthMm` 缺省 → 查区块包 `netDefaults[class]`，区块包没写则用全局默认。

### 3.3 报错怎么让 AI 自己改（"只改这个字段、最多 3 轮"）

现有 `validateWiringTable` 的 `errors[]` 是中文长句，AI 要读完整句才知道改哪。改成结构化：

```json
{ "ok": false, "errors": [
  { "path": "nets.GND[2]", "code": "SIGNAL_NOT_FOUND", "msg": "槽位 舵机 没有信号 GND",
    "fix": "把 nets.GND[2] 改为 舵机.GND 或 舵机.3", "options": ["舵机.VCC", "舵机.GND", "舵机.SDA"] } ] }
```

- `path`：JSON 路径，AI 直接定位；`fix`：一句"只改这个字段"的指令；`options`：可选值列表（复用 `signalsOfPack`）。
- 闭环三件套（06 调研第三节第 5 条）：本地预校验先拦（已有，`build_carrier_pcb` 第 51 行）→ 失败只回传 `path+fix`，禁止整体重生成 → 最多 3 轮，分数不提升即停。
- 提示词变短：`AGENT-PROMPT.md` 从"六步 + 读 list_slot_packs 全量 pinMap"改为"写 nets 映射 → 调 validate → 按 fix 改 → 调 build"，因为推导规则替 AI 做了脚号查找。

## 4. 区块载体选型对比 + 推荐 + 验证实验

术语：**复用模块**（嘉立创 EDA 专业版的"模块符号 + 模块原理图 + 模块 PCB"三件套，放到原理图后转 PCB 自动带上已有布局布线）；**子原理图**（层次原理图里的一张子图，通过端口与父图连接）。

| 载体 | 原理图 + PCB 布局一起带 | 自动编号 | 脚本可操作 | 风险 | 来源 |
|---|---|---|---|---|---|
| 嘉立创复用模块 | 是（三者靠名称关联） | 是，与原理图重复时自动重分配 | 有 JS 扩展 API + CLI，但"创建/放置复用模块"是否有直接 API 封装：**待核实** | 必须从原理图侧放，直接放 PCB 则网表不关联；改名即断链 | 01 调研二.1 |
| 子原理图（层次图） | 否，只带原理图，PCB 要重新布局 | 否，位号手动或靠导入 | 同上 API | 不能循环嵌套；PCB 不复用等于没省事 | 01 调研二.1 |
| 纯脚本拼装（现有路线） | 否，全部脚本画 | 现有 `build.mjs` 第 51 行起手动分配 `J1..Jn` | 完全可控，已被 21 项端到端测试验证 | 大量分立元件时脚本长、慢；每改一次电路都要改脚本 | 现有代码 |

**推荐**：以"复用模块"为区块载体，**但规则层 IR 和执行层脚本先按"纯脚本拼装"跑通第一个区块（如 ESP32-S3 最小系统）**，再做复用模块的 API 验证实验。理由：复用模块是唯一同时带 PCB 布局布线且自动处理位号的机制（01 调研二"哪种最适合"），且我们已在驱动同一软件；但 API 封装情况未核实，纯脚本路线可保证在实验失败时仍有可用兜底。

**验证实验步骤**（隐藏会话、试完销毁，不碰用户当前工程）：
1. 用 `bridge.openSession({ headless: true })` 开独立隐藏会话（现有能力，`build.mjs` 第 91 行）。
2. 用 `run_eda_js` 工具依次探测：`eda.dmt_Project.createProject` 后，是否存在"新建复用模块"类 API（名称待核实，先在 CLI 返回的 `eda` 对象上枚举 `dmt_`/`lib_`/`sch_` 下与 reuse/block 相关的函数名并记录）。
3. 若能创建：在模块原理图里放 1 个 ESP32-S3 最小系统（参考 04 调研二.1 清单），把对外网络替换为端口，`设计→生成/更新模块符号`（此步能否脚本化待核实）。
4. 从原理图侧放置该复用模块，`importChanges` 转 PCB，检查 PCB 是否带入原有布局（读 `pcb_PrimitiveComponent.getAll()` 坐标）。
5. 用 `netVerification` 同款逐焊盘回读（`PCB_BUILD_BODY` 已有逻辑）核对端口网络。
6. 结束用 `bridge.closeSession(sid, true)` 销毁会话（现有能力，`build.mjs` 第 158 行 `finally` 块），确认工程目录可删。
7. 实验结论回填本文档第 8 节"待核实"项；若 API 不可用，记录"需手动建复用模块一次，之后脚本只负责放置"的降级方案。

## 5. 区块包新增字段表

现有 `packs/*.json` 只有 `lcsc / deviceUuid / pinMap / sizeMm / relCenterMm` 等插座字段；集成板区块包需要新增：

| 字段名 | 白话含义 | 校验规则 |
|---|---|---|
| `blockKind` | 这是什么：`socket`（现有插座）/ `circuit`（焊进主板的电路区块） | 必填，枚举 |
| `maxCurrentA` | 这个区块每条网络最大允许电流，`{ "GND": 1.0, "VM": 20 }` | 值 > 0；网络名必须在 `pinMap` 值或 `ports[]` 里出现 |
| `netDefaults` | 按信号类型给默认线宽：`{ "power": 1.0, "signal": 0.25 }`（mm） | 值 > 0；缺省用全局默认 |
| `minClearanceMm` | 区块内走线最小间距 | 值 > 0.1mm（具体下限待核实，应查嘉立创 DRC 规则） |
| `adjacent` | 必须挨着放的元件对：`[["C1","U1"], ...]`，用于去耦电容紧贴电源脚 | 元件 ref 必须在 `instances[].subKey` 里 |
| `keepoutMm` | 禁区：`[[x,y,w,h], ...]`（区块局部坐标，mm） | 4 元素数组，w/h > 0 |
| `ports[]` | 对外端口：`{ name, role, type, voltage }` | `name` 唯一；`role` 枚举 `pwr/gnd/in/out/io`（02 调研第三节第 3 条）；`type` 枚举 `I2C/SPI/UART/GPIO/POWER`（01 调研三第 3 条）；`voltage` 数字 |
| `testEvidence` | 验证等级：`{ level: "L0"~"L4", boardRev, photoUrl }` | 缺失即 L0，L0 区块禁止集成（03 调研三第 1 条） |
| `datasource` | 资料来源：`{ url, source_level: "官方/数据手册/社区" }` | `url` 必填；`source_level` 枚举（04 调研三第 1 条） |
| `extends` | 继承另一个区块包，只写差异 | 被继承的 `id` 必须存在，禁止循环（06 调研第三节第 3 条） |

## 6. 小模型与换引擎的分阶段路线

| 阶段 | 做什么 | 进入条件 | 不做什么 |
|---|---|---|---|
| A. 校验闭环攒数据（现在） | 实现 `derive()/toIR()`、结构化 `errors[].fix`、3 轮重试；每次"失败输出 + 错误 + 最终正确输出"存 `work/dataset/*.jsonl` | 无，立即可做 | 不训练任何模型；不用 JSON Schema 的 `default` 填值 |
| B. 约束解码 | 用 llama.cpp GBNF / `json_schema`（06 调研第四节第 7 条）把 `validate_wiring_table` 的 inputSchema 转文法，本地 Qwen2.5-0.5B/1.5B 输出 100% 合法 JSON | 本机内存能跑 Q4 量化 0.5B（待核实，06 调研说约 0.4GB）；阶段 A 跑通 | 不追求语义正确，仍靠规则层兜底 |
| C. 丝印 OCR | PaddleOCR PP-OCRv3 对丝印截图识别引脚文字，结果直接喂 `derive()` 生成模块包 | 有 ≥5 张清晰的丝印照片样本 | 不用通用大模型看图识别引脚（06 调研第四节明确说不可靠） |
| D. LoRA 微调 | Qwen2.5-0.5B/1.5B LoRA，魔搭免费 A10 或 Colab | 真实配对 ≥300 条 **且** 在线调用成本/延迟成为实际痛点 | 数据不足不训；基座要实测，不是越大越好 |
| E. 换引擎 KiCad | 新增 `lib/engines/kicad.mjs`，IR → SKiDL/网表 → `kicad-cli` 导 PCB → Freerouting | 阶段 A 的 IR 稳定（`schema_version` 固定）且有真实 KiCad 需求 | 不手写 `.kicad_sch`（02 调研四第 1 条）；不依赖 SWIG `pcbnew`（KiCad 10 已弃用） |

## 7. 对现有代码的具体改动清单

| 文件 | 改什么 | 为什么 | 时机 |
|---|---|---|---|
| `lib/wiring.mjs` | 新增 `derive(plan)`：按 3.2 节规则补默认值、展开裸槽位 id | 字段减半的入口，纯函数好测 | 现在就能做 |
| `lib/wiring.mjs` | 新增 `toIR(v.resolved)`：把 `resolvedNets/slotResolved` 转成 3.1 节 IR | 执行层只认 IR，为换引擎留口子 | 现在就能做 |
| `lib/wiring.mjs` | `errors[]` 从字符串改为 `{path, code, msg, fix, options}` 对象 | AI 自纠错闭环 | 现在就能做 |
| `lib/wiring.mjs` | `HIGH_CURRENT_NETS` 硬编码改为读区块包 `forbiddenSignals` | 大电流红线随区块包走，不写死 | 现在就能做 |
| `lib/packs.mjs` | `validatePackShape` 加 `blockKind/ports/testEvidence/datasource` 校验 | 第 5 节字段 | 现在就能做 |
| `lib/build.mjs` | 第 51~88 行"位号分配 + components/wires/placements 组装"搬进 `toIR`，`buildCarrierPcb` 只做"IR → bridge.invoke" | 规则/执行分层 | 第二版做（先有 IR 再搬） |
| `lib/build.mjs` | `netVerification` 结果写回 IR 格式（`ir.nets[].actualPins`），diff 即核对报告 | 回读用同一 Schema（06 调研第三节第 1 条） | 第二版做 |
| `lib/edaScripts.mjs` | 不改脚本逻辑，只把 `args` 入参改为直接吃 IR 字段 | 减少一层映射 | 第二版做 |
| `lib/tools.mjs` | `validate_wiring_table` 返回加 `ir` 字段；新增 `export_fabrication`（Gerber/BOM/坐标） | 调试可见 IR；导出四件套（05 调研三第 2 条） | 第二版做 |
| `lib/bridge.mjs` | 不改 | 已是干净的"会话 + invoke"抽象，换引擎时新建 `engines/kicad.mjs` 并列即可 | — |
| `AGENT-PROMPT.md` | 六步改四步（见 3.3 节） | 提示词变短 | 第二版做（`derive` 上线后） |
| `examples/` | 新增 `wiring-v2-*.json`（减半写法）和 `packs/esp32-s3-min-sys.json`（第一个 circuit 区块） | 示例即回归测试 | 第二版做 |

## 8. 存疑点与引用来源

**待核实**
1. 嘉立创 EDA 专业版"复用模块"的创建与放置是否有直接 JS API 封装（01 调研二.1 标待核实；需按第 4 节实验验证）。
2. 嘉立创 EDA 是否有命令行跑 DRC 并输出 JSON 的能力（03 调研三第 6 条标待核实）。
3. 线宽默认值 1.0mm/0.25mm 是否满足嘉立创工艺下限（需查嘉立创 DRC 规则，未在调研范围内）。
4. 本机内存能否运行 Qwen2.5-0.5B Q4 量化（06 调研第 7 条标待核实）。
5. KiCad 10 IPC API 对原理图的成熟度（02 调研 1.2 标待核实）。

**引用来源（按调研编号）**
- 01：复用模块机制 https://prodocs.easyeda.com/cn/reuse-block/file-new-reuse-block/index.html ；https://prodocs.easyeda.com/cn/reuse-block/place-reuse-block/index.html ；https://prodocs.lceda.cn/cn/api/guide/ ；端口类型分型 https://en.wikipedia.org/wiki/Pmod_Interface
- 02：IR 分层与 JSON 文本化 https://arxiv.org/abs/2606.23704 ；按引脚名连接 https://arxiv.org/abs/2605.30345 ；引脚角色封闭本体 https://arxiv.org/html/2602.00510v2 ；KiCad CLI 无新建工程 https://docs.kicad.org/10.0/zh/cli/cli.html ；IPC API 限制 https://dev-docs.kicad.org/en/apis-and-binding/ipc-api/
- 03：验证分级与证据 https://github.com/LibreSolar/bms-c1 ；https://certification.oshwa.org/process/documentation.html
- 04：ESP32-S3 最小系统清单 https://docs.espressif.com/projects/esp-hardware-design-guidelines/zh_CN/latest/esp32s3/schematic-checklist.html ；`datasheet_url`/`source_level` 字段 https://kicad.org/libraries/contribute/
- 05：导出四件套与坐标文件字段 https://jlcpcb.com/blog/files-needed-for-pcb-assembly ；https://github.com/INTI-CMNB/KiBot ；双形态并行（扩展板版/集成板版）https://www.szlcsc.com/info/15680.html
- 06：三层 + IR 编译器分层 https://www.cnblogs.com/apachecn/p/19789972 ；网络为中心写法 https://github.com/devbisme/skidl ；CUE 默认值 https://cuelang.org/docs/concept/how-cue-works-with-json/ ；生成-校验-重试闭环 https://developer.aliyun.com/article/1778515/ ；LoRA 数据量 https://introl.com/blog/fine-tuning-infrastructure-lora-qlora-peft-scale-guide-2025 ；约束解码 https://gids.llmnet.nl/en/structured-outputs-lokale-llm ；PCB OCR https://aistudio.baidu.com/projectdetail/4008973
