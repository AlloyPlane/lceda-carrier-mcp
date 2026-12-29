# 总结C：验证等级、首批参考设计、贴片代工

> 2026-12-29。只综合 01~06 调研与现有 7 个模块包；元件参数仅抄调研，缺的标"待查数据手册"；未能确认的标"待核实"。

## 1. 一句话结论

把现有"针序/机械"两个布尔标签升级为四级 `verifiedLevel`（证据绑定板版本、改版自动降级），首批 5 个区块按"官方资料来源等级"录入并全部从 L0 起步，贴片链路以"导出四件套 → 独立复核 → 选料守卫 → 看工厂预览图 → 收板回填旋转修正表"为固定流程。

## 2. verifiedLevel 分级表

术语：**boardRev**（板版本号，每改一次线路加 1）；**testEvidence**（测试证据字段）；**ERC/DRC**（电气规则检查/设计规则检查，软件自动找悬空脚、线太细等问题）；**FCT**（功能测试，给板子通电跑功能）。

| 等级 | 定义白话 | 必附证据（testEvidence） | 板上 / 报告提示语 | 升级条件 |
|---|---|---|---|---|
| L0 reference-only | 只照参考图纸画过，没仿真没打板 | `sourceLevel`（official/datasheet/community）、`sourceUrl`、`datasheetUrl`、`boardRev` | 板上丝印"参考图 未实测"；报告 warning"L0 仅参考" | 提交 L1 证据 |
| L1 simulated | 软件 ERC/DRC 零违规，仿真跑通，没做实物 | 上述 + `ercDrcReport`（JSON 路径）、`simReport`（仿真文件 + 结果摘要）、`testDate` | 板上丝印"L1 仿真"；报告"L1 仿真通过，未实测" | 提交 L2 实测报告 |
| L2 board-tested | 真打板、焊好、逐项实测通过 | 上述 + 第 5 节实测报告（文件路径、日期、测试项清单、照片路径、示波器曲线）、`boardRev` 必须与报告一致 | 板上只印板版本号；报告"board-tested@revX" | 同一 boardRev 连续 ≥5 片贴片全部通过 FCT |
| L3 small-batch | 小批量贴片一致性好，可放心复用 | 上述 + 贴片订单号、旋转修正表回填记录、5 片测试记录、复刻成本 | 报告"small-batch" | 改版后从 L2 重升 |

规则（借鉴 Libre Solar 徽章绑版本、OSHWA 按版本绑证据，调研03 二节）：
- `boardRev` 变化 → 自动降回 L0，旧证据保留为历史记录，不可沿用。
- 仿真不能证明引脚接对（调研02 [13]），所以 L1 必须含 ERC/DRC 报告，仿真只是加分项。
- 未达标：MCP 默认拦截；用户显式放行字段 `allowUnverifiedLevel: true`，板上自动印提示语，报告固定输出 warning。
- 发布的模块包存只读快照（版本哈希），证据与快照绑定（调研03 三节第 7 条）。

**与现有字段映射**（插排包是"插座"，核实对象是实物针序与孔位，不是电路）：

| 现有字段组合 | 等价等级 | 含义 |
|---|---|---|
| pinoutVerified=true 且 mechanicsVerified=true | L2-socket | 针序与机械尺寸均对实物照片核实 |
| mechanicsVerified=true，pinoutVerified=false | L0-socket | 尺寸确定、针序待核（丝印"针序待核"） |
| 两者皆 false | L0-socket | 孔数与针序均待核（丝印"孔数待核"） |

旧字段保留一个版本周期，规则层自动换算成 `verifiedLevel`，新包直接写新字段。

## 3. 首批 5 个区块参考设计表

