# dsh-lceda-carrier（DeepSeek Harness 原生插件）

专为 DeepSeek Harness（dsh）插件体系做的原生 Cordis bundle 插件，不再只是往 `cordis.patch.yml` 里塞一个通用 `@deepseek-ai/dsh-mcp-client` 条目。它直接复用本仓库 `carrier-mcp/lib/tools.mjs` 的纯 handler 与 `carrier-mcp/lib/prompts.mjs` 的提示词/流程模板（单一事实源，不 import 有 stdio 副作用的 `server.mjs`）。

## 相比通用 MCP 桥多带来什么

| 维度 | dsh 自带 `dsh-mcp-client` 通用桥 | 本原生插件 |
| --- | --- | --- |
| 工具通道 | 子进程 stdio 桥，工具名带 `mcp__lceda_carrier__` 前缀 | `ctx.tools.register` 原生工具 `carrier_*`（7 个），无子进程驻留 |
| 建板超时 | 默认 `toolCallTimeoutMs: 60000`，建板必被 60s 掐断 | 工具省略 `timeoutMs`（不受超时墙限制），`carrier_build_pcb` 内部超时按真实建板时长走 |
| 返回截断 | MCP 客户端常把 >10KB 文本截断，而卡槽货架全量 JSON 约 16.6KB | 原生 `output.render` 默认上限 48000 字符（可用 `config.maxRenderChars` 调），货架引脚表一次给全 |
| 安全红线 | `initialize.instructions` 在部分插件路径只保留前 1000B，容易丢红线 | `systemPrompt.section` 注入精简版红线+流程+工具映射（`interpolate:false`），红线置顶且不被截断 |
| 参数 schema | 客户端侧无 `type` 的属性可能被清成 `{}` | 自动把 `anyOf` 等转成 dsh 支持的 schema 子集（`oneOf`、布尔 `additionalProperties` 等），单测含严格白名单校验 |
| 并发与资源 | 外部客户端可能并发开多个重任务 | 建板/布线/`run_eda_js` 默认走插件内串行队列（`serializeEdaTools`），离线校验/货架查询保持并行只读 |
| Skill 与流程 | 只桥工具，不带 MCP prompts/resources | `skills.registerProvider` 提供 4 个可模型调用、可用户斜杠调用的原生 Skill：`/lceda-carrier`（实时读仓库 `SKILL.md` 并自动失效刷新）、`/carrier-board-workflow`、`/block-board-workflow`、`/repair-wiring-errors` |
| 人在回路 UI | 无专属面板 | 侧边栏「载板工坊」整页 + 插件详情配置卡（货架检索、连线表纯离线校验、电气/布局/净空提醒可视化、手动环境体检按钮） |

## 目录结构

- `package.json`：声明 `dsh.bundle.patch` 与 `dsh.client`（`platform: "web"`, `immediately: true`），`exports["./client"]` 指向 `client.js`。
- `cordis.patch.yml`：`- insert: - id: lceda-carrier` / `name: 'dsh-lceda-carrier'`（三处包名一致：`package.json.name`、`cordis.patch.yml.name`、`client.js` 的 `ModuleLoader` id 与 slot key）。
- `index.mjs`：宿主半（工具注册、系统提示、Skill provider、只读/离线 HTTP 路由、串行队列与清理钩子）。
- `client.js`：浏览器半（React + 宿主 `--dsw-alias-*` 主题变量，零外部依赖）。
- `test/unit.mjs`：mock `ctx` 离线单测（不启动嘉立创 EDA、不碰真实 `~/.dsh`）。

## 安装与卸载

在本仓库根目录执行（纯 Node 内置模块，不需要在 profile 里跑 `pnpm install`）：

```bash
# 安装到默认桌面 profile（~/.dsh/profiles/desktop）
node install.mjs --client dsh-native --dsh-profile desktop

# 卸载（只移除本插件的 dependencies/bundles 项与指向本目录的 junction，其余插件不动）
node install.mjs --client dsh-native --dsh-profile desktop --uninstall
```

安装器会：
1. 备份 `profiles/<profile>/package.json` 为 `package.json.bak-lceda-<时间戳>`；
2. 幂等写入 `"dsh-lceda-carrier": "link:<仓库>/dsh-plugin"` 到 `dependencies`、把 `"dsh-lceda-carrier"` 追加到 `dsh.profile.bundles`；
3. 在 `profiles/<profile>/node_modules/` 下创建指向本目录的 junction（Windows 无需管理员权限）；
4. **不**替你关闭正在运行的 `DeepSeek Harness.exe`——装完后需手动重启 dsh 桌面端（或在 dsh 插件页重载该 bundle）。

## 可配置项（`cordis.patch.yml` 里本插件的 `config`）

- `repoRoot`：仓库根目录（默认取插件目录的上一级；也可用环境变量 `LCEDA_CARRIER_REPO`）。
- `skillDir`：`SKILL.md` 所在目录（默认 `<repoRoot>/skills/lceda-carrier`）。
- `maxRenderChars`：单条工具文本结果最大字符数（默认 `48000`，最小 `4000`）。
- `serializeEdaTools`：是否把建板/布线/执行 JS 串行排队（默认 `true`）。

## 离线单测

```bash
node dsh-plugin/test/unit.mjs
```
