# 打板实测报告（模板）

> 申报 `verifiedLevel` 为 `L2-board-tested` 或 `L3-pilot-batch` 时**必须**附本报告。复制为 `community-packs/<pack-id>-test-report.md` 填写，并在模块包 JSON 的 `testEvidence.reportPath` 指向它。`testEvidence.boardRev` 必须与本报告的 boardRev 一致。**不要写真实姓名、微信号、学校名；核对人用代号。**

# 打板实测报告
- 模块包 ID：
- packVersion：
- boardRev：
- verifiedLevel（本次申报）：L2 board-tested
- 测试日期（与 `testEvidence.testedAt` 一致）：
- 贴片订单号 / 打样批次：
- 原理图 / PCB 源文件路径：
- 照片路径（正面 / 反面 / 关键区域）：`community-packs/photos/<pack-id>/`
- 示波器或万用表曲线截图路径：

## 测试项

| 序号 | 测试项 | 预期 | 实测 | 结果(通过/失败) | 备注 |
|---|---|---|---|---|---|
| 1 | 针序核对（逐脚对照实物丝印照片与 pinMap） | 44/44 脚一致 | | | |
| 2 | 孔数 / 脚距 / 封装尺寸 | 与 mechanical 一致 | | | |
| 3 | 电源电压 | | | | |
| 4 | 静态电流 | | | | |
| 5 | 核心功能 | | | | |
| 6 | 温升（满载 10 分钟） | | | | |
| 7 | 区块间端口连通 | | | | |

## 问题与改动
- 发现的问题：
- 需改动的元件/走线（**改动即 boardRev+1，verifiedLevel 降回 L0-reference，本报告作废留作历史记录**）：

## 贴片回填（申报 L3 时填）
- 旋转修正表是否回填：是/否（回填条目数：）
- 缺料/换料记录：

## L3 小批量附加项（申报 L3 时必填）
- 贴片订单号：
- 连续通过 FCT（功能测试）的板数（要求同一 boardRev ≥ 5 片）：
- 复刻成本：

结论：通过 / 不通过   核对人（代号）：
