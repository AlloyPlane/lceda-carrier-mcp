> **归档说明（2026-12-31）**：本文件为历史研究原稿（全文留档未删改正文），结论已被根目录《电路板演进与工具链优化路线图.md》收敛裁决。日常执行请以正式路线图与本文件同级目录下的精炼卡为准。

# 外部智能体（External Agent）生态与协同机制调研草稿

> 边界：服务端（`carrier-mcp/server.mjs`）坚持零外部依赖、零内置大语言模型（Large Language Model, LLM），不调任何模型接口；智能全部来自用户外接的智能体（Qoder、Claude Code、OpenAI Codex CLI、GPT/DeepSeek/Claude/Gemini 接口（Application Programming Interface, API）Agent、支持模型上下文协议（Model Context Protocol, MCP）的集成开发环境（IDE））。
> 标注：**【事实】** 为源码实证或官方文档结论（URL 见文末 `[编号]`，本地结论注明文件/函数）；**【建议】/【推断】** 为设计方案，未改代码验证。工作区有并行改动，代码位置按函数名定位。
> 去重：`instructions`/`AGENTS.md` 注入机制、紧凑化（compact）有损压缩、无状态工具改造、KiCad MCP 生态已在 `docs/llm-agent-pcb-tool-use-research.md`（下称「前研」）与 `docs/opensource-pcb-automation-research.md` 详述，本文引用不重复。

---

## 0. 现状盘点（【事实】）与核心结论

- **协议面**：`server.mjs`（v1.2.0）有 7 工具、3 个提示词模板（Prompt）、20 个资源（Resource）；`SERVER_INSTRUCTIONS` 在 `lib/prompts.mjs`（约 11,535 字节）；工具结果只回文本 JSON，不发进度通知（`notifications/progress`）。`handleRequest` 不区分响应帧：若服务端主动发 elicitation（表单征询），客户端回 `{id, result}` 会因 `method` 为 `undefined` 收到 `-32601 Method not found: undefined`。
- **实机与并发**：`build_carrier_pcb` 默认 `isolatedSession:true`（独立隐藏会话），`finally` 自动关自建会话（除非 `keepSessionOpen:true` 或给了 `plan.sessionId`）；官方描述已禁止并发任务共用 `sessionId`、工程或 `screenshotPath`。`viaPanel:true` 走面板桥 `activeJobId` 单飞（串行）队列、强制新建工程，但返回 `verification:null`（未做完整几何/设计规则检查（Design Rule Check, DRC）核对，不得宣称四重核对全过）。`auto_route_pcb` 省略 `sessionId` 会回落到 `LCEDA_SESSION` 或**第一个在线会话**，有误动用户当前手工板的风险。
- **离线校验**：`validate_wiring_table` 纯本地、虚拟包用随机临时目录并自动清理，可无状态并发；`layoutChecks`/`electricalChecks` 只警告不阻断。`cli.mjs validate --plan <路径>` 向标准输出打印单行 JSON（`{ok, errors, warnings, layoutChecks, electricalChecks, issues, ...}`），退出码 0/1 对应 `ok`。
- **Skill 与安装器**：`SKILL.md` 共 **89 行、16,621 字节**，单行常达 300–1000 字，安全红线在末尾 §4。`install.mjs` 客户端列表**无 `codex`**；Qoder 只写 IDE 的 `mcp.json`，漏写 CLI 的 `settings.json` `mcpServers`；`entry` 未设超时；环境检查与离线校验两工具未标只读注解。已有绝对路径 node、`.bak-lceda-<ts>` 备份、试跑与卸载、离线自检（不启 EDA），但自检硬编码工具数 `===7`、提示词数 `===3`、资源数 `>=10`——**加资源安全，加工具/模板破自检**。
- **面板与打包**：`.eext` README 写明面板 iframe 请求本机端口的跨源/私网访问（CORS/PNA）与真机出板函数仍「离线已测、真机待联调」。Qoder 插件 zip 自带运行时与精简包，**不含**仓库的 `tools/price/lcsc_price.py` 查价脚本。

**核心结论（【建议】）**：断片、编参数、出烂板、让人狂点按钮的根因是外部协同缺位：① 大白话没流程闸门；② 默认超时掐断分钟级出板；③ 状态只活在对话里；④ 缺独立挑刺审查员；⑤ 确认太碎，应收敛成 3 张确认卡。

---

## 1. 三种用户发命令形态对比与推荐

### 1.1 对比与定位

| 维度 | 形态 A：大白话直聊 | 形态 B：斜杠命令 / 模板 | 形态 C：无人值守流水线 |
| --- | --- | --- | --- |
| 触发 | 工具描述 + `instructions` + 技能包（Skill）描述 | MCP Prompt 或本地命令 `.md` 展开流程 | 外部脚本起无头命令行子进程串行编排 |
| 稳定性 / 防断片 | 低～中；长对话压缩即丢上下文 | 中～高；骨架固定 | 高；磁盘产物 + 退出码门禁，单步可重跑 |
| 适用场景 | 新手探索、小改连线 | 熟手日常「做扩展板/出区块板/修 DRC 连线错」 | 批量打样验证、夜间多方案比选、回归测试 |

【建议】对外宣传大白话能用（靠瘦身后 Skill 兜底），**个人主推形态 B**，交付与批量场景给形态 C；三者共用同一套 `plan.json` 与状态文件。

### 1.2 三家客户端配置事实表（2025–2026 官方核实，【事实】）

