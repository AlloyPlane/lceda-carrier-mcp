# 贡献一个模块包：七步流程与提交物清单

一个模块包 = 一个 JSON 文件（+ 证据）。全程不改核心代码。

## 七步流程

### 第 1 步：一个包一个改动

一次只贡献一个模块包，不夹带无关改动。文件名用 `<pack-id>.json`，`id` 用小写字母、数字、连字符。

### 第 2 步：机器校验（不过不进人工审核）

把 JSON 放进一个目录，调用 `list_slot_packs` 并传 `packsDirs` 指过去，看返回的 `invalidPackFiles` 是否为空。工具会自动检查：

- [ ] `id` 是字符串且唯一（不与已有包重名，除非你有意覆盖）
- [ ] `instances[]` 非空，每个有 `subKey`、`lcsc` 或 `deviceUuid`、`pinMap`
- [ ] `pinCount` = `pinMap` 键数
- [ ] `verifiedLevel` 在枚举内；≥ `L2-board-tested` 时必须有 `testEvidence`
- [ ] `ports[]`（如填）端口名不重复；`type: "power"` 的端口有 `voltage` 和 `maxCurrentA`
- [ ] 新字段类型正确（`license` 是对象、`datasheetUrl` 是 http(s) 链接等）

另外两条**工具第一版没自动检查、提交前请自己核对**：

- [ ] `datasheetUrl` 存在且可公开访问
- [ ] `applicableModule` 写清适用哪个实物模块的哪个版本

### 第 3 步：提交物清单（缺一不可）

| # | 提交物 | 放哪 |
|---|---|---|
| ① | 模块包 JSON | `community-packs/<pack-id>.json` |
| ② | 实物丝印照片（正面、引脚区域特写，能看清脚号与丝印） | `community-packs/photos/<pack-id>/` |
| ③ | 测试报告（申报 ≥ L2 时必填；用 `test-report-template.md`） | `community-packs/<pack-id>-test-report.md`，并在 `testEvidence.reportPath` 指向它 |
| ④ | 数据手册 / 规格书链接（必须公开可获取、可共享） | JSON 的 `datasheetUrl` 字段 |
| ⑤ | 许可证声明 | JSON 的 `license` 字段（硬件推荐 `CERN-OHL-W`，文档推荐 `CC BY-SA`；**禁 NC / ND**） |

### 第 4 步：人工审核

审核员至少 1 人。审核员要做的事：

- 逐脚对照数据手册核 `pinMap`
- 申报 ≥ L2 的必须看测试报告与照片
- 可以要求返工

### 第 5 步：状态与等级分开打标

- `status`（审核状态）：`draft` → `reviewed` → `verified`。第一版仅约定，工具不校验。
- `verifiedLevel`（验证深度）：`L0-reference` / `L1-simulated` / `L2-board-tested` / `L3-pilot-batch`。工具校验。

新贡献**一律从 `draft` 起步**；等级按证据填，没打板就是 L0 或 L1，不要凭感觉填 L2。

### 第 6 步：改版降级 + 版本绑定快照

- 改了引脚、封装、机械尺寸 → `packVersion` 升一位，`verifiedLevel` **降回 `L0-reference`**（或删掉让它走推导），旧 `testEvidence` 作废、移到报告里当历史记录。
- 审核通过的版本视为**只读快照**：证据（照片、报告）与这个 `packVersion` 绑定，不删旧版报告。

### 第 7 步：许可证成对声明

```json
"license": { "hardware": "CERN-OHL-W", "docs": "CC BY-SA" }
```

硬件 `CERN-OHL-W`（弱互惠：改了这个器件要公开，整板可闭源），文档 `CC BY-SA`。**不接受 NC（禁商用）和 ND（禁改）**。

## 提交前自检

- [ ] JSON 能被 `list_slot_packs` 加载，`invalidPackFiles` 为空
- [ ] `_comment` 等下划线开头的注释字段已删除（模板文件 `pack-template.json.txt` 复制后改名为 `<pack-id>.json`）
- [ ] `packVersion`、`applicableModule`、`datasheetUrl`、`license` 都填了
- [ ] `verifiedLevel` 与 `testEvidence` 一致（≥ L2 必有证据；没证据就不要填 ≥ L2）
- [ ] 照片、报告里没有真实姓名、微信号、学校名
- [ ] 用一个最小连线表跑过 `validate_wiring_table`，引用每个信号名都不报错
