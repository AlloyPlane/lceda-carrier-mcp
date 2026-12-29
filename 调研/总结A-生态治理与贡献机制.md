# 总结 A：生态、治理与贡献机制

> 基于 `调研/01~06` 六份报告提炼，面向"把 MCP 和模块包发给别人用、让别人贡献"这一步。每条建议都标了出处（文件编号 + 章节），术语第一次出现紧跟白话解释。标"待核实"的是调研本身没能确认的事。

## 1. 一句话结论

照 Qwiic 的"窄而明确"、KiCad 官方库的"数据手册必附 + 审核员把关"、OSHWA（开源硬件协会）的"原生文件 + BOM + 许可证缺一不可"三套成熟做法，把端口定义收窄为带类型、电压、方向、电流上限的强校验字段，把贡献流程定为"机器校验 → 人工审核 → 分级打标 → 不可变快照"四步，分发包以"双方案五件套 + 一条命令"的形式发布。

## 2. 端口（ports）字段设计建议

端口：电路区块留给外面接线的脚。"窄而明确"落到 JSON 上就是三句话：**一个端口只承载一种信号类型；电源端口必须写电压和电流；默认值不写进 required**（原因见字段表末尾）。

| 字段名 | 含义（白话） | 必填 | 为什么 |
|---|---|---|---|
| `name` | 端口名，如 `SDA`。必须等于符号引脚名、PCB 焊盘网络名 | 是 | 嘉立创复用模块的符号/原理图/PCB 三者靠名称关联，改名即断链；定下后禁止改（01 §二.1） |
| `type` | 信号类型，枚举：`I2C / SPI / UART / GPIO / ANALOG / POWER` | 是 | Pmod 按 Type 分型后 MCU 固定外设可直接对接；工具拒绝类型不匹配的连线并说明原因（01 §三.3） |
| `direction` | 方向：`in / out / bidir / pwr` | 是 | 校验器可拒绝"输出接输出"这类角色冲突（02 §三.3） |
| `voltage` | 允许电压，如 `"3.3V"` 或 `[3.3, 5]` | 是 | Qwiic 砍到只做 3.3V 反而做成最大生态；工具在连线前校验两端电压一致，不一致拒绝（01 §三.1、§四.2） |
| `maxCurrentA` | 电流上限（安培） | `type=POWER` 时必填 | 集成板大电流"粗、短、隔离"需要数值依据，没有数就没法算线宽（指南规矩 5） |
| `role` | 引脚角色，封闭枚举：`power / gnd / input / output / config / nc` | 否 | 借 PCBSchemaGen 的封闭本体思路，模型只能从表里选，不能编造引脚（02 §三.3） |
| `pullup` | 是否启用本区块的上拉电阻，默认 `false` | 否 | Qwiic 每板自带 4.7kΩ 上拉，串联多了并联阻值过低总线失效；同一条总线上只允许一处为 `true`（01 §四.4） |
| `connector` | 连接器型号，如 `JST-SH-4P` | 插排包必填 | 用通用连接器降低门槛，别人不用找特殊件（01 §一 生态共同做法） |
| `keyed` | 是否防呆（插头不对称，插反插不进），默认 `false` | 插排包必填 | Grove 同一座子承载 3.3V/5V 和四种信号且无类型标识，插错即烧（01 §四.2） |

配套三条规矩：
- 模块包顶层加 `schema_version`（格式版本号），以后改字段不破坏旧文件（02 §三.1）。
- 连线表引用端口写 `实例名.端口名`，按名字查、查不到直接报错；多实例的位号和网络名由工具自动加前缀（01 §三.7、02 §三.2）。
- 有默认值的字段不放进 `required`，否则校验器自动填默认值会绕过必填检查（06 §三.4）。

## 3. 贡献与审核流程

照 KiCad 库的 MR（Merge Request，请求并入主干的申请）流程改写，每一步交什么：

| 步骤 | 做什么 | 交什么 |
|---|---|---|
| 1 建分支 | 一个模块包一个分支，不夹带无关改动 | 只改 `packs/<id>/` 一个目录 |
| 2 机器校验 | 跑 `validate_pack` 脚本（对应 KiCad 的 kicad-library-tools） | 自动检查：schema 合法、必填字段齐、数据手册 URL 可达、符号引脚数 = 封装焊盘数、能脚本生成的符号/封装/3D 模型不收手画件（04 §一.1） |
| 3 提交材料 | 人工审核前备齐七样 | ① 模块 JSON；② 原生可编辑工程文件（嘉立创复用模块工程），只有 Gerber 或截图判不合格（03 §三.2）；③ BOM（物料清单）含 LCSC 料号；④ 实物丝印/板子照片；⑤ 测试证据 `testEvidence{level, boardRev, testDate, photoUrl, reportUrl}`，缺失即 L0 并阻止集成（03 §三.1）；⑥ 芯片数据手册链接，且必须"公开可获取、可共享"（03 §三.5）；⑦ 许可证声明 |
| 4 人工审核 | 指定审核员（对应 KiCad 的 librarian 角色），至少 1 人 | 审核员逐脚对照数据手册核引脚表；申请 `board-tested` 级的必须看测试记录；可要求返工 |
| 5 打状态 | 两个字段分开标 | `status`：`draft → reviewed → verified`（审核状态）；`verifiedLevel`：`L0 reference-only / L1 simulated / L2 drc-passed / L3 board-tested / L4 small-batch`（验证深度，03 §二） |
| 6 合入快照 | 合入后打不可变快照 | 版本 ID 写成 `厂商:模块名:版本`（借 FuseSoC 的 VLNV 格式），证据与版本绑定；改版自动降回 L0（03 §三.3） |
| 7 许可证 | 成对声明 | 硬件 CERN-OHL-W（弱互惠：改了这个器件要公开，整板可闭源），文档 CC BY-SA，固件 MIT 或 Apache-2.0；**禁 NC（禁商用）、ND（禁改）**（03 §三.4） |