| 项目 | Claude Code | OpenAI Codex CLI | Qoder（IDE 与 CLI 配置位置不同） |
| --- | --- | --- | --- |
| MCP 配置与传输 | 用户 `~/.claude.json`、项目 `.mcp.json`（需信任批准）；`claude mcp add`/`add-json`；stdio 默认，带 `url` 须写 `type:"http"` 或 `"streamable-http"` [C1] | `~/.codex/config.toml` 或受信任项目 `.codex/config.toml` 的 `[mcp_servers.<名>]`；单引号字符串免转义；`codex mcp add/list/get`；流式超文本传输（Streamable HTTP）用 `url` + `bearer_token_env_var`/`http_headers` [C4] | **IDE**：`~/.qoder-cn/mcp.json`（国际版 `~/.qoder`），顶层 `mcpServers` [C10]。**CLI**：`~/.qoder-cn/settings.json` 的 `mcpServers`、项目 `.mcp.json`（需批准），或 `--mcp-config` + `--strict-mcp-config` 隔离其它 MCP [C11] |
| 超时（必调） | 单服务器 `timeout`（毫秒）设 `600000`；启动超时环境变量 `MCP_TIMEOUT`（默认 30s，是**客户端进程**环境变量，写 `mcpServers.*.env` 只传给服务端）；`CLAUDE_CODE_MCP_AUTO_BACKGROUND_MS`（默认超 2 分钟转后台，流水线设 `0`）[C1] | `startup_timeout_sec`（默认 **10**）设 `30`；**`tool_timeout_sec`（默认 60，出板必设）`600`** [C4][C5] | `timeout`（毫秒）设 `600000`；**勿写 `protocolVersion:"2026-07-28"`**（需服务端支持 `server/discover`，本服务不支持），省略自动握手 [C11] |
| 权限审批 | `allowedTools` 预批；`readOnlyHint` 辅助判断 [C2] | `default_tools_approval_mode`（`auto/prompt/writes/approve`）：`writes` 拦所有未标 `readOnlyHint` 的工具（含本服务 `check_environment`）；`enabled_tools`/`disabled_tools` 过滤 [C5] | `trust:true` 跳过确认，`alwaysAllow:[工具名]` 逐项免确认，`includeTools`/`excludeTools` [C11] |
| Skill 目录 | `~/.claude/skills`、项目 `.claude/skills` [C1] | 项目 `.agents/skills`、用户 `~/.agents/skills`（及旧 `~/.codex/skills`）；**0.176.0 起默认省略 Skill 描述**（`omit_skill_descriptions`），建议设 `[features] omit_skill_descriptions = false` [C6] | 用户 `~/.qoder-cn/skills`、项目 `.qoder/skills`，兼容发现 `.agents/skills`（IDE 文档明确）；改后用 `/skills reload` [C27][C12] |
| 斜杠 / 模板 | MCP Prompt 原生映射为 `/mcp__lceda-carrier__carrier-board-workflow`（`mcp__` 形式服务器名连字符转下划线）；`.claude/commands/*.md` 仍兼容但**已并入 Skills**，可加 `disable-model-invocation: true` [C1][C3] | `~/.codex/prompts/*.md` **已弃用**，官方建议改用技能 [C7] | CLI 命令放 `.qoder/commands/` 或 `~/.qoder-cn/commands/`，按文件路径派生命名（`git/commit.md`→`/git:commit`）；官方未承诺 MCP Prompt 自动映射聊天斜杠，用本地 `.md` 最稳 [C9] |
| 无头参数 | `claude -p --output-format stream-json --verbose --max-turns N`；`--mcp-config` + `-p`（v2.1.221+）会等服务器连接（受 `MCP_TIMEOUT` 限），但首连失败可能继续跑却丢工具——必须查 `system/init` 的 `mcp_server_errors` [C1][C2] | `codex exec --sandbox workspace-write --json --output-schema <schema.json> --output-last-message <out.json>`（`--full-auto` 已停用；`codex exec resume <ID> <提示>` 续跑）；默认只读沙箱；项目 MCP 可在沙箱外执行 [C8] | `qodercn -p -o json --max-turns N -w <目录> --permission-mode auto`（国际版 `qoder`）；官方明确**纯文本无头下未预批的弹窗操作自动拒绝** [C13] |

传输选择【建议】：stdio 随客户端拉起回收、绑定本机桥与文件系统，继续唯一主推；远程 HTTP 传输留待以后做团队包库或远端出板机再议。

**可抄配置（【建议】，路径换实际值，JSON 内用正斜杠）**：
Claude Code（合入 `~/.claude.json` 的 `mcpServers`）：
```json
"lceda-carrier": { "type": "stdio", "command": "D:/nodejs/node.exe", "args": ["D:/扩展板/carrier-mcp/server.mjs"], "env": { "LCEDA_PRO_EXE": "C:/Program Files/lceda-pro/lceda-pro.exe" }, "timeout": 600000 }
```
Codex（`~/.codex/config.toml`）：
```toml
[mcp_servers.lceda-carrier]
command = 'D:\nodejs\node.exe'
args = ['D:\扩展板\carrier-mcp\server.mjs']
startup_timeout_sec = 30
tool_timeout_sec = 600
default_tools_approval_mode = "writes"
[features]
omit_skill_descriptions = false
```
Qoder CLI（合入 `settings.json` 的 `mcpServers`；IDE 同条目入 `mcp.json`）：
```json
"lceda-carrier": { "command": "D:/nodejs/node.exe", "args": ["D:/扩展板/carrier-mcp/server.mjs"], "timeout": 600000, "alwaysAllow": ["list_slot_packs", "list_block_packs", "validate_wiring_table"] }
```

### 1.3 形态 B：现有 3 个 Prompt 用法与薄命令模板

【事实】3 个现有 Prompt（`lib/prompts.mjs`）：`carrier-board-workflow(requirement)`（插排板 7 步）、`block-board-workflow(requirement)`（区块板 7 步，含 `omitGroups` 等）、`repair-wiring-errors(planJson, errorsJson)`（最小改错、最多 3 轮、禁盲调脚序）。Claude Code 可直接输入 `/mcp__lceda-carrier__carrier-board-workflow 做一块2路电机扩展板` 或 `/mcp__lceda-carrier__repair-wiring-errors <plan> <errors>` [C1]。

【建议】流程正文放 `lib/prompts.mjs` **单源导出**，安装器据此生成各端薄命令，杜绝三份文案漂移：Claude 直接用 MCP Prompt，另给中文短别名 `~/.claude/commands/lceda-board.md`、`lceda-fix-drc.md`（加 `disable-model-invocation: true`）；Qoder 写 `~/.qoder-cn/commands/` 同名 `.md`；Codex 写薄包装技能 `~/.agents/skills/lceda-board/SKILL.md`。

