# 精炼卡：外部智能体生态与 HITL 协同草案（原 43KB 草案已归档）

> 本质判断：这份是**协同机制草案**，已按跨端兼容性收敛进正式路线图。现行规则以《电路板演进与工具链优化路线图.md》§3 第 6/7 条与阶段 D 为准。

## 一、裁决差异（草案设想 → 现行定稿）
1. **不用 MCP elicitation / sampling / MCP Apps 做闸门**：Qoder 从配置加载的共享 MCP 不触发 Elicitation Hook，无头 `codex exec` / `claude -p` 无人应答会卡死。统一用工具结构化返回 `{ok:false, code:"NEED_USER_INPUT", questions:[...]}` + 聊天确认卡。
2. **Qoder 配置不双写**：只写 `~/.qoder-cn/settings.json` 的 `mcpServers`（本机已实连验证），不写 `mcp.json` 防双份挂载；超时 Qoder `900000`ms、Codex `tool_timeout_sec = 900`。
3. **模型不能自己批自己**：磁盘 `approvals[]` 只能由外部脚本或面板桥在用户确认后写入并绑 `planSha256`，连线表一改即失效；超时不答默认暂停，绝不默认同意。

## 二、仍可直接沿用的机制（阶段 A6/A9/D 采用）
- **五状态文件**：`work/jobs/<jobId>/` 下 `design-brief.json`、`plan.json`、`validation-report.json`、`build-manifest.json`（原子写）、`decisions.md`。服务端出板收尾自动写 `build-manifest.json`（含 `planSha256` 与 `fourWayPassed`；`viaPanel` 通道 `verification:null` 时 `fourWayPassed` 固定 false）。
- **多候选隔离**：候选目录 `cand-A/cand-B` 各自独立，严禁共用 `sessionId`、工程或 `screenshotPath`。

## 三、全文位置
- 原文全文：[`archive/external-agent-ecosystem-draft.md`](./archive/external-agent-ecosystem-draft.md)（默认检索不搜，加 `--all` 可查）。
