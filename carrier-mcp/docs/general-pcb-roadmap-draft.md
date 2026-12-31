# 精炼卡：通用电路板架构与路线草案（原 53KB 草案已归档）

> 本质判断：这份是**裁决前草案**，其 P0–P3 路线已被正式定稿取代。现行执行**只看**根目录《电路板演进与工具链优化路线图.md》，本卡只留裁决差异备忘。

## 一、裁决差异（草案写法 → 现行定稿写法）
1. **工具数量**：草案建议扩到 7/3/20 之外或改工具集 → **定稿否决**：固定 7 工具 / 3 prompts / 20 resources，新能力走现有工具可选参数、`run_eda_js` 白名单 `template` 或 CLI 子命令。
2. **IR 格式**：草案另提 IR 2.0 Schema → **定稿收敛**：吸收进 `lib/ir.mjs` 施工 IR v1.1（原子 `components` + `powerTree` + `netClasses`），不另养平行 IR 文档。
3. **主航道**：通用原子器件能力是第二代集成板的**共用底层**，不另起「任意自由外星电路」主线；大电流 `B+/B-/M+/M-` 只对卡槽针脚硬禁，集成板功率端口走线宽/短回路/隔离硬检查。

## 二、仍可直接沿用的工程细节（阶段 A/B/C 采用）
- `packToolResult` 出口保护：紧凑 JSON >8192B 自动落盘 `work/tool-results/*.json`；截断返回必须保留 `ok/stage/netVerification.ok/verification.ok/autoRouting.success/selfCheck.passed` 原字段路径（注意是 `selfCheck.passed` 不是 `selfCheck.ok`），并附 `resultFile`。
- 三档布局：`layoutMode: legacy-flow`（纯旧 slots 默认）/ `hybrid`（卡槽作刚体组）/ `constraint`（集成板原子器件全约束）。

## 三、全文位置
- 原文全文：[`archive/general-pcb-roadmap-draft.md`](./archive/general-pcb-roadmap-draft.md)（默认检索不搜，加 `--all` 可查）。
