# 02 · KiCad 自动化接口与 AI 做 EDA 的开源项目调研

> 目的：评估"底层换引擎"（嘉立创 EDA → KiCad）的可行性，并从 AI+EDA 开源项目中吸取中间格式与校验设计的经验。调研日期 2026-12-29，所有结论附来源；标"待核实"者未能从一手资料确认。

## 一、方向 3：KiCad 自动化/脚本接口生态

### 1.1 逐环节对照：脚本链在 KiCad 里能不能走通

| 环节 | 接口 | 能做什么 | 局限 / 硬伤 |
|---|---|---|---|
| 建工程 | `kicad-cli`（命令行工具，随 KiCad 7+ 附带） | 导网表、跑 ERC/DRC、导 Gerber/PDF/BOM/STEP | **没有"新建工程"命令**；`.kicad_pro` 文件需手写 JSON 或由 GUI 创建 [1][2] |
| 放器件 + 连线（原理图） | SKiDL（用 Python 描述元件与网络，`Net`/`Part`/`+=`） | 直接生成 KiCad 网表，绕过画原理图 | 不生成可读原理图；重复运行会出现"幽灵器件"残留 [3] |
| 同上（原理图文件级） | kicad-skip / kiutils（第三方 Python 库，解析/改写 s-expression 文件） | 增删符号、线、标签 | 社区实测：**KiCad 9+ 手写 `.kicad_sch` 可被加载但网表为空、ERC 0 违规**，因 instances/pin uuid 映射复杂 [4] |
| 转 PCB | `kicad-cli pcb update board xxx.kicad_pcb -n board.net` 或 GUI"导入网表" | 网表 → PCB 封装 | 需已有 `.kicad_pcb` 文件 [2] |
| 摆位 | `pcbnew` Python 模块（SWIG 绑定，KiCad 自带 Python 内）：`LoadBoard`、`SetPosition`、`SetOrientationDegrees`、`SaveBoard` | 脚本批量摆位、旋转、改属性 | 只能在 KiCad 自带的 Python 解释器里 import；SWIG 在 KiCad 9 标记弃用，KiCad 10 已被 IPC API 取代 [5][6] |
| 自动布线 | **KiCad 无内置自动布线引擎**；靠外部 Freerouting（Java）：导出 `.dsn` → 布线 → 导回 `.ses` | KiCad 6+ 插件市场一键装；也可命令行 `-de x.dsn -do x.ses` | 每次重布会清掉已有走线（未锁定的）；需 Java 运行时 [7][8] |
| 回读网络核对 | `kicad-cli sch export netlist --format kicad_sexp`；`pcbnew` 遍历 `GetFootprints()`/`GetTracks()`；`kicad-cli pcb drc` 输出报告 | 可结构化比对网表与板上实际连接 | `kicad-cli sch erc --format json` 输出结构化 ERC，但**默认只报 error/warning 两级**，悬空引脚默认不报 [4] |

### 1.2 KiCad 9+ IPC API（官方新接口）

- 定位：远程控制**正在运行的** KiCad 实例（GUI 或无头 `kicad-cli api-server`），用 Protocol Buffers（一种二进制消息格式）+ 本地 socket 通信；官方说它已在 KiCad 10 取代旧的 SWIG 绑定，并覆盖原理图和库编辑器 [6]。
- Python 包名 `kicad-python`，导入名 `kipy`；须在 KiCad"偏好设置→插件"里勾选启用 API 服务器后重启 [9]。
- 关键限制（官方原文）：API 事件与用户操作在同一线程同步处理，**用户正在操作时 API 请求会超时/失败，客户端必须重试**；不要同时开多条连接 [6]。
- 无头模式：`kicad-cli api-server [--socket] PROJECT_OR_FILE` 可预加载工程 [1]。但 2026-01 的开发者问答说 KiCad 10 没有原理图 API，后来 dev-docs 已改为"覆盖原理图"，具体成熟度**待核实** [10]。

### 1.3 ngspice 仿真接口

