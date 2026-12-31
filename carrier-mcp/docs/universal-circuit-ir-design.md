# 精炼卡：通用电路 IR 与防幻觉设计报告（原 67KB 草案已归档）

> 本质判断：这份草案的「独立 Circuit IR v2 工具族与平行格式」未采纳，但**快照哈希与确定性 ERC 判据**已吸收进正式路线图的规则层（阶段 A4/A5/B1）。现行设计以《电路板演进与工具链优化路线图.md》为准。

## 一、裁决差异
- **不新增工具**：否决新增 `compile_circuit_ir`、`lookup_lcsc_part`、`lock_part_snapshot` 三个 MCP 工具的建议；改由 `validate_wiring_table(includeIr)`、CLI 与 `run_eda_js` 白名单模板（`searchDevices`、`lockPartSnapshot`）承载。
- **不另立平行 IR**：在 `lib/ir.mjs` 施工 IR 上演进到 v1.1，规则层只读产出、执行层只读 IR。

## 二、本篇独有的硬数据与判据（阶段 A4/A5 直接采用）
1. **防幻觉证据**：SchGen 相关报道中模型直接产 KiCad 原生文件仅约 **3% 正确**；tscircuit `requiresVoltage` 只声明不校验电压——证明 ERC 必须服务端确定性代码执行。
2. **快照锁定**：`components` 来源分 `pack`/`lcsc`/`inline`；前两者回填真实 `deviceUuid/libraryUuid` 与脚号快照算 SHA-256（`canonicalJson` 键排序、`capturedAt` 不入哈希）；`inline` 强制 `verified:false`。哈希只防漂移与笔误，不防蓄意自算哈希，严格模式只信已核 packs 或 EDA 实抓缓存。
3. **ERC 建议阈值**（做成纯函数，默认阻断项进 `errors`）：I2C 上拉等效电阻并联窗口 `[1000,10000]`Ω（可配）；电压域冲突不靠网名猜；去耦检查豁免共享去耦与 0Ω/电感跳线；`noConnect` 显式声明不报悬空。

## 三、全文位置
- 原文全文：[`archive/universal-circuit-ir-design.md`](./archive/universal-circuit-ir-design.md)（默认检索不搜，加 `--all` 可查）。
