# 模块化接口生态与 EDA 复用机制调研

> 调研日期：2026-12-29。只做网络调研，所有结论均附来源；未能核实的标注"待核实"。

## 一、方向 1：开源硬件"模块化接口标准与生态"

术语说明：**排针/排母**（焊在板上的一排金属针脚，两块板靠它们对插连通）；**间距/pitch**（相邻针脚中心距离，常见 2.54mm 即 0.1 英寸）；**防呆**（插头形状不对称，插反插不进去）。

### 1. Arduino Shield（堆叠扩展板）
一句话：最早的"插上去就能用"标准，靠开发板两侧两排 2.54mm 排针堆叠。
规范要点：Uno R3 有上排 D0~D13 数字口、下排 A0~A5 模拟口加 5V/3.3V/GND/RESET，另有 6 针 ICSP（在线烧程序用的 2×3 小排针）；R3 版新增 SDA/SCL 两个 I2C 针。两排排针之间有一处 0.06 英寸的"多余间隙"，是原始设计的失误，社区从 2005 年起被迫接受并固化成标准。
来源：https://store.arduino.cc/products/arduino-uno-rev3-smd ；https://forum.arduino.cc/t/the-pitch-on-the-longer-connector-on-the-r4-is-not-0-1/1152103
教训：引脚功能由软件复用，多个 Shield 抢同一引脚（如 D11~D13 的 SPI）时会打架，官方没有仲裁机制。来源：https://m.blog.csdn.net/weixin_42506884/article/details/156551427

### 2. Adafruit Feather / FeatherWing
一句话：小尺寸（0.9×2.0 英寸）主板 + 羽翼扩展板的堆叠标准，规格完全公开并明确鼓励第三方兼容。
规范要点：底边 16 针、顶边 12 针排针，两排间距必须保持 0.8 英寸，全部 3.3V 逻辑电平；官方规格页写明"鼓励你做兼容产品"。SparkFun 把兼容板叫 Thing Plus，Particle 也出了兼容板。
来源：https://learn.adafruit.com/adafruit-feather/feather-specification

### 3. STEMMA QT / Qwiic（Adafruit 与 SparkFun 共用）
一句话：只用 4 根线的 I2C（一种两线串行通信协议）连接器，两家互认，生态最大。
规范要点：JST SH 1.0mm 间距 4 针，顺序固定 1=GND(黑)、2=VCC 3.3V(红)、3=SDA(蓝)、4=SCL(黄)；连接器本身有极性防呆但无锁扣；每块板放两个座以便菊花链串联；**仅限 3.3V**，接 5V 会烧。I2C 设备地址必须不同，否则冲突。
来源：https://courses.ideate.cmu.edu/16-223/f2026/text/electronics/connectors.html#1 ；https://learn.sparkfun.com/tutorials/i2c/all

### 4. Seeed Studio Grove
一句话：2010 年推出的 4 线通用接口，一个连接器通吃数字/模拟/UART/I2C。
规范要点：4 针 2.0mm 间距带锁扣连接器；线色固定 pin1 黄、pin2 白（两根信号线，按类型当 D0/D1、A0/A1、RX/TX 或 SCL/SDA）、pin3 红 VCC、pin4 黑 GND；VCC 可 3.3V 或 5V 由模块决定。
教训：同一个座子承载多种信号和电压，连接器不提供任何类型标识，插错座子可能直接损坏模块。
来源：https://wiki.sipeed.com/soft/maixpy/zh/modules/grove/ ；https://www.cnblogs.com/apachecn/p/19271079

### 5. mikroBUS（MikroE，Click 板）
一句话：16 针双排 2.54mm 插座，把 MCU 常用外设接口全部固定到指定针脚。
规范要点：两个 1×8 排母；左排 AN、RST、CS、SCK、MISO、MOSI、3.3V、GND，右排 PWM、INT、RX、TX、SCL、SDA、5V、GND；Click 板固定 28.6×25.4mm；官方公开 PDF 规范，板卡引脚与模块功能对应而非与主板对应。
来源：https://cdn.mikroe.com/cms/click-boards/click-board-standard-guidelines-april-2019.pdf ；https://pdf.elecfans.com/p/9525735.html