可抄 `~/.qoder-cn/commands/lceda-board.md`：
```markdown
---
description: 一键按标准流程做嘉立创EDA扩展板/区块板
---
需求：$ARGUMENTS
严格按 lceda-carrier 技能：1) list_slot_packs/list_block_packs 选包，pinoutVerified=false 或 mechanicsVerified=false 先列风险等确认；2) 连线表写本任务目录 plan.json（不覆盖已有文件），validate_wiring_table 修到 ok:true 并处理 USB/DC 净空警告（最多3轮，超轮停下汇报）；3) 未获用户明确回复「确认出板」禁止 build_carrier_pcb；4) 获准后默认 isolatedSession 出板，如实汇报网络核对、verification 与未消警告。
```

### 1.4 形态 C：无人值守流水线（非交互模板与门禁）

【建议】外部 Node 编排脚本串行跑六阶段：**需求澄清（`design-brief.json`）→ 出 `plan.json` → 离线校验 → 实机生成 → 四重核对与独立挑刺 → 交付 zip**。
- **磁盘门禁**：脚本亲查 JSON 与哈希，不信模型口头汇报；阶段③直接调 `cli.mjs validate`（零模型消耗），阶段⑤审查员开新进程不带④的实现辩解。
- **每阶段新进程防断片**，同阶段重试用 `codex exec resume` 等接续且上限 3 次；无头环境禁用 elicitation。
- **Windows 转义与超时**：用 `spawnSync`/`execFileSync` 的 **argv 数组**传中文 prompt 与含空格/中文路径，不拼 `cmd /c`；`windowsHide:true`，单阶段超时（校验 2 分钟、出板 20 分钟），超时杀 CLI 进程树后服务端靠标准输入关闭退出、`build.mjs` `finally` 回收自建 EDA 会话。
- **最小权限预批**：不用 `--dangerously-skip-permissions`/`--yolo` 一把梭，只放行必需工具。

三端非交互命令模板（PowerShell 单行可复制，或拆成 argv 数组）：
```powershell
# Claude：子进程 env 另加 MCP_TIMEOUT=60000、CLAUDE_CODE_MCP_AUTO_BACKGROUND_MS=0，并检查 stream-json 首行 system/init 无 mcp_server_errors
claude -p --mcp-config ./mcp.pipeline.json --strict-mcp-config --output-format stream-json --verbose --max-turns 25 --permission-mode acceptEdits --allowedTools "Read" "Write" "Edit" "mcp__lceda-carrier__list_slot_packs" "mcp__lceda-carrier__list_block_packs" "mcp__lceda-carrier__validate_wiring_table" "mcp__lceda-carrier__build_carrier_pcb" "只读 plan.json 调 build_carrier_pcb 传 planPath，默认 isolatedSession，不改 plan，把工具返回 JSON 原样写入 build-summary.json"
# Codex（-c 覆盖键名首次用 codex exec --help 复核）
codex exec --sandbox workspace-write --output-schema ./build-summary.schema.json --output-last-message ./build-summary.json -c mcp_servers.lceda-carrier.tool_timeout_sec=600 -c mcp_servers.lceda-carrier.default_tools_approval_mode="auto" "只读 plan.json 调 build_carrier_pcb 传 planPath（默认 isolatedSession），不改 plan，按 schema 返回四重核对结果"
# Qoder（mcp.pipeline.json 只放 lceda-carrier，带 timeout:600000、trust:true）
qodercn -p -o json --max-turns 25 --permission-mode auto --mcp-config ./mcp.pipeline.json --strict-mcp-config -w "D:/work/job-001" "只读 plan.json 调 build_carrier_pcb 传 planPath（默认 isolatedSession），不改 plan，把返回 JSON 写入 build-summary.json"
```

可抄外部编排核心（`pipeline.mjs`，零依赖，已核对 `cli.mjs` 实测输出）：
```js
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import crypto from 'node:crypto';
const cwd = process.argv[2]; // 任务目录，内含 plan.json 与 mcp.pipeline.json
const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const run = (argv, ms) => spawnSync(argv[0], argv.slice(1), { cwd, windowsHide: true, encoding: 'utf8', timeout: ms,
  maxBuffer: 64 * 1024 * 1024, env: { ...process.env, MCP_TIMEOUT: '60000', CLAUDE_CODE_MCP_AUTO_BACKGROUND_MS: '0' } });
// ③ 纯离线校验门禁（cli.mjs 固定输出单行 JSON、退出码 0/1）
const pHash = sha(`${cwd}/plan.json`);
const vr = run([process.execPath, 'D:/扩展板/carrier-mcp/cli.mjs', 'validate', '--plan', `${cwd}/plan.json`], 120000);
const v = JSON.parse(vr.stdout.trim());
fs.writeFileSync(`${cwd}/validation-report.json`, JSON.stringify({ ...v, planSha256: pHash }, null, 2));
if (vr.status !== 0 || !v.ok) throw new Error('离线校验未过：' + JSON.stringify(v.errors));
// ④ 全新无头进程实机出板（示例 Codex；换 Claude/Qoder 只换 argv）
const br = run(['codex', 'exec', '--sandbox', 'workspace-write', '--output-last-message', `${cwd}/build-summary.json`,
  '-c', 'mcp_servers.lceda-carrier.tool_timeout_sec=600', '-c', 'mcp_servers.lceda-carrier.default_tools_approval_mode="auto"',
  `只读 ${cwd}/plan.json 不得修改，调 build_carrier_pcb 传 planPath=${cwd}/plan.json（默认 isolatedSession），把工具完整返回 JSON 原样写入 ${cwd}/build-summary.json。`], 20 * 60 * 1000);
const b = JSON.parse(fs.readFileSync(`${cwd}/build-summary.json`, 'utf8'));
if (sha(`${cwd}/plan.json`) !== pHash || !(b.netVerification?.ok && b.autoRouting?.success && b.verification?.ok && b.selfCheck?.passed))
  throw new Error('plan 被改动或四重核对未全过，保留现场交人工，禁止盲重试');
```
（后续阶段同理：⑤独立审查进程读 `plan.json`+报告写 `review-report.json` 并由脚本查 `verdict!=='fail'`；⑥脚本检查工程文件与截图存在后打 zip。）

### 1.5 外部 AI PCB 框架/产品的编排模式与借鉴（【事实】附 URL + 【建议】）

