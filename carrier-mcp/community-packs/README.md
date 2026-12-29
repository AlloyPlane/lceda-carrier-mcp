# community-packs/ 社区模块包目录

这是**给社区贡献模块包用的目录**。目前目录里只有说明、模板和测试报告模板，**没有任何真实模块包 JSON**——这是故意的：放进来就会被工具当成"已核实模块"加载，所以真实模块包必须走 `CONTRIBUTING.md` 的流程、带齐证据后再加。

## 这是什么

- `README.md`：本文件，讲目录怎么被加载、状态与等级怎么标。
- `CONTRIBUTING.md`：贡献一个模块包的七步流程 + 提交物清单。
- `pack-template.json.txt`：可复制的最小模板（含 `_comment` 注释字段，提交前删掉）。后缀故意用 `.json.txt`，**不是** `.json`——否则它会被工具当成一个真实模块包加载。复制后改名为 `<pack-id>.json`。
- `test-report-template.md`：打板实测报告模板，申报 `verifiedLevel` ≥ L2 时必须附上。
- `photos/<pack-id>/`：实物丝印照片放这里（提交时新建）。
- `<pack-id>.json`：通过审核的模块包，一个文件一个包（目前为空）。

字段含义见 [`../packs/SCHEMA.md`](../packs/SCHEMA.md)。

## 工具怎么加载这个目录

工具本身**不会自动扫描** `community-packs/`。加载模块包的顺序（后加载的同名 `id` 覆盖先加载的）：

1. 内置 `packs/` 目录（跟着安装包走，不要直接改）。
2. 环境变量 `LCEDA_PACKS_DIR` 指向的目录（多个用分号 `;` 分隔）。
3. 调用工具时传参数 `packsDirs: ["D:\\扩展板\\carrier-mcp\\community-packs"]`。

想试用社区目录里的包，任选一种：

```json
// mcpServers 配置里加环境变量
"env": { "LCEDA_PACKS_DIR": "D:/扩展板/carrier-mcp/community-packs" }
```

```
// 或调用时临时指定
list_slot_packs({ "packsDirs": ["D:/扩展板/carrier-mcp/community-packs"] })
```

**同名覆盖**：如果 `community-packs/xxx.json` 的 `id` 与内置包相同，加载后会**覆盖内置包**（因为后加载优先）。这是给"修正内置包针序"设计的；但覆盖一个内置包是高影响改动，审核会更严。

## 状态与验证等级是两回事，分开标

| 概念 | 字段 | 含义 |
|---|---|---|
| 审核状态 | `status`（第一版仅文档约定：`draft → reviewed → verified`） | **人**有没有审过。第一版工具不校验此字段。 |
| 验证深度 | `verifiedLevel`（`L0-reference` / `L1-simulated` / `L2-board-tested` / `L3-pilot-batch`） | **证据**到哪一级。工具校验枚举；≥ L2 必须有 `testEvidence`。 |

一个包可以"审核通过但只有 L0"（审核员核过引脚表与数据手册一致，但没打板）。不要把两者混成一个字段。

## 改版自动降回 L0

规则层约定：**改了线路/引脚/封装（`boardRev` 变化）→ 等级自动降回 L0，旧证据保留为历史记录，不可沿用。**

第一版工具不自动比较 `boardRev`，靠贡献者自觉：改了 `pinMap` / `sizeMm` / `relCenterMm` / 封装等任何影响实物的字段，就要 (a) 升 `packVersion`，(b) 把 `verifiedLevel` 改回 `L0-reference` 或删掉（让它走推导），(c) 把旧 `testEvidence` 移到报告里当历史记录。审核员会核这一点。

## 不许写个人信息

模块包、报告、照片里**不要出现真实姓名、微信号、学校名**。核对人用代号。
