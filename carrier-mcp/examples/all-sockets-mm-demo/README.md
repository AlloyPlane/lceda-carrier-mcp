# 示例：10 个卡槽模块同板展示（双框 + mm 尺寸标注）

这是一个**不连线、只看插座布局与模块占地**的演示工程：把 10 个常用模块卡槽摆在同一块板子上，每个模块画两道框并标上毫米尺寸。

- **细框 = 外形线**：画模块本体的真实外轮廓（线宽 6 mil；mil 是千分之一英寸的长度单位，1mm≈39.37mil）。
- **粗框 = 警戒线（领域范围）**：在细框四周各向外扩 1.5mm（线宽 12 mil），粗框围住的范围就是这个模块独占的地盘，插模块或摆相邻模块时互不越界。
- **脚位小字**：标在排母焊盘旁；标了 `针序待核` 的包代表针序还没对着实物丝印逐脚确认，不能照抄去接线。

## 效果图（嘉立创 EDA 专业版 4.1.148 实出）

- 全板双框布局：`screenshots/all-sockets-mm-v4.png`
- 二合一模块（ICS43434+MAX98357，8P 排母，SD 在最左）特写：`screenshots/ics43434-8p-v4.png`

## 目录里有什么

| 文件/目录 | 作用 |
|---|---|
| `plan.json` | 连线表：10 个槽位的摆法（`originMm` 位置坐标）与生成开关（如 `guardMarginMm: 1.5`、`autoRoute: false`）。 |
| `packs/*.json` | **演示覆盖包**：复制自内置模块包，额外加了 `extraSilkTexts`（外形/领域/脚距 mm 文字）和个别间距微调。因为 `packs` 目录加载顺序在内置 `packs/` 之后，同名 `id` 会覆盖内置包，**不会污染仓库内置模块包**。 |

## 怎么在嘉立创 EDA 里生成出来

前提：Windows + 已安装嘉立创 EDA 专业版 + Node.js ≥ 18（命令行 `node -v` 能出版本号）。

### 方式一：命令行（适合不用 AI 助手的人）

在本仓库根目录下执行（路径按你实际解压位置改）：

```bash
node carrier-mcp/cli.mjs build \
  --plan carrier-mcp/examples/all-sockets-mm-demo/plan.json \
  --packs-dir carrier-mcp/examples/all-sockets-mm-demo/packs \
  --out my-all-sockets-demo.png \
  --no-route
```

参数白话解释：
- `--plan`：连线表文件（决定摆哪 10 个模块、摆在哪个位置）。
- `--packs-dir`：额外加载模块包的目录（本例指向演示覆盖包目录；也可以指向你自己的模块包目录）。
- `--out`：生成完成后保存全板截图 PNG 的路径。
- `--no-route`：不自动布线（演示方案 `nets` 为空，只摆插座看占地）。
- 命令行默认以 `isolatedSession` 新开一个独立的嘉立创 EDA 会话跑，跑完默认关闭；想留着窗口看就加 `--keep-session`。

### 方式二：MCP 工具调用（适合让 AI 助手跑）

让 AI 调 `build_carrier_pcb` 工具，传三个参数：

```json
{
  "planPath": "你的绝对路径/carrier-mcp/examples/all-sockets-mm-demo/plan.json",
  "packsDirs": ["你的绝对路径/carrier-mcp/examples/all-sockets-mm-demo/packs"],
  "autoRoute": false,
  "screenshotPath": "你的绝对路径/all-sockets-mm-demo.png"
}
```

## 只想离线检查包有没有写错（不打开 EDA）

```bash
node carrier-mcp/cli.mjs validate \
  --plan carrier-mcp/examples/all-sockets-mm-demo/plan.json \
  --packs-dir carrier-mcp/examples/all-sockets-mm-demo/packs
```

看输出 JSON 里的 `ok: true` 就说明模块包和连线表格式、引脚引用都没问题。