## 4. 对外分发包清单 + 发布页内容

**压缩包里有什么**（在现有 `server.mjs / lib / packs / examples / AGENT-PROMPT.md` 之上补）：
- `schema/`：端口与模块包的 JSON Schema（用 JSON 描述"JSON 应该长什么样"的标准），别人能自己先校验。
- `LICENSE`：工具本身 MIT；每个模块包子目录自带 `LICENSE`。
- `CHANGELOG.md`：每版改了哪些字段、哪些包升级或降级。
- 每个模块包子目录按通用硬件仓库结构分：`hardware/`（原生工程）、`pcb+gerbers/`、`firmware/`、`docs/`（BOM、一页图形数据手册、测试报告）、`3d-models/`（04 §一.6、§三.3）。
- 双形态：同一模块同时给"插排包"（插座孔位表）和"集成区块包"（零件 + 内部接线 + 端口），照国内社区"扩展板版 / 集成板版"并行惯例（05 §三.6）。

**发布页展示什么**（学 OSHWLab 五件套 + Seeed 三段）：
1. 设计图预览 + 3D 图；2. BOM 与复刻成本；3. 开源协议；4. 验证等级徽章（L0~L4，和版本号绑在一起，Libre Solar 做法）；5. 数据手册链接、测试证据链接、不可变快照哈希；6. 双方案入口；7. **一键命令**：一行 `node server.mjs --example <id>` 建出示例板，附示例连线表；8. 反馈入口：Issue（问题单）模板固定字段——模块 ID、版本哈希、现象、照片、你的连线表。

## 5. 对《扩展板整体设计指南与战略.md》的修改建议

**新增规矩 10：端口窄而明确**
条文：每个端口必须且只能声明一种 `type`；`POWER` 端口必填 `voltage` 与 `maxCurrentA`；两端口 `voltage` 不一致、`type` 不一致、`direction` 冲突，工具拒绝连线并报出"哪个区块的哪个端口"。一条 I2C 总线上 `pullup=true` 的区块超过一个即报错。
落地：写进 `lib/wiring.mjs` 校验器，端口字段表见本文第 2 节。

**新增规矩 11：模块包版本与许可证**
条文：每个模块包带 `schema_version`、唯一版本 ID（`厂商:模块名:版本`）、`license{hardware, documentation, firmware}` 三项；硬件默认 CERN-OHL-W，文档 CC BY-SA，固件 MIT；禁 NC/ND。改版自动降回 L0，旧版留只读快照不删。
落地：`validate_pack` 检查三项齐全；`CHANGELOG.md` 记录升降级。

**修改规矩 3（验证等级）**
原文三级 `reference-only / simulated / board-tested` 改为五级 `L0 reference-only / L1 simulated / L2 drc-passed / L3 board-tested / L4 small-batch`，与 03 调研对齐；新增必填 `testEvidence`，缺失按 L0 处理并默认拦截。`board-tested` 改名 `L3 board-tested`。

**修改规矩 9（扩展与贡献）**
原文三句话扩成第 3 节的七步流程；明确两点：① 贡献先入 `draft`，机器校验不过不进人工审核；② 审核员至少 1 人，申请 L3 以上必须审测试记录。补一句"能脚本生成的符号、封装、3D 模型必须脚本生成"。

**修改规矩 8（工具架构）**
在"新增模块 = 新增一个 JSON 文件"后补：有默认值的字段不进 `required`，推导字段由规则层单独计算；区块摆放写"相对主板锚点偏移"，不写绝对坐标（02 §三.6）。

**修改规矩 2（唯一真相）**
补一句：集成板生成后用引擎导出网表与连线表做集合比对（Jaccard 相似度），不以"脚本跑完"为成功（02 §三.5）。

**路线图"近期"补一项**：实测嘉立创复用模块与子原理图（层次原理图）两条路哪条能被脚本稳定调用（见第 6 节）。

## 6. 调研之间的矛盾或存疑点