| 区块 | 来源 URL | 关键参数（仅抄调研） | 布局要点 | 验证状态 | 存疑点 |
|---|---|---|---|---|---|---|
| 5V/3.3V 稳压（AMS1117） | https://www.lcsc.com/blog/ams1117-voltage-regulator-complete-guide/ ；https://pdf.elecfans.com/p/5189403.html | 输入输出各 10 µF 钽电容并联 100 nF 陶瓷；输出电容 ESR 须 0.3–22 Ω，低 ESR 陶瓷（<~50 mΩ）可能振荡需串 1–3 Ω；压差 1.1–1.3 V；5→3.3 V、0.8 A 耗散 1.36 W，SOT-223 θJA≈60 °C/W（环境 40 °C 结温约 122 °C），铺 1 cm² 铜箔降至 35–40 °C/W | 输入输出铺铜散热，输出电容靠近引脚 | 调研判断：数据手册官方，社区常用但常忽略 ESR 与散热；本项目 L0 | 5V 这一级（USB/电池输入）的来源调研未覆盖，待查数据手册；ESP32-S3 要求 3.3 V ≥500 mA，需先算热 |
| ESP32-S3 最小系统 | https://docs.espressif.com/projects/esp-hardware-design-guidelines/zh_CN/latest/esp32s3/schematic-checklist.html ；https://docs.espressif.com/projects/esp-dev-kits/zh_CN/latest/esp32s3/esp32-s3-devkitc-1/user_guide.html | 3.3 V ≥500 mA；入口 ESD + ≥10 µF；VDD3P3_CPU（46 脚）、VDD3P3_RTC（20 脚）各就近 0.1 µF；VDD_SPI 0.1 µF + 1 µF（不可更大）；干路 10 µF + 1 µF 并 LC 滤波，电感 ≥500 mA；CHIP_PU 10 kΩ + 1 µF，复位脉宽 ≥50 µs；晶振 40 MHz ±10 ppm，XTAL_P 初始串 24 nH；UART TX 串 499 Ω；USB（GPIO19/20）预留 22/33 Ω串阻；触摸脚串 470 Ω–2 kΩ | 去耦紧贴电源脚；USB 串阻靠近芯片 | 调研判断：乐鑫官方检查清单 + DevKitC-1 公开图纸；本项目 L0 | 用 WROOM-1 模组还是裸芯片（ESP32-S3-WROOM-1）调研未定，裸芯片射频布局待查数据手册 |
| BTS7960 电机驱动 | https://pdf.elecfans.com/INFINEON/BTS7960.html ；https://wk.baidu.com/view/a8413c2bab114431b90d6c85ec3a87c240288a2e | 芯片引脚 1 GND、2 IN、3 INH、4/8 OUT、5 SR、6 IS、7 VS；RDS(on) 典型 16 mΩ；额定 43 A；V_IS = I_load/8.5（R_IS=1 kΩ）；故障时 IS 约 4.5 mA；SR 脚电阻设定压摆率；两片组成 H 桥 | 功率路径大电流铺铜；VS 去耦靠近芯片 | 调研判断：数据手册官方；官方参考设计未检索到；中文博客引脚与参数互相矛盾不可信；本项目 L0 | Infineon 官方参考设计待核实（核实方法：Infineon 官网 BTS7960 产品页下载 datasheet 与参考设计） |
| ICS-43434 + MAX98357A | https://learn.adafruit.com/adafruit-max98357-i2s-class-d-mono-amp/pinouts ；https://www.adafruit.com/product/6049 ；https://item.szlcsc.com/6577565.html | MAX98357A：Vin 2.5–5.5 V（推荐 5 V，供电 ≥800 mA）；扬声器 ≥4 Ω；5 V/4 Ω 输出 3 W；GAIN 脚 100 kΩ 到地 15 dB、接地 12 dB、悬空 9 dB、接 Vin 6 dB、100 kΩ 到 Vin 3 dB；SD 脚 <0.16 V 关断、0.16–0.77 V 为 (L+R)/2、0.77–1.4 V 右声道、>1.4 V 左声道；无需 MCLK。ICS-43434：供电 1.65–3.63 V，底部进声需 PCB 开声孔，L/R 脚接地为左声道；社区接线：麦克风数据线串 33 Ω，SD 脚 100 kΩ 上拉 | 麦克风开声孔避开功放；共享 BCLK/WS | 调研判断：Adafruit 官方；精确去耦值待核实（看 Adafruit 原理图）；本项目 L0 | ICS-43434 已停产（Adafruit 与立创商城均标注），替代 SPH0645LM4H；核实方法：立创商城料号页看"生命周期"状态 + TDK/InvenSense 官网产品页 |
| ES8311 + NS4150B | https://docs.espressif.com/projects/esp-adf/en/latest/multimedia-boards/dev-boards/user-guide-esp32-s3-korvo-2.html ；https://dl.espressif.com/dl/schematics/SCH_ESP32-S3-Korvo-2_V3.1.2_20240116.pdf ；https://www.espressif.com/sites/default/files/documentation/esp32_audio_design_guidelines__en.pdf | Korvo-2 引脚：MCLK GPIO16、I2C SDA GPIO17、SCL GPIO18、DSDIN GPIO8、SCLK GPIO9、LRCK GPIO45、PA_CTRL GPIO48、ES7210 SDOUT GPIO10；音频电源与数字电源独立；AEC 参考信号默认取 ES8311 DAC 输出，可改走功放输出经 ES7210 MIC3（电阻 NC 预留） | 独立音频电源域；保留 AEC 预留 | 调研判断：乐鑫官方量产板，原理图/PCB 公开；本项目 L0 | NS4150B 参数、ES8311 去耦值调研未收录，待查数据手册；Korvo-2 用 NS4150B 还是其他功放待核实（看原理图 PDF） |