### 6. Digilent Pmod
一句话：FPGA（可编程逻辑芯片）领域的事实标准，6 针小接口，按信号类型分"型"。
规范要点：标准 6 针 1×6、2.54mm：4 根信号 + 3.3V + GND；12 针双排版可带第二路电源；按引脚功能分 Type 1~6（GPIO、SPI、UART、I2C、H 桥等），便于 MCU 固定外设引脚对接。维基明确指出"并非真正即插即用，仍需软件配置"。
来源：https://en.wikipedia.org/wiki/Pmod_Interface ；https://www.elecfans.com/zt/27711/

### 7. M5Stack
一句话：ESP32 主机 + 上下堆叠的 M5-Bus 30 针总线 + 侧向 Grove 兼容口。
规范要点：M5-Bus 为 2 排 15 针 2.54mm（共 30 针），含 GPIO、SPI、I2C、UART、3V3、5V、BAT；对外 PORT.A/B/C 分别为 I2C、GPIO、UART，均为 Grove 兼容 4 针。官方公开各主机 M5-Bus 引脚表和 PCB 文件用于 DIY 适配模块。
来源：https://docs.m5stack.com/zh_CN/learn/intro ；https://docs.m5stack.com/zh_CN/products/sku/K128

### 8. micro:bit 边缘连接器
一句话：板子下沿的金手指（裸露铜触点）直接插扩展板，5 个大环孔可夹鳄鱼夹。
规范要点：共 25 个触点，含 5 个 4mm 环孔（3 个 GPIO + 3V + GND），其余小触点间距 1.27mm，只有正面有信号；市面通用 80 针 1.27mm 卡缘插座。
来源：https://tech.microbit.org/hardware/edgeconnector/

Snappable Circuits（可掰断拼装的 PCB 连接方式）：本轮未找到可靠一手来源，待核实。

**生态共同做法**：规范文档免费公开（Feather 规格页、mikroBUS PDF、micro:bit 硬件页）；官方公开鼓励第三方兼容并公布兼容名单（Feather）；连接器选通用件（JST SH/PH）降低门槛；提供库/驱动让模块"插上即可调用"（mikroSDK、Qwiic 库）。

## 二、方向 2：EDA 里的"电路区块复用"机制

术语说明：**位号**（元件编号，如 R1、U3）；**网表**（"哪个引脚连哪个引脚"的清单）；**端口**（区块对外的连接点）；**PCB 布局布线**（元件在板上的摆放与铜线走向）。

### 1. 嘉立创EDA专业版"复用模块"（与我们最直接相关）
原理：顶部菜单 文件→新建→复用模块，生成一个特殊工程，内含**模块符号 + 模块原理图 + 模块 PCB**，三者靠**名称**关联。在模块原理图里把对外网络替换成"端口"，再 设计→生成/更新模块符号，端口自动变成符号引脚。从底部"库→复用模块"放到原理图后转 PCB，PCB 自动带上模块已有布局布线。
位号：有自动位号分配，导入时若与原理图重复会自动重新分配。
隔离：层次图不能循环嵌套。
坑：① 三者靠名称关联，单独改名就断链；② 直接在 PCB 里放复用模块，原理图与 PCB 网表**不会关联**，必须从原理图放。
自动化：专业版提供前端 JS 扩展 API（SCH_、PCB_、LIB_、DMT_、SYS_ 等类），支持 CLI，官方称可通过脚本/AI 操作客户端。复用模块的创建/放置是否有直接 API 封装：待核实。
来源：https://prodocs.easyeda.com/cn/reuse-block/file-new-reuse-block/index.html ；https://prodocs.easyeda.com/cn/reuse-block/place-reuse-block/index.html ；https://prodocs.easyeda.com/cn/pcb/design-update-place-and-route-from-reuse-template/ ；https://prodocs.lceda.cn/cn/api/guide/