1. **ICS-43434 麦克风已停产**（04 §二.4，Adafruit 与立创商城均标注）：直接影响现有 `audio-ics43434-max98357-10p` 模块包。替代料 SPH0654LM4H 是否引脚兼容——**待核实**。
2. **区块载体未定**：指南规矩 6 原设想用"子原理图"做区块隔离，01 调研首选"复用模块"（同时带原理图 + PCB 布局）。两者能否被脚本稳定创建——**待核实**，需按路线图近期第 2 项实测后定。
3. **BTS7960 参数矛盾**（04 §二.3）：中文博客引脚顺序、导通电阻互相矛盾，只能信原厂数据手册；现有插排包只涉及 8 根控制线不受影响，做集成板版前必须重核数据手册。Infineon 官方参考设计——**待核实**。
4. **AMS1117 压差**两来源分别写 1.1–1.3 V 与 1.3–1.5 V（04 §二.2）——**待核实**，集成板电源区块按较大值留余量。
5. **许可证冲突**：OSHWLab 平台声明开源工程"仅供学习交流，不含商业使用"（05 §二），而我们推荐 CERN-OHL-W 允许商用。若同时在 OSHWLab 发布，以该页标注协议为准——**待核实**。
6. **OSHWLab "无 Fork、改进无法回流"**来自已 404 的搜索摘要（04 §一.2）——**待核实**；不影响我们自建反馈渠道的决定。
7. **L0~L4 分级**是 03 调研归纳的行业惯例，不是正式标准；我们采用后要自行定义每级证据要求。
8. 嘉立创是否有命令行跑 DRC 的接口（03 §三.6）——**待核实**，决定规矩 7 的"回读核对"能否全自动。

## 7. 引用来源

**01-模块化接口生态与EDA复用机制**：Qwiic 仅 3.3V https://learn.sparkfun.com/tutorials/i2c/all ；Grove 无类型标识 https://wiki.sipeed.com/soft/maixpy/zh/modules/grove/ ；Pmod 分型 https://en.wikipedia.org/wiki/Pmod_Interface ；Feather 鼓励兼容 https://learn.adafruit.com/adafruit-feather/feather-specification ；复用模块三者靠名称关联 https://prodocs.easyeda.com/cn/reuse-block/place-reuse-block/index.html ；I2C 上拉并联失效 https://m.blog.csdn.net/weixin_34166847/article/details/92327912

**02-KiCad自动化与AI做EDA项目**：引脚封闭本体与分层校验 https://arxiv.org/html/2602.00510v2 ；按引脚名连接 https://arxiv.org/abs/2605.30345 ；JSON 文本化与 schema_version https://arxiv.org/abs/2606.23704 ；回读网表比对 https://arxiv.org/abs/2607.05915

**03-开源硬件许可与验证体系**：OSHW 定义须提供原生文件 https://www.oshwa.org/definition/ ；OSHWA 认证要求 https://certification.oshwa.org/requirements.html ；文档清单与推荐许可 https://certification.oshwa.org/process/documentation.html ；CERN-OHL https://cern-ohl.web.cern.ch/ ；VLNV https://github.com/olofk/fusesoc ；验证徽章 https://github.com/LibreSolar/bms-c1 ；不可变仓库 https://zenodo.org/records/3356702

**04-社区贡献模式与成熟参考设计**：KiCad 库贡献流程 https://kicad.org/libraries/contribute/ ；KLC 规范 https://klc.kicad.org/ ；自查工具 https://gitlab.com/kicad/libraries/kicad-library-tools ；OSHWLab 发布 https://oshwhub.com/posts/196f82765a1a445ca2cbf1ec12ec61d9 ；Seeed Fusion https://www.seeedstudio.com/fusion.html ；Adafruit 发布风格 https://learn.adafruit.com/adafruit-max98357-i2s-class-d-mono-amp/pinouts ；ICS-43434 停产 https://www.adafruit.com/product/6049 ；AMS1117 https://www.lcsc.com/blog/ams1117-voltage-regulator-complete-guide/ ；BTS7960 https://pdf.elecfans.com/INFINEON/BTS7960.html

**05-贴片代工工具链与国内生态**：OSHWLab 发布流程 https://oshwhub.com/posts/25e020b3b50b4d3a9d5c0b328add3f84 ；平台知识产权声明 https://oshwhub.com/eda_jaspfutsn/xiaozhi-intelligent-chat-robot ；双方案并行 https://www.szlcsc.com/info/15680.html ；Gravity 防反插三分类 https://www.dfrobot.com.cn/goods-1267.html ；KiBot 配置即清单 https://github.com/INTI-CMNB/KiBot ；InteractiveHtmlBom（交互式 BOM）https://blog.csdn.net/gitblog_00616/article/details/155180197

**06-自动化架构简化与专用小模型**：JSON Schema 默认值陷阱 https://github.com/rjsf-team/react-jsonschema-form/issues/2980 ；CUE 约束累加 https://cuelang.org/docs/concept/how-cue-works-with-json/ ；精准到字段的纠错闭环 https://developer.aliyun.com/article/1778515/