**两条特别核对结论**：
- ICS-43434 停产：对现有 `audio-ics43434-max98357-10p` 插座包无直接影响（插座接的是用户手里的成品转换板，板上有芯片就能插）；对集成板区块影响大——新画的区块必须改用替代料 SPH0645LM4H，并把该料号的生命周期状态作为入库门槛。
- BTS7960 中文资料有错：现有 `bts7960-ctrl-2x4` 的 pinMap（RPWM/LPWM/R_EN/L_EN/R_IS/L_IS/VCC/GND）来源是"网查 + 封装交叉脚号推得"，正是调研判定不可信的那类来源，所以 `pinoutVerified: false` 是对的，必须拿实物模块丝印照片逐脚核对。集成板区块的芯片引脚（1~7 脚定义）以数据手册为准，与模块控制排针的信号顺序是两回事，不要混用。

## 4. 贴片代工（SMT，工厂用机器把元件焊到板上）流程

术语：**Gerber**（每层铜箔/阻焊/丝印的工厂通用文件）、**CPL/坐标文件**（每个元件的位置、层、旋转角）、**基础库/扩展库**（嘉立创常备料 / 需临时购料的元件库）、**DFM**（可制造性分析）。

### 4.1 步骤清单
1. 选料守卫：模块包内每个元件带 `lcsc`，默认只允许基础库；引用扩展库时 MCP 提示"换料费/种"并要求确认（调研05 [16][17]）。
2. 导出四件套：Gerber、钻孔文件（Excellon）、BOM（列头精确为 `LCSC Part #`，否则上传失败 [21]）、坐标文件（Designator/Mid X/Mid Y/Layer/Rotation [1]）。固定输出目录 `gerber/`、`bom.csv`、`pos.csv`，坐标与 Gerber 用同一原点 [2]。
3. 独立复核：用 Gerber 查看器（gerbv 或嘉立创 EDA 扩展）逐层过一遍，确认无空层、焊盘无丢失 [4][5]。
4. 下单：上传四件套 → 核对每个料号"当前可贴"（基础库会临时下架 [19]）→ 看工厂预览图核对旋转与位置 → 确认订单。5 片板最少贴 2 片 [18]。
5. 收板：按第 5 节模板填实测报告 → 回填旋转修正表 → 升级 verifiedLevel。
6. 嘉立创 EDA 专业版自带一键导出并下单 PCB 与 SMT [3]；MCP 的"导出四件套"命令可直接调用该导出，并以独立查看器复核（嘉立创 CLI 是否支持脚本导出：待核实）。

### 4.2 旋转修正表格式（存进模块包 `rotationFix` 数组，字段语义沿用 Fabrication Toolkit 的 `rotation_offset` / `position_offset` [9]）

| 字段 | 含义 | 示例 |
|---|---|---|
| footprintFamily | 封装族 | SOT-23 |
| lcsc | 料号（具体到元件） | Cxxxxx |
| libType | 基础库 / 扩展库 | 基础库 |
| edaRotationDeg | EDA 导出的角度 | 0 |
| fixOffsetDeg | 修正值（+90 / +180 / 0），最终角 =(导出角+修正) mod 360 | 90 |
| positionOffsetMm | 位置修正 [x, y] | [0, 0] |
| verifiedOn | 核实日期与依据（工厂预览图 / 实物） | 2026-xx-xx 工厂预览图 |
| boardRev | 在哪版板上核实的 | 1 |

首次贴片后回填；调研提示 SOT-23 系列与 QFN 常需 +90°/+180°，对称阻容的 180° 错误可能漏审，属社区经验，逐封装核实 [20][21]。

### 4.3 贴片前检查清单
- [ ] BOM 列头 `LCSC Part #` 拼写正确，每个料号在嘉立创下单系统显示"当前可贴"
- [ ] 扩展库料号已确认并知悉换料费（按种类计）
- [ ] 坐标文件与 Gerber 原点一致
- [ ] 独立 Gerber 查看器逐层检查无空层、焊盘无丢失
- [ ] 工厂预览图逐件核对旋转与位置，重点二极管/LED/IC/SOT-23/QFN
- [ ] 自定义封装核对 1 脚方向
- [ ] 阻容规格已合并，减少料号数
- [ ] 压缩包只含制造文件，板框在机械层
- [ ] 模块包 verifiedLevel 与放行字段已确认，板上提示语与等级一致