### 2. KiCad 8/9/10
- 层次原理图：每张子图是一个"图纸符号"，子图内局部标签只在本图有效，想出去必须放层次标签；全局标签跨全工程同名即连。来源：https://haitch.diy/engineering/errors/kicad/kicad-global-label-only-appears-once-in-the-schematic-affa558e3f ；https://jlcpcb.com/hk/blog/hierarchical-schematic-pcb-layout#1
- KiCad 9 新增：原理图**设计块**库（可复用原理图块）、多通道设计工具（子图复制多份后 PCB 里"生成布置规则→复刻布局"，一次布线复制到所有通道）、IPC API（进程间通信接口，将取代 Python 封装）。来源：https://juejin.cn/post/7477534327876059177 ；https://www.elecfans.com/article/6422895.html
- KiCad 10 设计块扩展到 PCB，存于 .kicad_blocks 库，可"原理图+PCB 布局"成组保存；放置时有"保留现有批注"选项，不勾则自动重新编号。来源：https://www.elecfans.com/article/7641257.html
- KiCad 多实例位号与网络名自动加实例前缀的具体规则：待核实。

### 3. Altium Designer
- Snippets（片段）：原理图片段和 PCB 片段**分别**保存、互不关联，适合小段电路。
- Reuse Blocks（复用块）：需连接 Workspace（云端工作区），一个块同时含原理图和 PCB，放到原理图后 ECO（工程变更单）时自动把 PCB 布局带到 PCB。
- 嵌套/多通道：图纸符号的位号字段用 Repeat(名,1,4) 可引用同一子图 4 次，每通道独立位号。
- 坑：多次贴同一 Snippet 导致位号重复需重新编号；多个片段共用同名 Port 意外短路。
来源：https://www.altium.com/cn/documentation/altium-designer/schematic/design-reuse/reuse-blocks-snippets ; https://www.elecfans.com/article/8072993.html ；https://blog.csdn.net/weixin_42588555/article/details/156282578 ；https://www.altium.com/cn/documentation/altium-designer/quicknav-schematic-design-objects?version=18.0

### 4. OrCAD Capture
原理：Place→Hierarchical Block 放层次块，Implementation Type 选 Schematic View 指向子图；子图内用 Place→Port 定义接口，层次块上自动出现同名引脚；复制层次块即得多实例，改子图全部同步。另支持平坦式多页 + 跨页连接器。
自动化：9.2 起内置 TCL 解释器，对象模型含 Hierarchical Block、Net 等，可脚本遍历。
来源：https://www.elecfans.com/zt/145892/ ；https://wenku.csdn.net/doc/7t04nkmy65jw

### 哪种最适合"把成熟电路当积木"
首选**嘉立创EDA专业版复用模块**：它是本轮唯一同时携带原理图 + PCB 布局布线、自动处理位号、且我们工具已在驱动该软件的机制。KiCad 10 设计块思路相同，可作参考。Altium Reuse Block 功能等价但依赖 Workspace。Snippets/片段类只是复制粘贴，不是真正的模块。

## 三、对我们可直接借鉴的 8 条

1. 照 Qwiic 做法，给连线表每个端口加 `voltage`（允许电压）、`connector`（连接器型号）、`keyed`（是否有防呆）字段，工具在连线前校验电压一致。
2. 照 mikroBUS/Click 规范 PDF，为每个电路区块出一页"区块卡"：引脚表、机械尺寸、版本号、适用电压，放仓库公开。
3. 照 Pmod 的 Type 分型，给端口加 `type`（I2C/SPI/UART/GPIO/POWER），工具拒绝类型不匹配的连线并给出原因。
4. 照 Feather 规格页"鼓励兼容"的做法，在文档里明确第三方可自制区块，并维护一份已验证区块列表。
5. 用复用模块做区块载体：区块 = 符号 + 原理图 + PCB，端口名必须等于符号引脚名，三者名称一旦定下禁止改动（避免断链）。
6. 区块必须从原理图侧放置再转 PCB，禁止直接往 PCB 放（否则网表不关联）。
7. 照 KiCad 多通道思路，同一区块多次实例时，连线表用 `实例名/端口名` 引用，位号和网络名由工具自动加实例前缀。
8. 照 Altium 教训，区块内部只用局部标签，对外端口名统一加区块前缀（如 `USB_CC1`），防止两个区块意外连成同一网络。

