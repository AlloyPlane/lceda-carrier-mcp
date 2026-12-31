# 精炼卡：大模型工具调用机制与 Codex 源码拆解（原 94KB 报告已归档）

> 本质判断：这份文档是**外部源码拆解证据**，不是现行执行规范。现行改造结论已全部写进根目录《电路板演进与工具链优化路线图.md》，日常拼板/查资料**不要整篇读这份**（下方归档全文也只在溯源时按行区间精读）。

## 一、现行结论去哪看
- 执行与裁决：根目录《电路板演进与工具链优化路线图.md》§1（7/3/20 契约）、§3（草案冲突裁决）、阶段 A（工具返回落盘与并发闸）。
- 本机官方 CLI/API 铁证：同目录现行文档 `lceda-official-capabilities-audit.md`。

## 二、本篇独有的硬事实（溯源速查）
1. **Codex 客户端行为基线**（源码 commit `cfbdbdcc4a6308425c91e70d30fca332f1bdd530`，Apache-2.0）：MCP 工具返回超过约 **10,000 字节**会被截断；返回带 `structuredContent` 时图片块会被丢弃；无 `type` 的入参 schema 清洗后变空对象。因此本仓库返回一律用紧凑 JSON、大明细落盘。
2. **MCP 宿主裁剪**：部分插件宿主只保留 `initialize.instructions` 前 **1,000 字节**（本仓库前两条已压到 944B）。
3. **外部失败证据**：PCBWorld（LG AI Research，arXiv:2607.05915v3）与 tscircuit（版本 `0.0.3396`）等案例表明，让大模型直接生成原生 EDA 文件或自由布线成功率极低；可靠闭环是「模型写短连线表 → 确定性代码展开/校验/出板 → 独立几何与网表回读核对」。

## 三、全文位置
- 原文全文（未删一字）：[`archive/llm-agent-pcb-tool-use-research.md`](./archive/llm-agent-pcb-tool-use-research.md)。默认文档检索（`search-docs`）不搜归档层，需查全文时加 `--all` 或按 Read 行区间精读。