## 5. 打板实测报告模板

```markdown
# 打板实测报告
- 区块/模块包 ID：
- boardRev：
- verifiedLevel（本次申报）：L2 board-tested
- 测试日期：
- 贴片订单号 / 打样批次：
- 原理图 / PCB 源文件路径：
- 照片路径（正面 / 反面 / 关键区域）：
- 示波器或万用表曲线截图路径：

## 测试项
| 序号 | 测试项 | 预期 | 实测 | 结果(通过/失败) | 备注 |
|---|---|---|---|---|---|
| 1 | 电源电压 | | | | |
| 2 | 静态电流 | | | | |
| 3 | 核心功能 | | | | |
| 4 | 温升（满载 10 分钟） | | | | |
| 5 | 区块间端口连通 | | | | |

## 问题与改动
- 发现的问题：
- 需改动的元件/走线（改动即 boardRev+1，等级降回 L0）：

## 贴片回填
- 旋转修正表是否回填：是/否（回填条目数：）
- 缺料/换料记录：

结论：通过 / 不通过   核对人（代号）：
```

## 6. 对现有 7 个模块包的影响清单

| 包 | 要改什么 |
|---|---|
| 全部 7 个 | 新增 `verifiedLevel` + `testEvidence`（含 `sourceLevel`、`sourceUrl`、`datasheetUrl`、`boardRev`），旧 `pinoutVerified` / `mechanicsVerified` 保留并由规则层换算；每个元件实例新增 `libType`，为首次贴片预留 `rotationFix` |
| esp32-s3-devkitc-1-44p | 标 L2-socket（两字段均 true）；`sourceLevel: official`，补 `datasheetUrl` 为 DevKitC-1 用户指南 URL |
| bts7960-ctrl-2x4 | 保持 L0-socket；`pinoutNote` 补一句"中文资料引脚互相矛盾，须实物丝印照片核对"；`sourceLevel: community` |
| mpu6050-gy521-8p | L0-socket；`sourceLevel: community`；等实物照片 |
| pca9685-16ch-servo | L0-socket；`sourceLevel: official`（Adafruit 6 针参考）但注明国产板可能不同 |
| audio-ics43434-max98357-10p | L0-socket，pinMap 全 null 不变；新增 `lifecycleNote`："ICS-43434 已停产（待核实）"，集成板区块改用 SPH0645LM4H |
| audio-es8311-ns4150b-10p / audio-es7210-es8311-ns4150b-10p | L0-socket，pinMap 全 null 不变；`sourceLevel: official`，集成板区块参考 Korvo-2 引脚表 |

## 7. 存疑点与引用

待核实清单：
1. ICS-43434 停产状态与 SPH0645LM4H 替代可行性（调研04 二.4）。
2. Infineon BTS7960 官方参考设计是否存在（调研04 二.3）。
3. MAX98357A / ES8311 / NS4150B 精确去耦值（调研04 二.4、二.5）。
4. SOT-23/QFN 旋转偏移角的逐封装数值（调研05 一.3，社区经验）。
5. 嘉立创 EDA 专业版是否有脚本化导出四件套的 CLI（调研03 三.6、05 一.1）。
6. 5V 稳压级来源（调研未覆盖）。
7. 嘉立创复用模块是否有直接 API（调研01 二.1）。

主要来源（保留原 URL）：
- 调研03：https://github.com/LibreSolar/bms-c1 ；https://certification.oshwa.org/requirements.html ；https://www.cnblogs.com/znlgis/p/19465160
- 调研04：https://docs.espressif.com/projects/esp-hardware-design-guidelines/zh_CN/latest/esp32s3/schematic-checklist.html ；https://www.lcsc.com/blog/ams1117-voltage-regulator-complete-guide/ ；https://pdf.elecfans.com/INFINEON/BTS7960.html ；https://learn.adafruit.com/adafruit-max98357-i2s-class-d-mono-amp/pinouts ；https://dl.espressif.com/dl/schematics/SCH_ESP32-S3-Korvo-2_V3.1.2_20240116.pdf
- 调研05：https://jlcpcb.com/blog/files-needed-for-pcb-assembly ；https://m.jlc.com/portal/q3i10769.html ；https://m.jlc.com/portal/server_guide_19858.html ；https://github.com/JLCPCB/JLCPCB-SMT-Assembly-Components-orientation-fix ；https://github.com/flespark/Fabrication-Toolkit-Zh ；https://skillhub.cn/skills/org-b6kzcl68/jlcpcb
- 调研02：https://arxiv.org/html/2602.00510v2 （仿真不能替代原理图校验）