KiCad MCP 生态、tscircuit、嘉立创 `eext-run-api-gateway` 等架构细节已在 `docs/opensource-pcb-automation-research.md` 详述（EasyEDA 侧亦有 MCP 桥接开源项目 EasyEDA Copilot [C28]），此处只提炼「需求→原理图→PCB→审核」编排范式不重复展开：
- **代码即硬件 + 编译器门禁**：atopile 与 tscircuit 让 AI 写声明式硬件代码/电路 TSX，改动先过编译器，复用经过验证的电路块与由数据手册生成封装的库，并以公开基准（如 EEBench）评测电路设计能力 [C29]。
- **全流程单智能体 + 工程师审批门**：Flux.ai 的 AI 硬件工程师流程为「自然语言→设计方案→结合实时库存/价格查料选型→BOM 与原理图→布局布线→ERC/DRC、仿真与数据手册核对→Gerber/BOM/贴片坐标」，保留工程师审阅批准节点 [C30][C31]。
- **约束驱动「编译器」+ 多候选比选**：Quilter 输入已有原理图与约束，云端并行跑多个物理驱动布局布线候选并按信号/电源完整性、电磁兼容与可制造性评估，**由人从候选里挑**而非盲信唯一输出 [C32]。CELUS、Circuit Mind、JITX 则偏「需求参数→功能块参考设计与选型，或参数化代码约束出图」，再把原理图/BOM 交回主流 EDA 做后端布局布线（行业综述见 [C31]）。

【建议/推断】三点借鉴（不照搬、不在服务端加 LLM）：① 领先产品靠**声明式输入 + 确定性校验门禁 + 已验证复用库**而非模型闲聊，印证本项目连线表、离线核对与包库路线；② Flux 先审设计与查料再画板，对应确认卡①；③ 多候选比选适合放在**离线阶段并行出 2–3 套板框候选**（各存独立子目录与预览图供人挑），挑定一套再串行实机出板。

---

## 2. 外接多智能体角色分工（服务端不内置 LLM）

### 2.1 五角色职责与工具边界（【建议】）

| 角色 | 产出 | 允许的本 MCP 工具 | 硬禁用 |
| --- | --- | --- | --- |
| 1 需求与选型工程师 | `design-brief.json` + 候选包与 LCSC 初核 | 两个 `list_*` 包工具 + 外部查证 | 出板、`auto_route_pcb`、`run_eda_js` |
| 2 电路/连线架构师 | `plan.json`、`decisions.md` | 两个 `list_*`、`validate_wiring_table` | 同左（不出板） |
| 3 布局布线工程师 | 修 `originMm`/板框消净空、出板与补布线 | 两个 `list_*`、校验、`build_carrier_pcb`、带 `sessionId` 的 `auto_route_pcb` | 省略 `sessionId` 的补布线、擅自 `viaPanel:true` |
| 4 DRC/可靠性审查员（独立挑刺） | `review-report.json`（`verdict: pass/warn/fail`） | 两个 `list_*`、校验、`Read` | 一切写/出板工具（只读，不能自改自夸） |
| 5 制造交付专员 | BOM/LCSC 核对表、交付 zip | 只读文件与打包命令 | 改电气网络 |

角色 4 必须开**全新上下文**：写连线表的模型有自我确认偏差，爱把电气警告解释成「没事」；审查员只看连线表、区块参数/热模型/指南与校验报告挑刺。

### 2.2 三家子智能体（Subagent）文件示例（格式【事实】）

- **Claude Code**：放 `~/.claude/agents/<名>.md` 或 `.claude/agents/<名>.md`。必填 `name`（不含 `:`）、`description`；支持 `tools`（含 `mcp__server__tool` 或 `mcp__server__*`）、`disallowedTools`、`model`、`permissionMode`、`maxTurns`、`mcpServers`、`background` 等。注意 `skills` 字段会把**完整 SKILL.md 注入**子上下文（审查员不配）；`isolation: worktree` 只隔离 Git 文件，**不隔离 EDA 进程与绝对路径输出** [C14]。可抄：
```markdown
---
name: drc-reviewer
description: 独立审查扩展板电气、净空与针序风险，只读不改板
tools: Read, Grep, mcp__lceda-carrier__list_slot_packs, mcp__lceda-carrier__list_block_packs, mcp__lceda-carrier__validate_wiring_table
disallowedTools: mcp__lceda-carrier__build_carrier_pcb, mcp__lceda-carrier__auto_route_pcb, mcp__lceda-carrier__run_eda_js
model: inherit
maxTurns: 12
---
你是未参与编写的独立审查员，不替作者找理由。核对端口电压/电流窗口、极性保护、USB/DC 净空与安装孔（layoutChecks）、pinoutVerified/lcscVerified=false 披露、大电流回流与去耦。结论写 review-report.json（verdict, findings:[{severity,code,evidence,fix}]），fail 项给具体改法，不调出板工具。
```
- **Codex**：放 `.codex/agents/*.toml` 或 `~/.codex/agents/*.toml`，必填 `name`、`description`、`developer_instructions`；角色**继承父会话权限、模型与 MCP**，`[agents] max_concurrent_threads_per_session` 限并发子线程（多智能体开关 `[features] multi_agent` 以本机配置参考复核）[C15][C16]：
```toml
name = "drc_reviewer"
description = "独立审查连线表电气与机械风险，只读"
developer_instructions = "只读 plan.json、包定义与 validate_wiring_table 结果，核对电压电流窗口、极性保护、USB/DC 净空、安装孔、pinoutVerified/lcscVerified，写 review-report.json（verdict, findings[]）。绝不调用 build_carrier_pcb、auto_route_pcb、run_eda_js。"
```
  因 Codex 角色继承 MCP，【建议】无头硬隔离：审查阶段单独起 `codex exec`，挂第二个 MCP 条目 `lceda-ro` 并设 `enabled_tools = ["list_slot_packs", "list_block_packs", "validate_wiring_table"]`。
