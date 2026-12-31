# 精炼卡：开源 PCB 自动化源码精读（原 53KB 报告已归档）

> 本质判断：这份文档是**同行开源项目源码调研**，不是现行规范。有价值的工程做法已吸收进根目录《电路板演进与工具链优化路线图.md》阶段 B/C；原文留在归档区备查。

## 一、现行结论去哪看
- 布线与布线后处理：路线图阶段 C（`lib/routeBackends.mjs`、`lib/routePost.mjs`、`routeOcto` 仅作关键主干预布）。
- 几何核对：`carrier-mcp/lib/pcbVerify.mjs`（纯铜皮几何并查集、四重核对）。

## 二、本篇独有的硬结论（数字速查）
1. **不是工具越多越好，是确定性后处理与门控**：只调 EDA 自带 `autoRouting` 就宣布完成是常见失败源；需配独立后处理（合并同网过孔、45° 拉直、共线点合并、≤6 段窗口局部替换）与几何短路/断路硬门控。
2. **八方向可见图优于网格 A\***：网格 A* 易出楼梯碎线；车道候选去重间距取约 **0.5mm**（不要用 2.2mm 把排针走廊滤没）。代码落点：`lib/octoRouter.mjs`、`lib/viaBridge.mjs`。
3. **许可证边界**：外部源码本地缓存位于 `D:\lxtx\research-pcb\src\`（本机目录，仅静态阅读未运行第三方脚本）；Freerouting 为 GPL，只作外部可选调用、不打包进本仓库。

## 三、全文位置
- 原文全文：[`archive/opensource-pcb-automation-research.md`](./archive/opensource-pcb-automation-research.md)。默认检索不搜归档层，加 `--all` 可查。
