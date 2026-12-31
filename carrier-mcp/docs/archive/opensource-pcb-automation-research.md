> **归档说明（2026-12-31）**：本文件为历史研究原稿（全文留档未删改正文），结论已被根目录《电路板演进与工具链优化路线图.md》收敛裁决。日常执行请以正式路线图与本文件同级目录下的精炼卡为准。

# 开源 PCB 自动化（MCP + Skill 驱动 EDA）源码调研报告

- 调研日期：2026-12-31（文中所有 GitHub 星数、最近推送时间、默认分支、协议识别均于当日通过 GitHub API 查询，LICENSE 原文以仓库文件逐一核对，不以 README 徽章或 GitHub 摘要字段为最终依据）
- 调研对象：外部智能体通过 MCP + Skill 自动驱动嘉立创 EDA（EasyEDA Pro / LCEDA Pro）或同类 EDA 画扩展板、插排/电源载板 PCB 的开源实现
- 对照项目：`lceda-carrier-mcp` v1.2.0（`package.json` 声明 MIT，`type: module`，零运行时依赖，7 个 MCP 工具 / 3 个 MCP 提示词 / 2 组文档 Resource，配套 `skills/lceda-carrier/SKILL.md`）
- 本地源码缓存：所有外部仓库源码均以 tarball 解压或 `gh api` 单文件只读方式保存在 `D:\lxtx\research-pcb\src\<owner>__<repo>\`（压缩包在 `D:\lxtx\research-pcb\archives\`），未运行其中任何脚本、`npm install`、`pip install` 或构建命令。Windows 用户查看路径时用 `D:\lxtx\research-pcb\src\...` 即可。下文引用文件路径一律写**仓库相对路径**。
- 边界说明：本报告只新增这一个文件，未修改 `D:\扩展板` 下任何已有代码、Skill 或文档；未执行 git 操作；未启动或连接嘉立创 EDA。

---

## 本质判断（先给结论）

**“让 AI 画好一块带大电流电源与多路隔离供电的扩展板”，别人已经验证可行的路线不是“给 AI 更多工具”，而是“把电路意图收敛成小而确定的中间表示（IR），由确定性的布线/几何算法执行，再用独立于网络名的几何连通与物理规则做服务端硬门控，最后把经验铁律写进 Skill”。**

换句话说：**瓶颈不是 MCP 工具数量，而是布线后处理、物理电流核算、以及“防止模型把没干成说成干成了”的门控。**

用「不是 A 是 B」把我们和主流开源路线对照：

| 维度 | 常见开源做法（现象） | 已被源码验证更好的做法（本质） | 我们现状与差距 |
|---|---|---|---|
| 布线入口 | 调一下 EDA 自带 `autoRouting` 就宣布完成（hyl64/jlcmcp、多数 KiCad MCP） | 自带八方向 A* + 局部重布/后处理（KiCadRoutingTools），或自带布线器（tscircuit、VLab `easyeda_mcp`），外部自动布线只作补充（官方 `eext-freerouting-intergration`） | 我们已有 `lib/octoRouter.mjs`（八方向、转弯代价、线宽回退），比纯靠 `autoRouting` 强；缺的是**布线后几何清理**和**降级线宽显式上报** |
| 走线“好看、少碎弯” | 生成后不做几何后处理，或靠模型肉眼盯截图 | 专门的后处理流水线：去无用/合并同网过孔、45° 路径拉直、局部 ≤6 段窗口替换非八方向线、共线点合并（tscircuit 四个 MIT 子包；KiCadRoutingTools `clean_angles.py`；eda-agent `lanes.py`） | `routeOcto` 有 `turn45`/`turn90` 代价，但没有独立的**后清理 pass**；网格搜索出来的折线容易留小台阶和近 45° 微偏角 |
| 大电流线宽与电源完整性 | README 写“支持电流计算”，源码里把一段网络所有线宽相加再套公式（jlcmcp 源码实证，物理上错误） | 宽线加粗 + 焊盘颈部细线限长（`power-trace-expander`），细颈段首尾串成链审计（`power_audit.mjs`），离散铜皮电导网格算真实电流密度 A/mm 热点（`current_check.py`） | 我们有 `suggestTraceWidthMm` 和 `analyzePowerRailSafety`（查 5V 支路共铜短路），但**不查一条 5V 支路上最细瓶颈段的连续长度与位置** |
| 布线后核对 | 只信 DRC，或只数 `trackCount > 0`（jlcmcp `checkConnectivity`） | 四路互证：网表逐脚一致 + 几何铜皮并查 + DRC（重铺铜后按集合差对比基线）+ GND 铜皮并查成一块（`kicad-pcb-workflow` 十道门） | 我们的**四重核对 + 纯铜几何并查 + `viaBridge` 过孔 `No Connection` 搭接修复**在同类里属于第一梯队，方向完全正确，应继续保持硬门槛 |
| 工具与 Skill 分工 | 59~650 个平铺工具，或者 MCP 工具内部再套一个 LLM（jlcmcp `pcb_agent`） | 官方明确拆成两份：知识 Skill（`easyeda-api-skill`，1446 星，只讲 API 签名与坑）+ 执行端（`eext-run-api-gateway`，13 个按域聚合工具） | 我们 **7 工具 / 3 提示词 / 2 组 Resource** 的收敛契约是对的，不需要扩张工具数量，只需增强返回结构与内部算法 |

---

## 一、一句话结论与全景对照表

**一句话结论：真正值得我们拆源码借鉴的，是嘉立创官方 Apache-2.0 双件（`eext-run-api-gateway` 的返回契约/命令组回滚/作业式布线，`eext-freerouting-intergration` 的 DSN/SES 外部独立进程桥）、tscircuit 一票 MIT 后处理子包（电源加粗、过孔清理、45° 简化、丑线检测、位图短路）、MIT 的 `KiCadRoutingTools` 与 `hminhphi/kicad-pcb-workflow`（八方向拉直倒角、细颈链审计、GND 铜皮图、电流密度场），以及 Apache-2.0 的 `salitronic/eda-agent`（兼容 EasyEDA Pro 的快照恢复、防斜穿缝与转弯代价、服务端阶段门控）；星数最高的几个“概念很火”项目（`jlcmcp`、`atopile` 的导入链、`easyeda2kicad.py`）反而是宣传大于内核或暗藏 AGPL/GPL 传染的典型。**

### 1.1 开源协议与商用结论速查表

先把协议黑话翻成白话，后面所有“能不能抄”都按这个表判：

| 协议 | 白话含义（传染性触发点） | 能否商用 | 装进我们 MIT 项目的合法姿势 |
|---|---|---|---|
| **MIT** | 随便用、改、卖；唯一硬义务是**副本或实质部分里保留原作者版权声明和许可声明** | 可商用，闭源也可 | A 档：可直接装依赖或抽源码（抽源码时保留版权头，并把原许可文本收进 `THIRD_PARTY_NOTICES.md` 或 `LICENSE-THIRD-PARTY`） |
| **ISC** | 和 MIT 几乎一样的宽松协议（措辞更短），同样要求保留版权与许可文本 | 可商用 | 同 MIT（如 `tscircuit/circuit-json` 为 ISC） |
| **Apache-2.0** | 宽松协议 + 明确专利授权（专利授权：作者不能把专利用于告用他代码的人）；若做专利诉讼反诉，授权终止。比 MIT 多三条义务：保留版权/LICENSE、**改动处显著标注“改过”**、上游有 `NOTICE` 文件则必须一并分发 `NOTICE` 内容 | 可商用，闭源也可 | A/B 档均可：直接抽代码或改写后保留 LICENSE、NOTICE（如 `salitronic/eda-agent` 的 `NOTICE` 写着 `Copyright 2026 George Saliba`）并注明修改。仅参考算法思想自己用 JS 重写公式/流程，则写清“算法参考自…”即可，无强传染 |
| **Boost-1.0 / BSD-2 / BSD-3 / Zlib** | 宽松协议，保留版权声明即可（BSD-3 多一条：不得用作者名字背书宣传） | 可商用 | A/B 档可。注意第三方 C++ 库（如 Boost 协议的 Clipper2）本身宽松，不代表网上别人写的 JS 移植版也是同协议，移植版单独查 LICENSE |
| **MPL-2.0** | 弱传染（文件级 copyleft）：只要求**修改过的 MPL 源文件本身**继续按 MPL 公开源码；把未改的 `.js` 文件当独立文件依赖调用，不会把整个 MIT 项目染成 MPL | 可商用 | 未改文件作为独立依赖引入可行；不要图省事把它的代码揉进我们的 `lib/*.mjs` 大文件里（那样被改的这个文件整体受 MPL 约束，与单文件 MIT 声明冲突） |
| **LGPL-2.1 / LGPL-3.0** | 弱传染（链接级）：动态链接/作为独立库调用不传染主程序，但静态链接进单文件包或改库本身有开源/可替换义务 | 可商用 | 尽量不作为源码合并进纯 JS 包；非要用就作为独立包依赖并保持可替换 |
| **GPL-3.0（及 GPL-2.0+）** | 强传染：**复制、改写、静态合并、作为派生作品一起分发（convey，白话：把代码打包发给用户）**都会要求整个派生作品按 GPL 开源 | 可商用（但闭源商用基本不可行，因为分发时须给源码且允许自由再分发） | **C 档：只看思想、公式、状态机流程，用我们自己的话独立重写，不复制代码行，不 import，不打包进 npm 包**。例外形态：让用户自行安装未修改的独立软件（如 Freerouting），我们通过 localhost HTTP/CLI 进程间通信调用，并参考官方 Apache-2.0 扩展的做法，**不把 GPL 二进制塞进我们的发行包** |
| **AGPL-3.0** | 比 GPL 更狠的强传染：**就算不分发软件，只是修改后通过网络给别人提供服务（SaaS/MCP 远程服务）也触发源码开放义务** | 可商用，但对闭源/专有服务极不友好 | **C 档红线：只看思想，绝不复制代码，绝不 import，绝不作为我们 MIT 包的依赖**。特别警惕“顶层 MIT 仓库的 `package.json`/`pyproject.toml` 传递依赖了 AGPL 包”（`atopile` 实例见第五章） |
| **CC-BY-SA-4.0（带封装例外）** | 创作共用协议，不是软件代码协议。KiCad 官方封装库用它并附了“封装例外”（白话：你拿封装去画自己的板、出 Gerber 卖板子，不要求你的板子开源；但**把封装库本身再打包分发**，仍须保持 CC-BY-SA-4.0 并保留署名） | 用库画板可商用闭源 | 板上调用/引用标识符没问题；把 KiCad `.pretty` 封装文件复制进我们仓库再分发属于“库集合再分发”，必须带许可与署名并按 CC-BY-SA-4.0 提供，不能标成纯 MIT |
| **无 LICENSE 文件** | 法律上默认“保留所有权利”（All rights reserved）：开源可见 ≠ 开源许可，你能看但不能复制、修改、商用 | 商用无授权 | **禁止抄码**。只能看思路后用完全独立的方式重写，且避免实质性相似表达（如逐行翻译） |

> 特别提醒：GitHub API 返回的 `license.spdx_id` 经常因为文件名非标准（如 `LICENCE`）或文件末尾追加了一段小协议而显示 `NOASSERTION`。本次就有两个实例：`yaqwsx/KiKit` 的许可文件叫 `LICENCE`（英式拼写），原文是标准 MIT；`wokwi/easyeda2kicad` 显示 `NOASSERTION`，但 `LICENSE` 原文主体是标准 MIT（Uri Shaked 2019），只是末尾追加了一段 `src/svg-arc.ts` 的 Apache-2.0 声明。反过来，`atopile` 顶层是 MIT，依赖里却藏着 AGPL——**必须查 LICENSE 原文 + `pyproject.toml`/`package.json` 传递依赖，不能只看徽章。**

### 1.2 全景对照表（查询日期均为 2026-12-31）

“与我们相似度”指：在「外部智能体自动画带大电流电源与多路供电域隔离的载板/扩展板 PCB」这个目标上，对方解决的问题、数据通路或算法能直接映射到我们项目的程度（高/中高/中/低/反向参照）。

| 项目名 | GitHub URL | 星数 / 最近推送（查询日 2026-12-31） | 定位 | 开源协议（LICENSE 原文核对） | 商用 / 复用结论 | 与我们相似度 |
|---|---|---|---|---|---|---|
| **easyeda/eext-run-api-gateway** | https://github.com/easyeda/eext-run-api-gateway | 171 / 2026-12-30 | 嘉立创官方新版桥接扩展：HTTP/MCP/CLI + 13 个按域聚合工具 `eda_*` | Apache-2.0 | 可商用可复用；抽码须留 LICENSE 并注意改动标注与 NOTICE（若有） | **高**（我们对接 LCEDA Pro 的官方正路；明确弃用旧 49620 桥） |
| **easyeda/eext-freerouting-intergration** | https://github.com/easyeda/eext-freerouting-intergration | 15 / 2026-12-05 | 嘉立创官方 Freerouting 集成扩展（仓库名 `intergration` 拼写就是这样）：导 DSN → 本地 Freerouting REST API → 导 SES | Apache-2.0（Freerouting 本体 GPL-3.0，不打包） | 扩展代码可商用参考；Freerouting 本体只能让用户自装独立进程，禁打包进 MIT 包 | **高**（替代 LCEDA 自带 `autoRouting` 的官方验证通路） |
| **easyeda/easyeda-api-skill** | https://github.com/easyeda/easyeda-api-skill | 1446 / 2026-12-30 | 嘉立创官方**纯知识 Skill**：182 类/121 枚举/326 接口签名文档，明确不含 bridge，实操指向 `run-api-gateway` | `SKILL.md` frontmatter 写 `license: MIT`，但**根目录无 LICENSE 文件、`package.json` 无 license 字段** | 引用 API 事实（单位、签名）无版权风险；大段复制其 markdown 文档前注意其缺根 LICENSE 的不一致，最好保留来源链接并只摘录必要参数规则 | **高**（证明“知识 Skill + 独立执行桥”的官方分工，且其单位表/失败规则可直接补进我们的 Skill） |
| **hyl64/jlcmcp** | https://github.com/hyl64/jlcmcp | 304 / 2026-08-15（分支 `master`） | 第三方 EasyEDA MCP：宣称 59 工具 + `pcb_agent` 内置智能体 + DRC 自修复 | MIT（`Copyright (c) 2025`） | 协议可商用，但**走已弃用的 49620-49629 桥**；源码实证多处名不副实，只参考包装形式不参考算法 | **中**（同接 LCEDA Pro，但定位是工具大全而非确定性画板流水线；详见反向解剖） |
| **VLab-Software/easyeda_mcp** | https://github.com/VLab-Software/easyeda_mcp | 85 / 2026-12-27（分支 `master`） | 独立第三方 EasyEDA Pro MCP（npm `@vlabsoftware/easyeda-pro-mcp`）：预览-确认-回读变更生命周期 + 自带 45°/90° 网格路由器 | MIT | 可商用可借鉴；TS 源码，改写为纯 JS 时保留声明 | **高**（同为 EasyEDA Pro + Node MCP，`routeBoard` 的 `narrowedNets`/`openNets`/`sag` 补偿和 `MutationLifecycle` 都是干货） |
| **VLab-Software/HEA** | https://github.com/VLab-Software/HEA | 1 / 近期活跃 | 配套 `easyeda_mcp` 的硬件工程 Skill 集（JLCPCB DFM、电源树与热、MCU 启动脚） | MIT | 可商用参考 Skill 写法 | 中（偏原理图/DFM 审查） |
| **oaslananka/easyeda-mcp-pro** | https://github.com/oaslananka/easyeda-mcp-pro | 106 / 2026-12-30 | EasyEDA Pro MCP：profile-gated 工具、安全审批、BOM 与导出 | AGPL-3.0 | **C 档：只看设计思想**（按 profile 裁剪工具面、危险操作人工门控），禁抄码 | 中（安全门控思想可参考） |
| **tscircuit/tscircuit** | https://github.com/tscircuit/tscircuit | 3269 / 2026-12-30 | 用 React/TSX 代码声明电路（编程式电路设计 IR），生成 `Circuit JSON` 并跑布线、出 PCB/SVG | MIT（`circuit-json` 子仓为 ISC） | 可商用；但其体系绑定 TS/Bun 与 `@tscircuit/*` 依赖，不宜整体搬进零依赖 Node 项目 | 中高（IR 分层思想值得对照；布线后处理子包极值钱） |
| **tscircuit/tscircuit-autorouter** | https://github.com/tscircuit/tscircuit-autorouter | 107 / 2026-12-30 | 容量自动布线器（npm 包名 `@tscircuit/capacity-autorouter`），用多阶段流水线串接专用后处理包 | MIT | 可商用参考；体积庞大（解压含测试图 600MB+），我们主要读它的**阶段编排** | 中高 |
| **tscircuit/power-trace-expander** | https://github.com/tscircuit/power-trace-expander | 1 / 2026-12-30 | 电源线加粗器（9400+ 行）：宽线扩张、弹性推挤细线、焊盘颈部限长、同网过孔钻孔间距 | MIT | **协议完全可借鉴改写**；星数极低但代码硬核，典型“藏在小仓库里的金矿” | **高**（直击痛点②：电源线宽不足、加粗撞线、颈部过长） |
| **tscircuit/trace-simplification-solver** | https://github.com/tscircuit/trace-simplification-solver | 0 / 2026-12-30 | 走线简化器：去无用换层过孔、合同网冗余过孔、45° 路径简化、步长缩减拉直 | MIT | **B 档改写金矿**（纯几何算法清晰） | **高**（直击痛点①④：过孔多、折弯碎） |
| **tscircuit/check-ugly-traces** | https://github.com/tscircuit/check-ugly-traces | 0 / 2026-09-10 | “丑线”局部美化器（584 行纯几何）：找非 45° 段，用 ≤6 段八方向窗口替换并做障碍净空检查 | MIT | **B 档改写金矿**（体量小、接口干净，最容易落进我们 `octoRouter`） | **高**（直击痛点④） |
| **tscircuit/route-styler** | https://github.com/tscircuit/route-styler | 0 / 2026-08-15 | 走线点清理：删连续重复点、删属性一致的共线中间点，并用测试断言不新增 DRC | MIT | 可借鉴（函数短，B 档直接改写） | 中高 |
| **tscircuit/check-shorts** | https://github.com/tscircuit/check-shorts | 0 / 2026-11-24 | 把 Gerber 光栅化成位图，按像素做并查集求铜皮连通组，跨网络共用铜皮即判短路 | MIT | 可借鉴思想（不依赖网络名的像素级连通验证，与我们几何并查互补） | 高（对应痛点③第三/第二重核对） |
| **tscircuit/skill** | https://github.com/tscircuit/skill | 45 / 2026-12-25 | tscircuit 官方 Agent Skill：教模型用 `tsci` CLI + `tsci check netlist/placement/shorts/pcb-style` 闭环 | MIT | 可借鉴 Skill 规则文本思路（注意其个别“DRC 可忽略”表述与我们铁律冲突，不能照搬） | 高（第四节重点对照） |
| **atopile/atopile** | https://github.com/atopile/atopile | 4325 / 2026-10-14 | Python/Zig 代码化硬件设计（`.ato` DSL + `fabll` 图），挑 JLCPCB 料、同步 KiCad 布局；**自己不做自动布线** | 本体 MIT；**依赖 `atopile-easyeda2kicad` 为 AGPL-3.0** | 本体代码可看，但导入 EasyEDA 器件的传递依赖 AGPL 禁碰；布局 `--frozen` diff 保护思路可参考 | 中（IR/模块复用思路强，布线链路弱） |
| **uPesy/easyeda2kicad.py** | https://github.com/uPesy/easyeda2kicad.py | 1836 / 2026-04-08 | 从嘉立创库 API 拉符号/封装/3D 并转 KiCad 库的 Python 工具 | **AGPL-3.0** | **C 档禁抄码**；`atopile-easyeda2kicad` 正是它的 fork/衍生包装 | 低（格式转换器，且协议不兼容） |
| **wokwi/easyeda2kicad** | https://github.com/wokwi/easyeda2kicad | 340 / 2023-12-27（已停更约 3 年） | Wokwi 早年写的 JS/TS 版 EasyEDA 封装转 KiCad 工具（与上面 Python 版**同名不同仓不同作者**） | `LICENSE` 原文为 **MIT**（Uri Shaked 2019）+ `src/svg-arc.ts` Apache-2.0 | 代码是 MIT 可借鉴，但停更久、格式老；**不要因为同名就误当成 AGPL** | 低（仅解析嘉立创封装 SVG path 时有参考价值） |
| **freerouting/freerouting** | https://github.com/freerouting/freerouting | 2448 / 2026-12-30（分支 `master`） | 经典外部迷宫自动布线器（Java，Specctra DSN 进 / SES 出，2.2.3+ 自带 HTTP API） | **GPL-3.0**（LICENSE 原文确认） | **C 档：算法思想可看，Java 源码一行不抄；运行态按官方扩展方式让用户自装独立 exe/jar 走 localhost HTTP** | 高（作为 `autoRouting` 的外部替代引擎） |
| **drandyhaas/KiCadRoutingTools** | https://github.com/drandyhaas/KiCadRoutingTools | 1022 / 2026-12-31 | Rust 加速 + Python 的多层八方向 A* 布线器、拆线重布、细颈/电源规划、角度清理、连通/怪异走线检查及成套 `.claude/skills` | MIT | **A/B 档宝库**（几何与流程改写进 JS 极易；Python/Rust 依赖使其不适合整体塞进我们 npm 包） | **极高**（八方向直线车道、拆线重布、过孔软连接/悬空检查全部命中我们四大痛点） |
| **salitronic/eda-agent** | https://github.com/salitronic/eda-agent | 554 / 2026-12-30 | 面向 Altium（主力，约 650 工具）、KiCad 和 **EasyEDA Pro** 三后端的 MCP；含 Rust A*、图级布局布线、DRC 修复规划、13 阶段自主设计状态机 | Apache-2.0，附 `NOTICE`（`Copyright 2026 George Saliba`） | **B 档高价值**（算法与契约改写需保留版权来源与 NOTICE 义务；EasyEDA 快照/恢复 API 直接可用） | **极高**（少数源码里真做了 EasyEDA Pro 后端、且做了车道拉直/倒角/电源完整性审计的仓库） |
| **mixelpixx/KiCAD-MCP-Server** | https://github.com/mixelpixx/KiCAD-MCP-Server | 4218 / 2026-12-31 | 星数最高的 KiCad MCP：Node TS + Python `pcbnew` 子进程，110+ 工具、工具箱开关、操作模式、Freerouting best-of-N | MIT | 可借鉴工程细节（`isError` 与部分成功区分、只读模式默认拒绝名单、best-of-N 框架）；算法本身一般 | 中高（MCP 工程包装与 best-of-N 自动布线） |
| **NiNjA-CodE/morningfire-pcb-automation** | https://github.com/NiNjA-CodE/morningfire-pcb-automation | 2 / 2026-05-19 | 一块真实自动化板的脚本集，`scripts/routing/freeroute_runner.py` 是 mixelpixx best-of-N SES 评分的原始出处 | MIT | 脚本短小可读，但其 `score_ses` 给段数**加分**的缺陷不宜照搬（见第三章分析） | 中 |
| **hminhphi/kicad-pcb-workflow** | https://github.com/hminhphi/kicad-pcb-workflow | 212 / 2026-11-28 | 基于真实 2 层 15A 舵机电源板总结的 8 个 Skill + 约 40 个 `.mjs` 脚本：锁主干电源线 + Freerouting 留白 + 0.1mm A* 补漏 + 十道验收门 + 直流电流场热图 | MIT | **B 档极高性价比**：脚本本身就是 Node `.mjs` 纯脚本（少数调 `kicad-cli`/`pcbnew`），细颈链、异网穿铜皮、GND 图逻辑可直接改写到我们快照数据结构上 | **极高**（电源载板场景、四重核对、防模型糊弄话术与我们几乎一模一样） |
| **aklofas/kicad-happy** | https://github.com/aklofas/kicad-happy | 2206 / 2026-12-31 | 纯 Skill + Python 分析器路线（不走 MCP），分析 KiCad 原理图/PCB/Gerber，做跨文件比对、电源树、DFM、EMC 预筛 | MIT | 可借鉴其“证据分级与评审契约”（没数据手册证据时禁止用 verified 字眼、置信度标签） | 中高（第四节防 AI 夸大结论直接可用） |
| **lamaalrajih/kicad-mcp** | https://github.com/lamaalrajih/kicad-mcp | 547 / 2025-10-17 | Python FastMCP 封装的 KiCad 助手，较完整地把 resources / prompts 与 tools 分层（`kicad_mcp/resources/*`、`kicad_mcp/prompts/*`） | MIT | 可借鉴资源与提示词分层方式；近 14 个月未推送，布线非其强项 | 中低 |
| **oaslananka/kicad-mcp-pro** | https://github.com/oaslananka/kicad-mcp-pro | 336 / 2026-12-30 | KiCad MCP 加固版：profile 裁剪、journal 幂等、发布人工门控 | AGPL-3.0 | **C 档只看思想**（幂等键、审计日志概念），禁抄码 | 中低 |
| **Seeed-Studio/kicad-mcp-server** | https://github.com/Seeed-Studio/kicad-mcp-server | 257 / 2026-12-29 | Seeed 的 KiCad MCP（仓库根目录无 LICENSE 文件，`/license` API 404） | **无 LICENSE（保留所有权利）** | **不能抄码**，商用复制有法律风险；只看公开功能清单层面的思路 | 低 |
| **yaqwsx/KiKit** | https://github.com/yaqwsx/KiKit | 2097 / 2026-12-26（分支 `master`） | KiCad 拼板、工艺边、邮票孔/铣槽、钢网与制造面板导出工具集 | MIT（文件名为 `LICENCE`） | 可借鉴拼板与制造规则；与自动布线本身无关，且深度绑定 `pcbnew` Python | 低（仅当未来做拼板/载板拼版时有用） |
| **devbisme/skidl** | https://github.com/devbisme/skidl | 1770 / 2026-12-28（分支 `master`） | Python 代码写电路原理图：用 `Circuit`/`Part`/`Net`/`Bus` 建网表并跑 ERC，输出 KiCad/SPICE 网表 | MIT | 协议宽松；对我们价值在于“电路连接先用图结构表达再落图”的思想，代码不搬 | 中（IR 对照） |

---

## 二、重点 6 个项目源码精读

选入标准：不是按星数排，而是按“源码里有没有真东西、能不能直接回答我们的四个痛点（① `autoRouting` 碎弯细线；② 大电流线宽、过孔并联、5V 支路隔离与 GND 回流、M3 净距；③ 四重核对与过孔 `No Connection` 搭接；④ 八方向直线车道）”来选。前 6 节为正式精读（其中第 2 节按一个生态精读一组相互配套的高内聚 MIT 包，因为单个包离开流水线参数看不出来龙去脉）；第 7 节起为**反向与补充解剖**，专门拆“概念火但壳子多”或藏协议雷的项目，用源码证据纠偏 README。

### 2.1 嘉立创官方双件套：`eext-run-api-gateway`（Apache-2.0）+ `eext-freerouting-intergration`（Apache-2.0）

为什么排第一：市面上 90% 的第三方嘉立创 MCP（包括 304 星的 `jlcmcp`）还在走 `easyeda-api` 老扩展的 `49620-49629` WebSocket `/execute` 桥。官方在 `eext-run-api-gateway` 的文档里已经**明确弃用旧桥**，转向端口 `49800-49809` 的新服务与新版 `.eext` 扩展内执行。我们项目的 `lib/bridge.mjs` 若继续兼容旧桥，必须清楚这条官方迁移路线。

#### （A）`eext-run-api-gateway` 源码精读

**1. 目录分层与数据通路**

仓库根目录分层（本地实测 `ls`）：
- `src/core/`：按领域组织的语义工具实现（`pcb.ts`、`check.ts`、`tool-kit.ts` 等），跑在扩展/桥宿主侧，把 `action` 字符串映射到真实 `eda.*` API 调用。
- `bridge/`：独立 Node 桥接服务 `bridge.mjs`（与客户端通信、会话配对、HTTP `/mcp` 服务、CLI 入口），以及给 AI 看的 `bridge/AGENT-SKILL.md`、`AGENT-SETUP.md`、`start-gateway.bat` 等启动脚本。
- `iframe/`、`extension.json`、`locales/`：嘉立创 `.eext` 扩展壳子、清单与多语言资源。
- `docs/mcp-tech-design.md`：官方架构设计文档，说明为什么从“几十个平铺工具”收敛到 13 个域工具。

**2. 怎么暴露给外部 LLM：13 个按域聚合工具，不是 59/146 个平铺工具**

新版只暴露 13 个工具：`eda_context`、`eda_project`、`eda_api`、`eda_library`、`eda_call`、`eda_script`、`eda_pcb`、`eda_schematic`、`eda_check`、`eda_export`、`eda_task`、`eda_view`、`eda_order`。每个工具接收 `action` 字段分发具体动作（例如 `eda_pcb` 下的 `start_auto_route`）。
- `bridge/bridge.mjs` 实现安全边界：端口默认在 `49800-49809` 段；配对码（`pair`）10 分钟轮换，HTTP `/mcp` 用 Bearer token 鉴权（`requireAuth`），校验请求来源 `isOriginTrusted`，日志里用 `mask` 对敏感信息脱敏。
- CLI 直接支持 `node bridge/bridge.mjs status`、`tools`、`call`，并自动为变更请求生成 `idempotencyKey`（幂等键：白话就是“同一个键重复提交，服务端认得这是同一次请求，不会重复画两根线”）。
- 对照我们：我们走官方 CLI `lceda-pro.exe` 无头会话 + 扩展脚本注入（`EdaBridge`），没有常驻 HTTP 端口，这是我们部署简单的优势；但 `idempotencyKey` 思想可以用在“同一次布线修复重试”上。

**3. 核心执行契约：成功与“检查通过”分离，命令组原子回滚 + 遗留组恢复**

读 `src/core/tool-kit.ts`：
- 返回构造函数 `ok(action, data, warnings)`（第 28 行附近）返回 `{ ok: true, action, warnings, ...data }`；失败返回 `{ ok: false, action, error: { code, message } }`。
- **关键设计：`ok: true` 不等于检查通过。** DRC 工具在检查跑完但板子有违规时返回 `ok: true, passed: false`（`passed` 由数据字段表达）。这避免模型把“工具执行失败”和“布线质量不达标”混为一谈，从而错误地重发同一条工具调用。
- `withCommandGroup(eda, fn)`（第 361 行附近）封装原子事务（一组编辑要么全生效，要么一次撤销）：
  1. `eda` 的 `beginCommandGroup` 返回的是对象，真实 groupId 要取返回值的 `.groupId`（很多开发者直接拿返回值当字符串用导致 rollback 失效）；
  2. 函数抛错时调 `rollbackCommandGroup` 回滚；
  3. 遇到错误码 `CONFLICT`（上一次命令组没关干净，EDA 报有遗留组），用 `lingeringCommandGroupId(error)` 从报错文本里正则抓 `apigroup-[\w-]+`，**先 `commitCommandGroup(lingering)` 提交那个卡住的旧组，再重试新事务**；
  4. 代码里明确处理了 3.2.217 浏览器版部分路径绕过 commandGroup 的兼容分支。

**4. 自动布线与 DRC 的真实源码路径（踩坑都写在代码里）**

- 自动布线在 `src/core/pcb.ts` 的 `start_auto_route` 处理器：
  - 4.1+ 版本走 `pcb_Document.startAutoRouting` 作业模型（启动一个异步作业，轮询作业进度，而不是一个同步函数卡到超时）；
  - 默认 `optimization: 1`。代码第 847-849 行附近有一条用真金白银换来的注释逻辑：部分版本下 `optimization: 2`（ULTRA_FAST 极速档）会**静默产出 0 根导线**，因此代码判断 `if (result.phase === 'completed' && trackCount === 0 && optimization !== 1)` 时自动降级为 `optimization: 1` 重试一次；
  - 3.x 老版本走 `pcb_Document.autoRouting`；遇到报错 `RPC Call autoRouting Timed Out` **不直接判失败**，而是转为轮询导线数与过孔数是否还在增长/趋于稳定（因为 RPC 调用超时了，但 EDA 内部布线线程还在跑）。这对我们的 `auto_route_pcb` 是直接可抄的排错经验。
- DRC 在 `src/core/check.ts`：
  - 汇总函数 `summarizeDrc(raw, strict)`；优先调 `pcb_Drc.checkDetailed({ includeGroups: true })`（v4.1.93+ 接口），失败降级到 `pcb_Drc.check`；
  - 严格通过条件：`state === 'passed' && totalCount === 0 && failedItems === 0`；
  - 违规列表截断到 `violations.slice(0, 200)`，同时返回 `totalCount`、`errorCount`、`warningCount`（防几千条丝印违规撑爆模型上下文——这一点可以直接用在我们的 `pcbVerify.mjs` 返回里）；
  - 源码注释明确写了三个大坑：
    - `import_changes` 读的是**已保存到磁盘的工程源数据**，不先 `save_document` 就会导入空改动（报 `IMPORT_EMPTY`）；
    - 移动或删除走线后**必须重建覆铜**再跑 DRC，否则旧覆铜留下的悬空铜皮会制造大量假违规（代码里定义了专门的提示常量 `COPPER_HINT`）；
    - 3.2 浏览器版 `add_wires` 单批超过 4 段会阻塞渲染器约 50 秒，因此工具层直接拒绝超大单批调用。我们走无头桌面客户端且用扩展内循环批量创建，受渲染器阻塞小，但“拆小批 + 每批之间让出事件循环”的原则一致。

#### （B）`eext-freerouting-intergration` 源码精读（外部布线器替代 `autoRouting` 的官方样板）

**目录与核心文件**：`src/api/FreeRoutingAPI.ts`、`src/router/FreeRoutingRouter.ts`、`src/importer/SESImporter.ts`、`src/utils/specctra.ts`、`scripts/start-freerouting-windows.bat`。

**真实调用链（REST API 而非命令行盲跑）**：
1. `scripts/start-freerouting-windows.bat` 揭示官方怎么规避 GPL：扩展**不打包 freerouting 二进制**，脚本引导用户使用自己安装在本机的 `%LOCALAPPDATA%\freerouting\app\freerouting.exe`，以无头 API 服务模式启动：
   `freerouting.exe --gui.enabled=false --api_server.enabled=true --api_server.http_allowed=true --api_server.endpoints=http://127.0.0.1:37864 --api_server.authentication.enabled=false`
2. `src/api/FreeRoutingAPI.ts`：在扩展沙箱内用 `eda.sys_ClientUrl.request` 调 `http://127.0.0.1:37864` 的 REST 接口：
   - `GET /system/status`（探测服务是否起来）
   - `POST /sessions/create` → `POST /jobs/enqueue` → `POST /jobs/{id}/settings`（写布线参数）→ `POST /jobs/{id}/input`（传 `filename` 和 base64 编码的 DSN 数据）
   - `PUT /jobs/{id}/start` → 轮询 `GET /jobs/{id}/status` 和 `GET /jobs/{id}/logs` → `GET /jobs/{id}/output`（返回码 200 是最终结果，202 是中间结果，204 是暂无输出）。
3. `src/router/FreeRoutingRouter.ts` 与 `src/importer/SESImporter.ts` 的三个细节非常老道：
   - **保留已有走线**：`collectRouteIds` / `deletePrimitives` / `diffSnapshot` 在导入 SES 前后对现有 line/arc/via 的 ID 做快照差集，避免重布线把不想要动的旧线搞乱或重复叠加；
   - **固定（protected）走线的 S-表达式处理**：`rewriteDsnBase64` 调 `src/utils/specctra.ts` 的 `rewriteProtectedWiringToFix(dsnText)`；这不是用一条粗暴正则改文本，而是写了一个真正的 S-表达式线性扫描器（`skipQuotedString`、`findScopeEnd`、`findDirectChildScopes`，正确处理引号和转义括号），识别 Specctra 语法树的层级作用域；导入前 `SESImporter.prepareSesForImport` 调 `stripProtectedFromSes` 把 SES 里 `(type protect)` 保护的已有线段剔除，防止同一根线导入两遍；
   - **真实进度解析**：`pollProgress` 不用“跑了几秒”估计进度，而是用正则 `/Auto-routing pass #\d+[\s\S]*?\((\d+) unrouted/i` 从 Freerouting 日志里提取当前 pass 号和**真实剩余未布通连接数**。
4. 在我们 Node.js MCP 里的落地差异：我们的 MCP 跑在 Node 里（不在 EDA 扩展沙箱里），所以可以**直接用原生 `fetch` 连 `127.0.0.1:37864`**，完全绕开 `eda.sys_ClientUrl` 需要用户在设置里勾选“允许外部交互/网络访问”以及跨域（CORS）限制；只有最后一步 `eda.pcb_ManufactureData.getDsnFile('design.dsn')` 导出 DSN 和 `eda.pcb_Document.importAutoRouteSesFile(sesFile)` 导入 SES 通过我们的 `bridge` 放进 EDA 会话执行。

**比我们好与不如我们**：官方 gateway 在原子命令组恢复、作业超时兜底、DRC 截断统计、版本差异兼容上比我们细；但它和官方 freerouting 扩展都**不做布线后的几何清理、线宽电流核验、多路 5V 共铜判别**——它把“布得对不对”全部推回给 EDA DRC 和 Freerouting 参数，而这恰恰是四重核对（尤其纯铜几何并查）不可替代的地方。

---

### 2.2 tscircuit 生态：布线后处理“七件套”（全部 MIT）+ IR 思想

tscircuit 主体（3269 星，`tscircuit/tscircuit`，MIT）用 TSX 代码声明电路元件和连线，编译成 `Circuit JSON`（一个描述元件、焊盘、网络、走线的 JSON 中间表示 IR；对应格式包 `tscircuit/circuit-json` 是 ISC 协议）。它最有价值的地方不是让我们改用 React 写电路（那会推翻我们整套 `wiring.mjs` → `build.mjs` 架构），而是它把布线拆成**可独立调用的后处理阶段**，每个阶段一个独立 MIT 小仓库。

#### （1）阶段编排方式（来自 `tscircuit/tscircuit-autorouter`）

包名是 `@tscircuit/capacity-autorouter`（注意不是仓库名）。在 `lib/autorouter-pipelines/` 下：
- `AutoroutingPipeline7_MultiGraph/PowerTraceExpansionSolver.ts`：只是薄包装，内部调 `@tscircuit/power-trace-expander`。
- 同目录 `getPowerTraceExpansionConnectionNames.ts`：挑选哪些网络要做电源加粗——规则是 `nominalWidth >= max(minTraceWidth + 0.1mm, 2 * minTraceWidth)`。白话：**只给明确需要比信号线粗一大截的电源网络加粗，不去碰细信号线**，避免把整块板都胀满。
- `AutoroutingPipeline11_Simplification/TraceSimplificationStageSolver.ts`：布通之后统一跑简化阶段，调用 `@tscircuit/trace-simplification-solver`，默认开启参数：`preserveRouteEndpoints: true`（绝不移动焊盘出入口锚点）、`useTraceWidthAwareClearance: true`（算间距时考虑被跨越线段自己的线宽）、`enableVertexShortcuts: true`（顶点抄近路）、`enableCrossingViaReduction: true`（减少交叉处过孔）。

这个“**先布线 → 电源线单独加粗 → 全局过孔与折弯简化 → 样式点清理 → 短路复查**”的流水线结构，正好是我们 `lib/octoRouter.mjs` 和 `lib/build.mjs` 缺的后半场。

#### （2）`power-trace-expander`（MIT，源码在 `src/`）：怎么加粗电源线而不搞短路

核心入口 `src/PowerTraceExpanderSolver.ts` 的 `PowerTraceExpanderSolver`（第 90 行），配套文件：
- `src/octilinear.ts`（只有约 88 行，极高纯度）：
  - `isOctilinearSegment(start, end)`：判断线段是不是严格横、竖或 45°；
  - `countNonOctilinearSegments(points)`：统计一条折线里有多少段不是八方向；
  - `calculateOctilinearPaths(start, end)`：枚举从起点到终点的八方向候选路径——1 条纯对角直线（若恰好 45°）、2 种曼哈顿 L 折（先横后竖、先竖后横）、4 种“一弯 45°”路径（先横后 45°、先 45° 后横、先竖后 45°、先 45° 后竖），去重后按长度和段数排序，最多 7 条候选。
- 加粗策略（README 与 `src/` 各 Solver 源码互证）：
  - **从大到小试探线宽**：先按目标宽线找通路，找不到再在局部放宽；
  - **焊盘颈部（pad neck）限长**：焊盘密的地方宽线进不去，允许从焊盘出来的一小段细线过渡，但细线宽度按 **0.025mm 步长**探测最小可用值，且**颈部长度限制在约 1.5~3mm**（对应测试 `tests/connected-pad-neck-width.test.ts`）。白话：把不可避免的细铜局限在焊盘门口那 2 毫米，绝不许它一路细到电源芯片；
  - **弹性推挤挡路细线**（`src/ElasticTracePushSolver.ts` 与 `src/LocalTraceInflationSolver.ts`）：挡路的 1~2 根低优先级细信号线可以做最小幅度推开（像推橡皮筋），但**焊盘、过孔、线端锚点不动**；每次推挤都经过 `src/SpatialObstacleIndex.ts`（基于 Flatbush AABB 包围盒树先粗筛，再做精确胶囊/圆窄相碰撞检测）校验不撞别的铜；
  - **同网络过孔也查机械钻孔间距**：很多布线器只查“不同网络别短路”，结果同一 GND 网络连续打一排过孔孔壁贴孔壁（钻孔时铣刀/钻头崩边）。该库对同网过孔也强制最小钻孔边距；
  - **线宽度量不看平均值，看分位数与缺口面积**：`src/measureTraceWidths.ts` 的 `measureTraceWidths`（第 99 行）输出长度加权指标 `p05Width`（最细 5% 长度处的线宽分位数）、`p10Width`、`widthDeficitArea`（欠宽段亏掉的铜皮面积积分）、`longestBelowHalfNominalRun`（连续低于标称半宽的最长距离）。
  - `src/PowerTraceClearanceRepairSolver.ts` 以每段两端宽度 `max(start.width, end.width)` 为半径校验间距，并在焊盘边界做 `repairConnectedPadNeck` 恢复被误削的颈部铜皮。

> 对我们痛点②的直接启发：我们 `pcbVerify.mjs` 的 `analyzePowerRailSafety` 目前只查“两条不同的 `5V_` 支路有没有被铜皮并成一个导通岛”（`POWER_RAIL_SHORT`），这很好，但**没查“同一条 5V 支路上哪一段细成了瓶颈、细了多长”**。把 `measureTraceWidths` 的“分位数 + 最长欠宽连续段”思想搬过来（不用光栅，直接按相邻 track 线宽沿路径遍历），就是现成的电源线宽深度体检。

#### （3）`trace-simplification-solver`（MIT，源码在 `lib/solvers/`）

- 去无用换层过孔：`UselessViaRemovalSolver/SingleRouteUselessViaRemovalSolver.ts`（959 行），把路径按层切成段（`break-route-into-sections.ts`），判断去掉某个过孔后两端能否在同一层直接连通（`can-endpoint-connect-on-layer.ts`、`can-section-move-to-layer.ts`）。很多自动布线器会在 1.2mm 距离内打两个换层过孔来回折腾，这个模块专治这种“过孔抖动”。
- 同网冗余过孔合并：`SameNetViaMergerSolver/SameNetViaMergerSolver.ts`。
- 45° 拐点候选：`lib/utils/calculate45DegreePaths.ts`（61 行）——生成 3 个经典的一弯 45° 拐点（横后 45°、竖后 45°、45° 后横），并检查中间拐点坐标必须落在两端点单调区间内（防往回绕的 Z 字畸形）。
- 步长缩减拉直：`SimplifiedPathSolver/SingleSimplifiedPathSolver5_Deg45.ts`（1166 行）——从 `maxStepSize = 4` 开始按 `STEP_SIZE_REDUCTION_FACTOR = 0.25` 缩到 `minStepSize = 0.25`，用 `moveHead` 沿原路径头尾逐步推进试探拉直，每次替换用 `calculate45DegreePaths` 生成候选，配合 `lib/data-structures/SegmentTree.ts` 线段树做障碍距离查询和 `useTraceWidthAwareClearance` 间距检查（按被跨线段自身宽度的一半加当前线宽的一半加 clearance 算，而不是只拿当前线宽去撞细线）。

#### （4）`check-ugly-traces`（MIT，源码在 `lib/`）：最小最干净的八方向美化器

整个库核心不到 600 行，四个文件分工清晰：
- `lib/detect-non-45-degree-segments.ts`：用 `lib/geometry.ts` 的 `getSegmentAngle` 计算线段角度与最近的 45° 整数倍角之差（`angleDegrees % 45`，容差 `ANGLE_EPSILON_DEGREES = 1e-6`），找出所有非八方向线段。
- `lib/geometry.ts` 的 `replacements(a, b)`：给定两端点生成直线或一弯八方向的替代点列；`onlyTouchesAtSharedEndpoint` 检查新路径与窗口外已连铜线只在共享端点接触，防止拉直后回折自交。
- `lib/ugly-traces-solver.ts`：滑动窗口算法。每次取同层、同线宽、段数 ≤ `maxWindowSegments`（默认 6，允许 2~32）且不跨越焊盘/过孔/变线宽锚点的连续线段窗口，尝试用 `replacements` 的八方向短路径整体替换。
- `lib/obstacles.ts` 的 `pathIsClear`：校验替换后的每一小段是否满足线宽半宽 + 间距、板边距，并且不穿相邻已连线段。README 自己写明定位是“保守的局部美学启发式，不是 DRC 证书”；遇到异形板框、复杂铺铜、禁布区时标记 `skippedUnsupportedGeometry` 保守跳过（宁可不改也不改坏）。

#### （5）`route-styler`（MIT）与 `check-shorts`（MIT）

- `route-styler`：`lib/route-point-cleanup.ts` 的 `removeConsecutiveDuplicateWirePoints` 和 `removeRedundantCollinearWirePoints`——删共线中间点之前，先检查相邻两段的**线宽、所在层、`copper_pour` 标志、`port` 关联属性完全一致**才合并。它的流水线 `RouteStylerPipelineSolver` 用 `context.changes` 记录每次删点，测试 `assert-no-new-drc-issues.ts` 保证清理前后 DRC 违规不增加。这条“共线点合并必须检查属性一致”正是我们重写 track 时最容易忽略的细节（把宽度 2.0mm 和 0.5mm 的共线相接段合成一根，就会丢线宽）。
- `check-shorts`：`lib/bitmap-copper-groups.ts` 的 `buildConnectivityGroups`（第 106 行）把各层铜皮画进光栅位图后，对像素做连通分组（`getUniqueOwnerLabels` 第 179 行提取一个像素连通块里出现的不同网络标签），`lib/bitmap-short-detector.ts` 的 `createBitmapShortDetector`（第 699 行）把“同一物理铜皮连通块里出现了 ≥2 个不同网络名”判为短路。它与我们 `pcbVerify.mjs` 的 `buildCopperIslands`（按线段/焊盘/过孔几何相交做并查集）思路同源，**但它的优势是能处理大面积铺铜和任意多边形切割后的真实连通，而我们的纯几何并查集在不解析覆铜填充多边形时可能漏掉“只靠铺铜连通”或“铺铜孤岛”**。官方 gateway 说的“改线后先重建覆铜再核对”在这里形成闭环。

**比我们好与不如我们的点**：tscircuit 后处理包的数学严谨性和模块化程度明显高于市面上所有 MCP 项目（jlcmcp 那种“直连兜底”在它这里过不了 `pathIsClear`）。不如我们的地方：全部代码是 TypeScript，且大量依赖 `@tscircuit/solver-utils`、`circuit-json` 类型、`flatbush` 或 Bun 测试/构建工具链。我们项目 `package.json` 是**零运行时依赖纯 Node ESM**，因此**不建议 `npm install` 这些包**，而是按 B 档把核心几何函数（合计约 300~400 行核心逻辑）用纯 JS 改写进我们自己的文件，碰撞回调直接复用 `octoRouter.mjs` 已有的 `makeExactClear(net, widthMm, obIn, opts)` 返回的 `segClear`。

---

### 2.3 `drandyhaas/KiCadRoutingTools`（MIT，1022 星）：八方向布线、拆线重布与“其他检查器看不见的坏铜”

这是本次调研里**与四大痛点重合度最高的纯算法仓库**。它是 KiCad 插件 + CLI + Agent Skill 三形态，核心在 `py_router/`、`py_tools/`、`py_placer/` 和 `rust_router/`（Rust 加速 A* 内核），同时自带 `.claude/skills/` 成套技能（`plan-pcb-routing`、`review-routed-board`、`analyze-power-nets`、`diagnose-routing-failures` 等）。协议是干净的 MIT（`Copyright (c) 2026 drandyhaas`）。

#### （1）目录与核心数据模型

- `py_router/`：约百个 Python 模块，负责数据加载、A* 网格构建、拆线重布、电源/铺铜处理与事后检查。输入是 KiCad `.kicad_pcb`，内部抽象为 `PCBData`（含 `segments`、`vias`、`pads`、`zones`、`net` 等结构，见 `check_connected.py` 等函数签名）。
- `docs/`：`rip-up-reroute.md`、`power-nets.md`、`planning-together.md` 等文档把算法规则和参数默认值写得像工程手册（不是营销稿）。
- `.claude/skills/review-routed-board/SKILL.md`：布线后验收 Skill，第 1 步就是跑四个检查器——`py_router/check_drc.py`、`py_router/check_connected.py`、`py_tools/check_orphan_stubs.py`、`py_router/check_weird.py`，再加 `py_tools/check_orthonormal.py --baseline <原始板>` 专查非 0/45/90° 走线。

#### （2）布线中：前瞻阻挡分析与“谁挡路拆谁”（`blocking_analysis.py`）

文件 `py_router/blocking_analysis.py`（1013 行）与 `py_router/rip_up_reroute.py`、`reroute_loop.py`：
- **A* 失败不返回空，返回“被堵死的前沿（frontier）”**：搜索耗尽预算或双向早期探测（`MAX_PROBE_ITERATIONS` 默认 5000 次，确认是撞墙而不是预算不够）失败时，返回正向和反向搜索试图扩张但被挡住的格子集合。
- `analyze_frontier_blocking()`（第 288 行）：计算每条已布好网络的障碍格子集合（走线/过孔按线宽 + 间距膨胀），与失败前沿求交，识别“到底是谁挡住了我”。
- 排序规则（`rank_blockers`，第 538 行）：
  - **唯一阻挡者（sole blocker）排最前**——拆掉它必然能放出被堵死的格子；
  - 其余按 `unique_cells + near_endpoint_unique + 0.5 * shared` 打分，其中 `near_endpoint_unique` 是距离失败网络起点/终点 **3mm 以内**的独占阻挡格（因为堵在端口咽喉处的线最致命）。
- `filter_rippable_blockers()`（第 954 行）：过滤掉不能拆的线（本次运行不拥有所有权的、用户锁定/受保护的、以及**锁定的电源/地**；差分对 P/N 必须成对拆成对恢复）。
- 拆线重布还带**原走廊软惩罚**（CLI 参数 `--ripped-route-avoidance-radius` 默认 1.0mm、`--ripped-route-avoidance-cost` 默认 0.1）：被拆掉的线原地加一层软代价，防止新线又走回老地方把它挤死造成死循环。
- 文档明确区分“计划内整体布好的网络”不轻易拆（`docs/planning-together.md`），而是让孤立未布通网络请求整块计划让路（`net_rescue.plan_gives_way`）。

#### （3）布线后角度拉直：`py_router/clean_angles.py`（265 行，全是干净数学）

- `aside(x1, y1, x2, y2)`：计算线段端点偏离最近八方向多远（mm）：`min(dx, dy, abs(dx-dy)/sqrt(2))`。
- `is_clean(x1, y1, x2, y2, step)`：线段要么是八方向（容差 `ASIDE = 0.005mm`，即 5 微米以内的舍入残差），要么长度不超过 `step`（微小碎步不算丑线）。
- `_turn(u, v)`：转角代价表，直行 `0`、约 45°（`cos > 0.7`）计 `1.0`、90°（`cos > -1e-6`）计 `1.5`、180° 掉头计 `4.0`。**注意它把 90° 的代价定在 1.5，低于 180° 回折的 4.0，且通过参数 `before`/`after` 把窗口外前后两段线的方向也算进拐角代价**，避免修内部拐角时把端点接出一个新死弯。
- `clean_ways(a, b, before, after)`：先生成两拐点（两个方向的手肘点），再把每个拐点沿两条直角边按 `STEPS = (0.5, 0.25, 0.75, 0.1, 0.9)` 比例内移生成“带一小段过渡”的候选，按总拐角代价升序排序。
- `clean_way(a, b, fits, step, before, after)`：依次取候选路径，要求每一段都通过外部传入的 `fits(x1, y1, x2, y2)` 净空检查才返回；**找不到八方向候选就返回 `None`，绝不退回画任意角度直连**。
- `clean_way_into(x, y, pad, width, goal, fits, step)`：进焊盘的最后一段，不是连到焊盘中心，而是沿 8 个方向中最近的那个方向探入焊盘铜皮，直到线端完全落在焊盘缩进 `width/2` 的内缩矩形里（圆角半径同步扣 `width/2`），保证线宽完整落在焊盘上不悬边。

#### （4）规则与“怪铜”检查：`check_connected.py`（3213 行）与 `check_weird.py`（1349 行）

这部分对我们痛点③（过孔 `No Connection` 搭接）的价值甚至超过它的布线器：
- `py_router/check_connected.py`：
  - `SegmentIndex`（第 147 行）空间索引、`track_reaches_pad`（第 284 行）判断线段铜皮（含线宽半径）是否真实碰到焊盘形状，而不是只看端点坐标相等；
  - `check_net_connectivity`（第 1288 行）按铜皮接触做并查连通；
  - `analyze_conn_excluding`（第 2185 行）与 `find_gap_between_components`（第 2267 行）：**试着临时删掉某一根线/过孔看网络会不会断成两岛**，如果删掉它两岛之间的最近间隙很小，就能定位“到底是哪一根断开的线段/过孔造成了断路”，并给出修复间隙所需的具体坐标对。这比笼统报告“net GND 未连通”有用得多。
- `py_router/check_weird.py`（专治常规 DRC 和悬空线检查都漏掉的病）：
  - `_check_soft_joints`（第 182 行）：**软接头 / 擦边搭接**——两根同网线段的线帽（圆头/方头铜帽）有重叠，所以物理上导通，但端点坐标差了一点没重合（degree 为 1 的自由端不在过孔或焊盘上）。这种线在某些 EDA 里会显示 `No Connection` 警告，或者拖动一根另一根就断。它的 `at_anchor` 函数特别处理了三个坑：必须算**同一层**（B.Cu 的线端靠近只在 F.Cu 的贴片焊盘不算搭上，否则漏判真断路！）、**NPTH 非金属化孔不算铜**、线端到达过孔铜环的距离上限是 `(via_size + track_width)/2`。
  - `close_same_net_via_pairs`（第 844 行）：检查**同网络过孔对**的钻孔边到边距离 `cc - drillA/2 - drillB/2 < hole_to_hole`（哪怕都是 GND 过孔，孔距太近也是工艺缺陷），并且用 `is_new(via)` 只报告本次新增的过孔对，避免把用户老板上原本就有的密过孔翻出来刷屏。
  - `via_support_parts` / `_check_unsupported_vias` / `_check_off_centre_via_ends`（第 928、1027、731 行）：检查**无支撑过孔（unsupported via）**——过孔金属桶在某个层没有任何同网铜皮支撑（例如只接了一层，另一层悬空在铺铜上方，而铺铜因 clearance 把它避让开了）。这和我们 `viaBridge.mjs` 修过孔 `No Connection` 是同一个病根，但它给出了系统性的检测分类（`dangling-via`、`unsupported-via`、`stacked-copper` 叠铜、`orphan-island` 孤儿铜岛）。
  - `different_net_crossings`（第 772 行）：纯几何查不同网络走线交叉，作为 DRC 之外的独立复核。

#### （5）电源规划、连接器朝向与 Skill 工程

- 电源电流与路径（`docs/power-nets.md`、`py_router/power_paths.py`、`rail_widths.py`）：
  - 不只看网络名字（`VCC`/`GND`）识别电源，还看**功率通路**：电源前面串联的保险丝、磁珠、防反接 MOS、电源级输出到加热丝/电机/继电器触点的线，流的电流和电源干线一样大（`power_paths.py` 的 `trace_power_paths`、`nets_that_may_carry_current`、`pad_current_reason`）。
  - 若某网络记录了实际电流，按 IPC-2221 表布线并在收尾加宽；`rail_widths.py` 的 `pad_neck_mm`（第 142 行）、`pad_neck_zone_mm`（第 100 行）专门统计电源网络落在焊盘颈部区域的细线段长度，收尾阶段 `pour_last.py` 给走不开宽线的电源在旁边补一块专属铜皮（pour beside the tracks）。
  - 识别电源/地的依据和置信来源（名字、电源引脚、电容连接、串接器件）显式输出在 `AUTOROUTE_ANALYSIS` 的 `supplies` 和 `outputs` 字段里，AI 不需要猜。
- 连接器朝向与悬出（`py_placer/placement/mating.py` 的 `mating_face_local`）：连接器插接面方向不靠封装名猜，而是看**封装体（body/silk 轮廓）相对于焊盘中心的偏移（offset）**——偏移最大的那一侧就是插接开口面（例如 DC 座、USB 座外壳偏向插口一侧）。`edge_side` 再据此判断应贴哪条板边。这可以补强我们 `layoutRules.mjs` 里 USB/DC 口靠板边和悬出方向的判断依据。
- `review-routed-board/SKILL.md` 里有两条非常实用的经验：
  - `kicad-cli pcb drc` 经常把 `via_dangling`（过孔悬空）刷出一大堆 warning（实测一次 66 条里 63 条是假的），原因是**铺铜还没填充（unfilled zone）**，过孔在另一层本该接铺铜，铺铜没填就等于没接。正确做法：忽略 DRC 的 `via_dangling` 计数，改用几何检查器直接对铺铜多边形做相交判断得到真实数字（63 条虚警 vs 3 个真坏孔）。这直接解释了我们为什么要用纯几何并查 + `viaBridge` 来修 `No Connection`，而不是盲目相信 EDA 的 DRC warning 列表。
  - `--baseline` 基线对比：对“输入板就有的问题”和“本次布线新增的问题”分开记账（如 `inherited-keepout` / `inherited-via-in-paste`），防止把原有问题混进本次修复任务里让 AI 无限返工。

**比我们好与不如我们**：它比我们在“拆线重布的阻挡归因”和“软接头/过孔无支撑/同网钻孔间距”三类几何缺陷分类上细得多；它的 `clean_angles` 和我们 `octoRouter` 天然互补（它提供候选生成与代价排序，我们提供 `makeExactClear` 精确净空判断）。不如我们的地方：它深度绑定 KiCad 的 `pcbnew` 数据模型（焊盘多边形、铺铜 zone、`.kicad_pro` 网络类），在嘉立创 EDA 里不能照搬其输入层，只能抽算法内核；另外它是在平面文件上直接写线，没有我们这种“电路区块复用 + 接线表校验 + 模块化搭建”的上层流程。