- **Qoder**：放 `~/.qoder-cn/agents/<名>.md` 或 `.qoder/agents/<名>.md`，支持 `name/description/tools/model/skills/mcpServers`（可用 `/create-subagent` 生成）[C17]；CLI 支持 `qodercn agents`、`--agents '<JSON>'` 单次注入、`/agents reload` 与内置只读 `Explore/Plan` [C12][C18][C19]：
```markdown
---
name: drc-reviewer
description: 独立审查扩展板电气与机械风险，只读
tools: Read, Grep, Glob
model: auto
---
独立审查员：读任务目录 plan.json、validation-report.json 与包参数，按电压电流窗口、极性保护、USB/DC 净空、安装孔、未核实针序输出 review-report.json（verdict, findings[]），不改 plan.json。
```
（【推断】Qoder 省略 `mcpServers` 时是否继承父 MCP 未在示例明示，无人值守审查用独立进程加工具白名单最稳。）

### 2.3 进程共享、隔离与单飞锁（【事实 + 建议】）

- **可共享同一 stdio MCP 并行**：两个 `list_*` 与 `validate_wiring_table`（无状态、临时目录随机）；大返回体注意缓存到本任务目录。
- **必须隔离目录/文件名**：候选方案各放 `work/jobs/<jobId>/cand-A/` 等独立子目录，严禁共用 `plan.json`、`screenshotPath`；`worktree` 隔离保护不了 EDA 画布和绝对路径输出 [C14][C19]。
- **离线并行、实机默认串行**：默认 `isolatedSession:true` 虽支持多独立会话并行，但同时开多个嘉立创实例做导入、布线、DRC 很吃内存与桥稳定性（本机已有 6 个用户在用的 EDA 进程）。`viaPanel` 已由面板队列串行；建议普通 `build_carrier_pcb` 服务端加进程内信号量**默认并发 1**（环境变量 `LCEDA_MAX_PARALLEL_BUILDS` 可调高），`viaPanel` 不再重复入队防超时叠加。
- **不破坏 7 工具契约的做法**：工具名、必填参数、`tools/list`（7 项）、`prompts/list`（3 项）全不变。① 相同 `planSha256` 已有在途任务时复用结果或返回 `{ok:false, code:'BUILD_IN_PROGRESS', retryAfterMs}` 防双击重跑；② 客户端请求带 `params._meta.progressToken` 时每 15–20 秒发 `notifications/progress`；③ 队列状态作附加可选字段挂到 `check_environment` 返回（或以后加 `lceda-carrier://jobs/<id>` 资源，自检只要求 `resources>=10`）；④ 服务端内部超时（出板 480s、布线 300s）保持小于客户端 `timeout:600000`，防止客户端先超时而后台还在建工程。

---

## 3. 上下文工程：防断片、防幻觉、防爆炸

### 3.1 五个外置状态文件与工具衔接

【事实】前研已证 compact 是有损摘要；现有校验与出板工具都支持 `planPath`，传路径比每次塞整段 JSON 省上下文。

【建议】每块板设唯一 `jobId`，固定目录 `work/jobs/<jobId>/`：
1. **`design-brief.json`**（需求事实源，模型/脚本写）：`{schemaVersion, jobId, rawRequirement(用户原话), inputs:{supplyVoltageV, maxCurrentA, interfaces[]}, mechanical:{boardMaxMm, mountingHoleMm, cableDirection}, openQuestions:[{id, field, question, options}], approvals:[{gate, planSha256, approvedAt, evidence}]}`。`approvals` 只由外部脚本或面板桥在用户真实确认后写，模型禁自填；plan 哈希变则旧批准失效。
2. **`plan.json`**：权威连线表；传 `planPath` 调用。派生草稿区块放任务子目录 `packs/` 用 `blockPacksDirs` 加载，不污染源包目录。
3. **`validation-report.json`**：校验返回原样 + `{planSha256, validatedAt, issuesSignature}`（`issues` 的 `code+path` 排序哈希）。连续 2 轮 `issuesSignature` 与 `errors.length` 不变 → 判定死循环停机交人。
4. **`build-manifest.json`**：由出板工具收尾时原子写（先临时文件再改名，成败都写）：`{jobId, planSha256, channel, sessionId, projectFile, projectDir, screenshotPath, netVerification, autoRouting, verification, fourWayPassed, startedAt, finishedAt, error}`。其中总通过标志由服务端判：非面板通道且网络核对、自动布线、完整核对、自检四项 `ok/passed` 全真才为真；面板通道固定为假并附原因。
5. **`decisions.md`**：追加日志「时间 | 选型/换料/改坐标/omitGroup | 证据（数据手册页码、LCSC 链接、截图） | 放弃的备选」。

**衔接现有工具、不新增状态工具（【建议】）**：不加第 8/9 个工具——既避免破坏 `install.mjs` 的 `tools===7` 断言，也避免「任意路径写文件」工具被提示注入滥用。新会话恢复协议写进 Skill 前部：先读 `build-manifest.json` 与 `design-brief.json` 核 `planSha256`；一致且 `fourWayPassed:true` 直接交付；有未答 `openQuestions` 先问人；否则从 `plan.json` 重跑离线校验续起。桌面三端有原生文件工具；纯 API Agent（无文件工具）由调用它的外部主程序保管这 5 个 JSON（或以后用只读 MCP 资源查状态）。

### 3.2 Skill 瘦身与三层加载拆分清单

【事实】现 `SKILL.md` 16.6KB 且红线沉底；前研指出模型必读 `SKILL.md` 全文而 `references/` 按需读；Codex 0.176.0 起默认省略技能描述，故 frontmatter `description` 必须写全触发词（或按 §1.2 设 `omit_skill_descriptions = false`）[C6]。

【建议】三层结构：
- **第 1 层薄 `SKILL.md`（红线 ≤200 行，目标 ≤130 行、≤6KB）**：
  - `description` 含「扩展板、载板、嘉立创EDA、插排、连线表、DRC、电路区块」触发词。
  - **第 1–25 行五条安全红线**（现 §4 上移）：禁编 LCSC/器件 UUID/脚序；`pinoutVerified:false` 必问；同脚双网与电源极性禁短路；不动用户当前工程、不覆盖用户文件、不传裸 `auto_route_pcb`；没过完整 `verification` 不宣称四重核对通过。
  - 第 26–80 行：一页决策树 + 7 步主流程（选包→写 `plan.json`→离线校验与净空/电气警告→确认闸门→默认隔离会话出板→读 `build-manifest.json` 验收→交付）。
  - 第 81–120 行：工具与 CLI 速查 + `references/` 索引（每条注明何时必读）。