- KiCad 内置 ngspice（开源 SPICE 电路仿真器）：原理图编辑器里直接跑；也可 `kicad-cli sch export netlist` 后交给 ngspice 批处理 `ngspice -b x.cir` [11][12]。
- 实践链路：`kicad-cli sch erc --format json` → Python 解析 JSON 跑自定义规则 → 导网表 → ngspice 验行为 [4]。
- 硬伤：KiCad 自带的 ngspice 与系统安装的 ngspice 可能版本冲突；PCBSchemaGen 论文明确指出 **SPICE 仿真不能验证原理图级的正确性**（它只验证"已正确的网表"的电行为，不检查引脚是否接对）[13]。

### 1.4 开源里有没有跑通整条链的例子

- **PCBSchemaGen**（学术）：LLM 生成 SKiDL 代码 → 编译成 KiCad 原理图/网表/PCB 工程 → 5 层确定性校验器 → 迭代修正；附录 A.21 展示了从原理图到实板的端到端流程，代码开源于 github.com/HZou9/PCBSchemaGen_v2 [13]。
- **mixelpixx/KiCAD-MCP-Server**（MIT，Python+TypeScript）：工程创建、原理图编辑、摆件、布线、DRC/ERC、自定义符号/封装、JLCPCB 料号库、Freerouting 集成；底层主要走 SWIG `pcbnew`，IPC 为实验性后端。已衍生出闭源的 Konnect-EDA（Rust 原生插件，228 个工具）[14]。
- **Huaqiu-Electronics/kicad-mcp**（华秋）：直接对接 KiCad IPC API，按 `--editor-type schematic|pcb|symbol|footprint` 分四个 MCP 实例；需 Python 3.11+，用 `uvx kicad-mcp` 免安装运行。社区反馈：必须先打开 KiCad 编辑器，否则连接全失败；其 socket 地址格式 `ipc://kicad_sdk_pair-{pid}-{editor}` 与官方文档的 `api.sock` 描述不完全一致 [15][16]。
- **LG AI Research PCBWorld**（BSD-3）：基于 KiCad 9 的强化学习/LLM 布线环境，暴露 58 个 Python API（含 KiCad 推挤布线器和 DRC），配套 679 块真实开源板 + 2 个合成生成器 [17]。证明"脚本调 KiCad 原生布线 + DRC 回读"这条路是可行的。

## 二、方向 4：AI/LLM + EDA 自动化开源项目

| 项目 | 架构一句话 | 中间格式 | 正确性保障 | 来源 |
|---|---|---|---|---|
| **PCBSchemaGen**（2026，免训练） | 冻结 LLM 生成 SKiDL 代码，用从数据手册抽取的"引脚角色知识图谱"约束解码 | Python（SKiDL），每颗 IC 的引脚表约 300 token JSON，32 种引脚角色封闭本体 | 5 层确定性校验器：L1 电气不变量/ERC → L1b 引脚角色匹配 → L2 子电路模板 → L3 拓扑签名（子图同构）→ L4 电源不变量；输出 [0,1] 连续奖励并**定位到具体引脚**；Thompson Sampling 多策略修正。开源模型 31B 在 PCBBench 平均通过 81.3% | [13] |
| **SchGen**（Microsoft Research，2026） | 微调小模型从自然语言一次生成"原理图构造程序" | 自定义 **Code-L1**：`add_schematic_symbol(lib,name,相对坐标,...)`、`add_label(...)`、`connect_pins(refA,pinA,refB,pinB)`、`write_out_all_wires()` | 代码可执行 + ERC 零关键错误 + 网表 Jaccard/Precision/Recall 对比真值 + 专家评审。关键结论：**按引脚名连接**比按坐标画线功能正确率从 12% 升到 82.6%；直接让 LLM 吐 `.kicad_sch` 原文只有 4.6% | [18] |
| **PCB-QA**（2026） | 评测 LLM 能否读懂 PCB 设计文件（非生成） | 对比 PDF 图像、KiCad 原文件、自定义 JSON 文本 | 480 道人工问答；JSON 文本格式让模型答对率 93%，证明**文本化 JSON 比原生文件/图片更适合 LLM** | [19] |
| **PCBWorld / PCBRouteAgent**（LG AI，2026） | LLM 做全局规划，调用 KiCad 推挤布线引擎做局部执行，失败信息回传规划器 | 直接操作 `.kicad_pcb` | 用 KiCad 自带 DRC 作为唯一裁判，8 项引擎检查指标；小型真实板干净通过率 94.9%（Freerouting 75%） | [17][20] |
| **ModuPlace**（DAC 2026） | LLM 生成"约束图"，再用 GRPO 偏好优化 | 约束图 JSON（模块间相对位置/朝向约束） | 用真实布局做偏好对训练；与我们"模块包"思路最接近 | [21] |
| **kicad-mcp（华秋）/ KiCAD-MCP-Server** | MCP 把 AI 工具调用翻译成 KiCad API 操作 | 不定义中间格式，AI 直接调原子工具（放符号、连线、跑 DRC） | 靠 KiCad 自身 ERC/DRC；AI 逐条操作慢且易编造 API | [14][15] |
| **HeyPCB**（商业 MCP） | 自然语言 → 原理图+布局+布线，集成 LCSC 料号 | 未公开 | DRC/ERC + LCSC 库存校验 | [22] |

