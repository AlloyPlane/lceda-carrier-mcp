# carrier-mcp/docs 文档地图与分层说明（先看这里）

本质判断：本目录只保留**现行有效的技术契约与官方接口审计**；历史研究原稿已全部无损移入 `archive/`，原位只留 1KB 左右的精炼卡。**不要让智能体在整库范围内对宽泛词做全文 Grep 或整篇 Read 长文档**，先走本地检索再按行区间精读。

## 一、怎么查文档最省上下文（数字速查）

在本仓库根目录执行（stdout 为单个紧凑 JSON）：

```bash
# 只搜现行有效文档：默认最多 4 条片段，返回 JSON 总量硬顶 6000 字节（约 2~4KB）
node carrier-mcp/cli.mjs search-docs "查询关键词 或 一句问题" --limit 3

# 需要查历史调研/已归档草案原稿时，显式加 --all
node carrier-mcp/cli.mjs search-docs "tscircuit 上拉" --all --limit 3

# 修改了大量文档后强制重建索引缓存（平时按文件 mtime/size 自动失效重建，无需手动）
node carrier-mcp/cli.mjs index-docs --rebuild
```

- 返回每条含 `file`、`lines`（起止行号）、`heading`（标题面包屑）、`score`、`snippet`（命中点附近片段）。
- 确认相关后用 `Read` 的 `offset`/`limit` 只读对应行区间，不要直接整篇 Read。
- MCP 资料通道（`resources/read`）整本手册约 **36KB / 50KB**：优先读分章 URI 或用 `search-docs` 检索片段，避免一次整本读入。

## 二、现行有效层（`current`，默认被检索）

| 文件 | 作用 | 权威级别 |
| --- | --- | --- |
| `../../扩展板整体设计指南与战略.md`（仓库根） | 总纲：战略方向、12 条规矩、路线图框架 | 最高契约 |
| `../../电路板演进与工具链优化路线图.md`（仓库根） | 总纲路线图的执行定稿、草案冲突裁决、A/B/C/D 阶段与实机清单 | 执行定稿 |
| `../../实现清单.md`（仓库根） | 实测进度记录 | 进度台账 |
| `lceda-official-capabilities-audit.md` | 本机嘉立创 4.1.148 官方 CLI 与 `api-types.d.ts` 逐项审计（签名/行号/导出编码铁证） | 接口铁证 |
| `IR-SPEC.md` | 施工 IR 规范说明（与 `lib/ir.mjs` 配套） | 现行规范 |
| `../../carrier-mcp/README.md` | 安装、7 工具与参数、连线表格式、CLI、踩坑说明 | 使用手册 |
| `../../carrier-mcp/DESIGN-RULES.md` / `COMPONENT-GUIDE.md` / `ROUTING-GUIDE.md` | 布局制造规则 / 元器件常识手册 / 布线与四重核对手册（同时挂载为 MCP 分章资源） | 现行手册 |

## 三、归档层（`archive`，默认检索不搜，`--all` 可查）

- `archive/*.md`：5 份 2026-12-31 研究原稿全文（Codex 工具机制拆解、开源 PCB 自动化源码精读、通用板路线草案、外部智能体协同草案、Circuit IR 草案）。原文一字未删，开头加了归档指针。
- 同级目录下与这 5 份同名的文件：**精炼卡**（各 <1.1KB 字符），只保留裁决差异、独有硬数字与原文链接，避免旧草案里的过时建议误导智能体。
- 根目录 `调研/`：早期 01–06 专题调研与总结 A/B/C、同行源码精读长文（合计约 350KB），均属历史研究背景，现行结论以战略总纲与正式路线图为准。