## 四、看到的坑 / 教训

1. **标准里的失误会被永久继承**：Arduino 两排排针多出 0.06 英寸，二十年无法修正。我们的 JSON 格式第一版就要把间距、原点、坐标系定死。
2. **一个接口通吃所有信号是灾难**：Grove 同一座子承载 3.3V/5V 与四种信号，插错即烧；Qwiic 砍到只做 3.3V I2C 反而做成最大生态。端口定义要"窄而明确"。
3. **没有引脚仲裁机制**：Arduino Shield 各自为战，叠加时抢引脚无人管；工具应在拼板前做一次"资源冲突检查"。
4. **I2C 上拉电阻重复**：每块 Qwiic 板自带 4.7kΩ 上拉，串联多块后并联阻值过低总线失效；同类区块的公共电阻要做成可配置项，只允许一处启用。
来源：https://m.blog.csdn.net/weixin_34166847/article/details/92327912 ；https://www.cnblogs.com/apachecn/p/19271079

## 五、来源列表

- https://store.arduino.cc/products/arduino-uno-rev3-smd
- https://forum.arduino.cc/t/the-pitch-on-the-longer-connector-on-the-r4-is-not-0-1/1152103
- https://m.blog.csdn.net/weixin_42506884/article/details/156551427
- https://learn.adafruit.com/adafruit-feather/feather-specification
- https://courses.ideate.cmu.edu/16-223/f2026/text/electronics/connectors.html#1
- https://learn.sparkfun.com/tutorials/i2c/all
- https://wiki.sipeed.com/soft/maixpy/zh/modules/grove/
- https://www.cnblogs.com/apachecn/p/19271079
- https://cdn.mikroe.com/cms/click-boards/click-board-standard-guidelines-april-2019.pdf
- https://pdf.elecfans.com/p/9525735.html
- https://en.wikipedia.org/wiki/Pmod_Interface
- https://www.elecfans.com/zt/27711/
- https://docs.m5stack.com/zh_CN/learn/intro
- https://docs.m5stack.com/zh_CN/products/sku/K128
- https://tech.microbit.org/hardware/edgeconnector/
- https://prodocs.easyeda.com/cn/reuse-block/file-new-reuse-block/index.html
- https://prodocs.easyeda.com/cn/reuse-block/place-reuse-block/index.html
- https://prodocs.easyeda.com/cn/pcb/design-update-place-and-route-from-reuse-template/
- https://prodocs.lceda.cn/cn/api/guide/
- https://haitch.diy/engineering/errors/kicad/kicad-global-label-only-appears-once-in-the-schematic-affa558e3f
- https://jlcpcb.com/hk/blog/hierarchical-schematic-pcb-layout#1
- https://juejin.cn/post/7477534327876059177
- https://www.elecfans.com/article/6422895.html
- https://www.elecfans.com/article/7641257.html
- https://www.altium.com/cn/documentation/altium-designer/schematic/design-reuse/reuse-blocks-snippets
- https://www.elecfans.com/article/8072993.html
- https://blog.csdn.net/weixin_42588555/article/details/156282578
- https://www.altium.com/cn/documentation/altium-designer/quicknav-schematic-design-objects?version=18.0
- https://www.elecfans.com/zt/145892/
- https://wenku.csdn.net/doc/7t04nkmy65jw
- https://m.blog.csdn.net/weixin_34166847/article/details/92327912