**"AI 编造引脚"问题的三种解法**（按效果排序）：
1. PCBSchemaGen 的封闭引脚本体 + 数据手册抽取的引脚表作为唯一真值，LLM 只能从表里选 [13]。
2. SchGen 的 `connect_pins` 先按名字查引脚是否存在，不存在直接报错 [18]。
3. 社区实践：把 KiCad API 文档喂给模型以降低"编造 API"概率 [23]；PCB-QA 证明把设计文件转成 JSON 文本比喂原生文件更可靠 [19]。

## 三、对我们可直接借鉴的 7 条

1. **给连线表加 `schema_version` 字段**，参考 PCB-QA 的 JSON 文本化思路：我们的连线表 JSON 本身就是最适合 LLM 的表示，但缺版本号，以后字段演进会破坏旧文件 [19]。
2. **连线用"引脚名"而非"引脚号/坐标"**：照 SchGen 的 `connect_pins(refA, pinA, refB, pinB)`，连线表里的 `pin` 应是功能名（如 `VDD`、`SDA`），由模块包提供"引脚名 → 引脚号 → 焊盘号"的映射表，找不到名字直接报错 [18]。
3. **给模块包建"引脚角色"字段**：借 PCBSchemaGen 的 32 种封闭本体（电源/地/输入/输出/配置等），在模块包里给每个引脚标 `role`，连线表校验时可拒绝"输出接输出"这类角色冲突 [13]。
4. **建立确定性多层校验器，输出定位到引脚**：照 PCBSchemaGen 的分层设计：L1 每根连线的引脚存在性 → L1b 角色兼容 → L2 典型子电路模板（去耦电容必须靠近电源脚）→ L4 电源域不变量（3.3V 器件不能接 5V）。每层失败要报出"哪个模块的哪个引脚" [13]。
5. **回读核对用引擎自己的网表**：照 PCBWorld 的做法，生成 PCB 后用引擎导出网表，与输入连线表做集合比对（Jaccard），而不是信任自己的脚本"应该连对了" [17][18]。
6. **模块包用"相对坐标"描述摆放**：SchGen 证明相对坐标比绝对坐标正确率高得多（Code-L1 vs Code-L2 功能正确率 82.6% vs 48.6%）；电路区块化集成板里各区块位置应写成"相对主板锚点偏移"而非绝对 mm [18]。
7. **引擎适配层按"能力"而非"操作"分接口**：调研显示各引擎强项不同（KiCad 无内置布线器、嘉立创有自动布线但无脚本化原理图 API），适配层应声明 `capabilities: {autoroute: true, schematic_api: false}` 之类的字段，让上层按能力降级 [6][7]。

## 四、看到的坑 / 教训

1. **不要让脚本直接改写 `.kicad_sch` 文本**：KiCad 9+ 的符号实例化依赖 instances 段与 pin uuid，手写文件能打开但网表为空、ERC 0 违规，等于"假成功"。应走 SKiDL → 网表 → 导入 PCB，或走 IPC API [4]。
2. **KiCad 的 Python 环境是个大坑**：`pcbnew` 模块只绑定在 KiCad 自带的 Python 里，系统 Python 装的版本不匹配会直接报错；Snap 包沙盒化后完全 import 不到。SWIG 在 KiCad 10 已被 IPC 取代，新代码不该再依赖 `pcbnew` [5][24]。
3. **ERC/DRC 默认设置会漏报**：`kicad-cli sch erc` 默认只报两级，悬空引脚不报；必须在自身连线表校验里兜底，不能只信引擎检查 [4]。
4. **仿真不是正确性的替代品**：SPICE 只验证"已正确的网表"的电行为，不检查引脚接错；PCBSchemaGen 明确把它列为"无法作为原理图级判据"的原因 [13]。