- **第 2 层 `references/` 五册**（`install.mjs` 的 `copyTreeFiltered` 递归拷整个 Skill 目录，**安装器零改动**；插件打包确认带上 `skills/` 整目录）：
  1. `packs-and-pinout.md`：针序焊盘映射、`pinoutVerified/mechanicsVerified` 规则、USB-A≥15/USB-C≥12/KF301≥12/DC≥15mm 净空与 `originMm` 实例。
  2. `blocks-and-electrical.md`：`verifiedLevel`（`L0-reference` 到 `L3-pilot-batch`）、`omitGroups` 白名单、`partShiftMm`（单轴 ≤20mm）、`derive-block`、四类电气核算与降额。
  3. `routing-and-fourway-check.md`：回流路径、电源分配网络（PDN）与过孔、电源跨跳、跨接铺铜风险、四重核对字段与 DRC 计数含义。
  4. `panel-bridge-and-sessions.md`：`.eext` 安装与开启 AI 直连、开启本机面板桥方法、配对令牌保密与断连排查、面板通道局限、可视保留窗口参数用法。
  5. `delivery-and-lcsc.md`：LCSC 核料表、3D 插拔方向与前嘴探出（0.5–1mm）、手工补 M3 安装孔（工具不自动放）、外壳开孔、「针序待核/参考图未实测」丝印交代。
- **第 3 层 MCP `resources`（20 条）与 3 个 Prompt**：给只挂 MCP 的宿主用；用脚本与 `references/` 同源同步防漂移。同时把 `SERVER_INSTRUCTIONS`（11.5KB）压到约 2.5–3KB 主干——字段细节工具 `description` 已有（出板描述单条近 2KB），三处重复既费 token 又易规则打架。

### 3.3 防幻觉与「拿不准怎么问人」

**LCSC 料号与针序（【事实 + 建议】）**：
- 【事实】包数据已有 `pinoutVerified/mechanicsVerified/pinMapByPinNumber` 与 `verifiedLevel/lcscVerified/parts[].lcsc`；`lib/blocks.mjs` 已把「`L2/L3` 实测级但 `lcscVerified:false`」降级警告；`allowUnverifiedPinout` 在校验里放 `plan` 内（出板工具顶层与 `plan` 内均可传）。
- 【建议】LCSC C 号只准来自包内 `lcsc` 字段（核 `partDesc` 封装）或**实际查证工具**返回。完整仓库可跑 `python -I tools/price/lcsc_price.py`；插件 zip 无此脚本，【建议】二期把零依赖 Node 版 LCSC 搜索加进 `runtime/` 与 CLI，过渡期让有联网/浏览器的 Agent 上立创商城网页核对 C 号、型号、封装、库存与阶梯价。**凭记忆编的 C 号一律标 `lcscVerified:false` 进待核清单**，不编器件库 UUID 或近似封装。
- 针序只准来自 `pinMapByPinNumber` 或数据手册页码；未核实针序默认阻断，用户授权后丝印标「针序待核」并如实提醒。

**elicitation（表单征询）现状（【事实】）**：
- 协议前提：客户端 `initialize` 声明 `capabilities.elicitation`（form/url），服务端发 `{id, method:'elicitation/create', params:{message, requestedSchema}}`。而本服务 `server.mjs` 既不存客户端 capabilities，又会把响应帧回成 `-32601`。
- **Claude Code**：交互会话自动弹窗，支持 `Elicitation` Hook 或 SDK `onElicitation` 代答；但 `-p` 无处理器会超时报 `question unanswered` 或取消任务 [C1][C20]。
- **Codex**：`approval_policy.granular.mcp_elicitations` 控制弹窗 [C5]；社区更新记录显示 0.129 TUI 支持展示、0.176 修表单整数精度 [C21][C22]；`codex exec` 无人可答。
- **Qoder CLI**：有 `Elicitation`/`ElicitationResult` Hook（可 `action:'accept'` 代答），但**官方明确只对当前会话动态添加（含 SDK）的 MCP 服务触发，从项目/用户设置或插件加载的共享服务不触发**，且「当前会话无法提问时默认答复 `cancel`」[C23]——按配置安装的本服务恰在 Hook 范围之外。

【建议】**一期不用表单征询也不用采样（sampling，服务端请客户端调模型）**，统一走结构化问题返回降级：工具返回 `{ok:false, code:'NEED_USER_INPUT', questions:[{id, field, question, options:[{value,label,impact}], recommendedOption, riskNote}]}`（沿用现有问题数组风格、不加新工具），模型翻成带推荐项与后果的编号问题发聊天停下，人答后写需求简报续跑——全客户端通用不卡死。二期若加征询，须先修服务端三处：存客户端能力声明、入口先判方法名把响应帧交给挂起请求表（带超时与拒绝降级）、只在交互模式开启。

### 3.4 MCP Apps（原 MCP-UI / OpenAI Apps SDK）可用性与路线对比

【事实】MCP Apps 是官方扩展 `io.modelcontextprotocol/ui`：工具 `_meta.ui.resourceUri` 指向 `ui://` 资源（MIME `text/html;profile=mcp-app`），宿主在沙箱 iframe 渲染、经 AppBridge 代理工具调用；不支持 UI 的宿主必须仍收到有意义的文本结果 [C24][C25]。官方说明宿主支持不一，矩阵页 [C26] 本次抓取超时未逐格核对（不臆造勾选状态）。Claude Code 把 UI 资源从 `@` 建议与普通资源列表工具结果中隐藏，`_meta.ui.visibility` 控模型可见性 [C1]。

| 路线 | 体验 | 跨端可用性 | 成本与风险 |
| --- | --- | --- | --- |
| **MCP Apps 内嵌卡片** | 最好：连线确认表单、2D 预览、DRC 卡片点选确认 | 【推断】窄：三家终端无头窗口（TUI）无 HTML iframe 渲染面只能看文本；Qoder IDE 支持未见官方承诺；富桌面/Web 宿主较好 | 要开发打包 HTML/JS 前端，违背纯 `.mjs` 零依赖轻量现状；按钮回传与权限超时协同复杂 |
| **`.eext` 面板桥 + 聊天摘要/截图** | EDA 原生面板放 plan 摘要与确认按钮，聊天发摘要表 + `screenshotPath` PNG（模型也能自读图查） | 宽：支持 stdio MCP + 装 `.eext` 即可，文本/截图不挑宿主 | 桥代码已在；风险是真机 CORS/PNA 与 `runBuild` **待联调**、token 配对摩擦、`viaPanel` 缺完整 `verification` |