## 五、来源列表

[1] KiCad 命令行界面简介（中文，10.0） https://docs.kicad.org/10.0/zh/cli/cli.html
[2] EDA 工具链协同：从原理图到 Gerber 输出的自动化脚本实践 https://www.21ic.com/a/1008481.html
[3] 用 python 画电路板：SKiDL https://blog.csdn.net/m0_37816922/article/details/161893648
[4] macOS 电路设计自动校验工作流：KiCad CLI + ngspice + Python https://blog.csdn.net/2601_96158891/article/details/163463861
[5] KiCad 插件安装与实战指南：Python 环境、路径规则 https://m.blog.csdn.net/weixin_33947521/article/details/92236956
[6] KiCad IPC API 官方开发者文档 https://dev-docs.kicad.org/en/apis-and-binding/ipc-api/
[7] Freerouting 与主流 EDA 工具的集成指南 https://m.blog.csdn.net/gitblog_00429/article/details/143964374
[8] easyeda/eext-freerouting-intergration README https://github.com/easyeda/eext-freerouting-intergration/blob/main/README.md
[9] KiCad Python API (kipy) 快速入門指南 https://hackmd.io/@fL8pq60EQsG3RplVzWfGWA/H1of8MFkxl
[10] KiCad 10 IPC API 开发者问答整理 https://m.elecfans.com/article/7576731.html
[11] Ubuntu 下 ngspice 与 KiCad 电路仿真入门 https://m.blog.csdn.net/weixin_34049948/article/details/92415895
[12] SPICE 仿真避坑指南：ngspice + KiCad https://m.blog.csdn.net/z2a3b4c5d/article/details/151922409
[13] PCBSchemaGen: Reward-Guided LLM Code Synthesis for PCB Schematic Design https://arxiv.org/html/2602.00510v2 ；代码 https://github.com/HZou9/PCBSchemaGen_v2
[14] mixelpixx/KiCAD-MCP-Server https://github.com/mixelpixx/KiCAD-MCP-Server
[15] Huaqiu-Electronics/kicad-mcp https://github.com/Huaqiu-Electronics/kicad-mcp
[16] Codex 接入 KiCad 配置实录：用 kicad-mcp 连接原理图与 PCB 编辑器 https://www.cnblogs.com/XRandoM/p/23426281/codex-kicad-mcp-setup
[17] PCBWorld: A Benchmark Environment for Engine-Grounded PCB Design Automation https://arxiv.org/abs/2607.05915
[18] SchGen: PCB Schematic Generation with Semantic-Grounded Code Representations https://arxiv.org/abs/2605.30345 ；代码 https://github.com/microsoft/SchGen
[19] PCB-QA: Evaluating LLMs over the First Printed Circuit Board Design Question-Answer Dataset https://arxiv.org/abs/2606.23704
[20] LLM 智能体能否当 PCB 布线工程师（PCBRouteAgent 报道） https://www.techwalker.com/2026/1206/3208616.shtml
[21] ModuPlace: LLM-Assisted Modular PCB Placement via Preference-Optimized Constraint Graph Generation https://www.cse.cuhk.edu.hk/~byu/papers/C341-DAC2026-ModuPlace.pdf
[22] HeyPCB: AI-Powered KiCad PCB Design & Routing with MCP https://mcpmarket.com/zh/server/heypcb
[23] SuperEDA2 实战：AI 辅助 KiCad 设计 6 层 4 通道 ADC 采集板 https://m.blog.csdn.net/weixin_29176179/article/details/171071291
[24] 用 AI 接入 KiCad 实时画原理图/PCB：完整教程（Codex + kicad-mcp） https://m.blog.csdn.net/weixin_46881784/article/details/165618469