【建议】主链路选**面板桥 + 聊天摘要表 + 截图/离线矢量预览**：① 先跑通面板真机联调，并让面板通道出板后补跑核对、填上完整核对报告，消除四重核对缺口；② 命令行按摆位坐标与板框生成自包含离线网页矢量布局草图供确认，成本极低；③ 聊天内嵌卡片列二期可选增强，仅对已确认支持该扩展的宿主下发，普通文本结果照常返回。

---

## 4. 交互与人在回路（Human-in-the-loop, HITL）：AI 跑 90%

### 4.1 六个必须停下让人确认的闸门（【建议】）

| 闸门 | 触发条件（机器可判） | 给用户看什么 |
| --- | --- | --- |
| G1 针序/机械未核 | `pinoutVerified:false`、`mechanicsVerified:false`，或低于 `L2-board-tested` 包用于主电源/关键信号 | 哪个包哪脚/孔距未实测、后果（插不进/烧板）与替代包 |
| G2 换料/LCSC 未核 | 非内置包选型、`lcscVerified:false`、`derive-block` 改电压电流等级 | 新旧型号、C 号查证状态、封装与电气差异表 |
| G3 电源与大电流 | `electricalChecks` 超压/超流/超窗/温升报警，或极性/B+/B-/M+/M- 改动 | 电压电流预算、温升估算、保险丝/降额建议 |
| G4 死循环/核对失败 | 离线修 3 轮仍 `ok:false`；`issuesSignature` 两轮不变；`mismatches` 非空或 `verification.ok:false` | 剩余错误码、DRC 数与截图、已试改法，由人拍板 |
| G5 动现场/占面板 | `viaPanel:true`、`headless:false, keepSessionOpen:true`、对已有板 `auto_route_pcb` | 会开/留哪个窗口、绝不碰哪个现有工程 |
| G6 交付/下单前 | 导出 Gerber/BOM、打样付款前 | 四重核对状态、3D 插拔方向、前嘴探出 0.5–1mm、补 M3 孔、外壳开孔、「针序待核/参考图未实测」丝印、BOM 库存价 |

**纪律**：任何确认超时无人答 → **暂停并保留现场**，绝不默认同意；`approvals[]` 只由脚本/面板桥在人真实点击后按当前 `planSha256` 写入，防止模型伪造授权或改完连线沿用旧批准。

### 4.2 「自动跑 90%」体验流程

1. **全自动段**：大白话需求 → 选型写 `design-brief.json`/`plan.json` → 离线修错消净空警告 → 独立审查员挑刺 → 生成 2D 预览图。
2. **确认卡 ①（合并 G1+G2+G3）**：聊天只发一张 ≤15 行中文摘要表（接口针序、电源温升、未核风险、板框方向），问一句「回复『确认出板』即实机生成，要改哪项直接说」；`.eext` 面板已连时同步显示摘要和大按钮 **「确认并出板」**（聊天确认或面板点击二选一，不双重确认）。
3. **全自动实机段**：默认 `isolatedSession:true` 隐藏独立窗口跑完自动关（想围观再按 G5 开可视窗），有进度通知时报阶段，不刷屏。
4. **确认卡 ②（G4 结果验收）**：模型先自读截图查布局丝印，再发截图路径 + 四重核对打勾表 + 剩余警告与未放 M3 孔提醒；用户回「打开看看」开保留窗口，回「可以交付」继续。
5. **确认卡 ③（G6 下单）**：打包交付 zip（plan、5 状态文件、截图、BOM/LCSC 核对表、工程路径说明），列 5 项人工打勾清单收尾。

用户全程只需 2 次回复，随时可喊停恢复。

---

## 5. 一句话安装 / 迁移体验（基于 `install.mjs` 升级）

### 5.1 对现有安装器的升级清单（【建议】）

1. **P0 加 `codex` 目标**（入 `ALL_CLIENTS` 与 `auto` 探测 `~/.codex`）：直接改 `~/.codex/config.toml`，仿现有 `mergeDshPatch` 标记块幂等法：维护唯一 `# >>> lceda-carrier-mcp` 至 `# <<< lceda-carrier-mcp` 区间并**追加到文件末尾**（防止区间里的 `[mcp_servers.lceda-carrier]` 表头把后续用户全局裸键吞进本表）；区间外原文逐字节保留，写前 `.bak-lceda-<ts>` 备份，`--uninstall` 只删该区间。块内用 TOML 单引号写 `command`、`args`、`startup_timeout_sec=30`、`tool_timeout_sec=600`、`default_tools_approval_mode="writes"`（及 `env`）。写后语法自检：有 Python 用 `python -I -c "import tomllib,sys;tomllib.load(open(sys.argv[1],'rb'))"` 只读解析，失败立即从备份还原。
2. **P0 Qoder 双写 + 超时补齐**：Qoder 同时合并 `mcp.json`（IDE）与 `settings.json` 的 `mcpServers`（CLI），条目带 `timeout:600000`、不设 `protocolVersion`；Claude `entry` 加 `timeout:600000`。Skill 额外同步一份到 `~/.agents/skills/lceda-carrier`（Codex 认、Qoder 也兼容发现 `.agents/skills`）。
3. **P0 补只读标注**：给 `check_environment`、`validate_wiring_table` 加 `readOnlyHint:true`（注明前者 `startPanelBridge:true` 只拉起本机桥、不改工程），让 Codex `writes` 审批只拦真出板工具。
4. **P1 单源生成命令与可选角色**：按 §1.3 生成三家 `lceda-board`/`lceda-fix-drc`（Claude 也可写成 `~/.claude/skills/<名>/SKILL.md`，直接敲 `/lceda-board` [C3]）；可选 `--with-agents` 写入 §2 审查员文件。
5. **P1 自检加固**：`selfCheckMcp` 把 `===7`/`===3` 放宽为 `>=`，保持只跑离线 `validate_wiring_table`、绝不调 `check_environment` 或出板工具；保留 `--dry-run`/`--uninstall`/`--skip-check` 与持久目录迁移。

### 5.2 换机/换客户端时发给当前 AI 的一句话模板

```text
请把「嘉立创EDA载板 MCP（lceda-carrier）」安装/迁移到本机 Qoder IDE、Qoder CLI、Claude Code、Codex CLI。纪律：绝不启动或连接 lceda-pro.exe，不碰任何嘉立创EDA工程，不做 git 写操作，不改安装目标以外的源码。
1. 源码放持久目录（别放 Temp；Git Bash 下先 cd 进目录用相对路径跑 tar，或用 C:/Windows/System32/tar.exe，避免 D: 冒号被当远端主机），用绝对路径 node 先跑：node install.mjs --client auto --dry-run。
2. 确认不覆盖其它 MCP 后去掉 --dry-run 正式装。核对：各配置有 .bak-lceda- 备份；Codex config.toml 的 lceda-carrier 有 tool_timeout_sec=600；Qoder 的 mcp.json 和 settings.json 的 mcpServers 两处都写了且 timeout=600000；Claude 条目 timeout=600000；都没设 protocolVersion="2026-07-28"。若当前安装器还没支持 codex 或 Qoder settings.json，请你先备份再按上述参数幂等补齐（只改 lceda-carrier 一项，其它配置原样保留）。
3. 跑安装器内置离线自检（只连本机 stdio 服务做握手、列工具/提示/资源并跑离线连线校验，不开 EDA）；失败把报错原样给我，别反复重试。
4. 告诉我重启后怎么验证：Claude Code 敲 /mcp 或 /mcp__lceda-carrier__carrier-board-workflow，Qoder 敲 /mcp（CLI 可 /mcp reload），Codex 新终端跑 codex mcp list。最后给我一句测试做板的大白话指令。
```
手动健康检查命令出处 [C1][C4][C11]；`tar` 冒号坑规避沿用 `INSTALL.md`。

---

## 6. 落地优先级与参考来源

**【建议】路线图**：一期（不破 7 工具契约）修裸布线回落隐患、补只读标注、Skill 瘦身拆册、`install.mjs` 补三端超时/Codex/双写/命令模板；二期加实机并发闸、清单文件原子写、进度通知、Node 版查料与流水线脚本；三期跑通面板桥真机联调并补齐面板通道完整核对，再视需加交互征询与聊天内卡片。

**一句话总结**：服务端守住「零 LLM、零依赖、7 工具契约」；聪明交给外部脚本、磁盘状态、薄 Skill、独立审查员和 3 张确认卡。

**参考来源 URL**：
- [C1] Claude Code MCP：https://code.claude.com/docs/en/mcp
- [C2] Claude Code CLI 参考：https://code.claude.com/docs/en/cli-reference.md
- [C3] Claude Code 命令与 Skills 合并：https://code.claude.com/docs/en/slash-commands.md
- [C4] Codex MCP：https://www.codex-docs.com/docs/extend/mcp
- [C5] Codex 配置参考（超时/审批/elicitation）：https://www.codex-docs.com/docs/config-file/config-reference
- [C6] Codex Skills 与描述省略：https://www.codex-docs.com/docs/build-skills
- [C7] Codex 自定义提示词弃用：https://www.codex-docs.com/docs/custom-prompts
- [C8] Codex 非交互 `codex exec`：https://www.codex-docs.com/docs/non-interactive-mode
- [C9] Qoder CLI 斜杠命令：https://docs.qoder.cn/cli/commands
- [C10] Qoder IDE MCP `mcp.json`：https://docs.qoder.cn/user-guide/guide-for-using-mcp
- [C11] Qoder CLI MCP 参考：https://docs.qoder.cn/cli/mcp-reference
- [C12] Qoder 加载排查与重载命令：https://docs.qoder.cn/cli/troubleshoot-loading.md
- [C13] Qoder CLI 无头脚本模式与权限：https://docs.qoder.cn/cli/run-in-scripts.md 、https://docs.qoder.cn/cli/cli-reference
- [C14] Claude Code 子智能体：https://code.claude.com/docs/en/sub-agents.md
- [C15] Codex 子智能体：https://www.codex-docs.com/docs/agent-configuration/subagents
- [C16] Codex 多智能体社区参考：https://developer.cloud.tencent.com/article/2776323?policyId=1003
- [C17] Qoder 自定义智能体：https://docs.qoder.cn/user-guide/custom-agent.md
- [C18] Qoder CLI 内置 Subagent 与 `--agents`：https://docs.qoder.cn/cli/built-ins 、https://docs.qoder.cn/cli/cli-reference
- [C19] Qoder 并行任务与 worktree：https://docs.qoder.cn/cli/parallel-tasks.md
- [C20] Claude Code 无头 elicitation 超时错误：https://code.claude.com/docs/zh-CN/errors
- [C21] Codex 0.129 elicitation 记录：https://aicatchup.com/news/codex-cli-0-129-vim-mode-resume-fork-hooks-browser
- [C22] Codex 0.176 elicitation 精度修复记录：https://aihot.news/items/kj40ya5r5jmx2rzpru1vfs89g
- [C23] Qoder Hooks 参考（Elicitation 范围与默认 cancel）：https://docs.qoder.cn/cli/hooks-reference.md
- [C24] MCP Apps 官方概览：https://modelcontextprotocol.io/extensions/apps/overview
- [C25] MCP Apps 官方仓库：https://github.com/modelcontextprotocol/ext-apps
- [C26] MCP Apps 客户端支持矩阵：https://modelcontextprotocol.io/extensions/client-matrix
- [C27] Qoder 技能目录与 `.agents/skills` 兼容：https://docs.qoder.cn/user-guide/skills.md 、https://docs.qoder.cn/qoder/skills.md
- [C28] EasyEDA Copilot（MCP 桥接嘉立创 EDA）：https://github.com/biosshot/easyeda-copilot
- [C29] atopile（硬件即代码、编译检查与 EEBench）：https://atopile.io/
- [C30] Flux.ai（AI 硬件工程师流程）：https://www.flux.ai/
- [C31] PCB AI 工具流程综述（Flux/JITX 等对比）：https://jlcpcb.com/hk/blog/ai-tools-for-pcb-design
- [C32] Quilter（物理驱动自动布局布线与多候选评估）：https://www.quilter.ai/
