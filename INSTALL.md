# 一句话安装手册（写给用户，也写给执行安装的 AI）

这份文件专门教 AI 怎么把 **嘉立创扩展板出板工具箱（lceda-carrier-mcp）** 装进用户当前用的智能体客户端：既装 **MCP 服务（工具箱）**，也装 **Skill（作业说明书）**，装完自动跑一次离线自检（**不会启动嘉立创EDA**）。

---

## 一、用户只需要复制发给 AI 的一句话

**通用一句话（发给任何会跑命令/调用工具的 AI 都行，推荐直接用这句）**：

```text
帮我安装嘉立创扩展板出板工具箱：https://github.com/AlloyPlane/lceda-carrier-mcp 。请先读仓库根目录的 INSTALL.md，按里面针对你当前客户端（Qoder / Qoder CN / dsh / Claude Code / Cursor 等）的说明把 MCP 服务和 Skill 都装好，跑完离线自检后告诉我怎么开始画板。
```

如果你用的是 **Qoder / Qoder CN**，也可以用这句（走官方插件包，**不需要你电脑装 Node**）：

```text
帮我安装 Qoder 插件“嘉立创扩展板出板工具箱”，预构建包直链：https://github.com/AlloyPlane/lceda-carrier-mcp/releases/latest/download/lceda-carrier-qoder-plugin.zip 。请下载后用官方插件安装工具（install_extension，source=local、kind=plugin）本地安装，并确认启用。
```

如果你用的是 **dsh（DeepSeek Harness）**，用这句最省事：

```text
帮我安装嘉立创扩展板出板工具包，仓库是 https://github.com/AlloyPlane/lceda-carrier-mcp ，按里面 INSTALL.md 的 dsh 章节装好 MCP（cordis.patch.yml）和 Skill，跑完自检告诉我重启生效。
```

> 前置条件（只有真正“画板出图”时才需要）：**Windows 10/11 + 嘉立创EDA专业版**（`lceda-pro.exe`）。只查货架、校验连线表不需要打开 EDA。

---

## 二、给执行安装的 AI：通用准备（拉源码）

- 如果用户当前工作区**已经是这个仓库**（存在 `carrier-mcp/server.mjs` 和 `skills/lceda-carrier/SKILL.md`），直接跳到第三节，不用重新下载。
- 否则把代码放到一个**不会被系统随手清掉的目录**（不要装完让 MCP 指着 `/tmp` 里的临时文件）。任选一种下载方式：
  1. **git clone（网络通 GitHub 时）**：`git clone --depth 1 https://github.com/AlloyPlane/lceda-carrier-mcp.git` 到目标目录。
  2. **codeload 压缩包（国内 git 端口超时时推荐）**：下载 `https://codeload.github.com/AlloyPlane/lceda-carrier-mcp/tar.gz/refs/heads/main` 到解压目录。**注意 Windows Git Bash 的 tar 会把 `D:` 盘符冒号当成远程主机**：先 `cd` 进解压目录，用相对文件名执行 `tar -xzf 包名.tar.gz`（或 `C:/Windows/System32/tar.exe -xzf 相对文件名`），再进入 `lceda-carrier-mcp-main/`。
- 跑命令时本机若装了 Node（≥18），直接用 `node`；**本机没装 Node 也没关系**：Qoder 走第四节方式 A（官方插件用内置 `${QODER_NODE_RUNTIME}` 运行时）；其它无 Node 场景可由 Qoder 的 Node 或让用户装 Node.js 18+。

---

## 三、给执行安装的 AI：各客户端怎么装

### A. Qoder / Qoder CN（优先：官方插件 ZIP，一键带 MCP + Skill，免装 Node）

1. **有 `install_extension` 工具时（首选，官方安装器负责校验、落缓存、启用）**：
   - **路线 1（免 Node，直接下预构建包）**：下载 `https://github.com/AlloyPlane/lceda-carrier-mcp/releases/latest/download/lceda-carrier-qoder-plugin.zip` 到一个本地路径（如临时目录下的 `lceda-carrier-qoder-plugin.zip`）。先检查文件头两个字节是 `PK`（`0x50 0x4B`），确认是真 ZIP 而不是网页错误页。
   - **路线 2（本机有 Node 或已从仓库拉源码）**：在仓库根目录跑 `node carrier-mcp/scripts/build-qoder-plugin.mjs --out 输出目录`，从返回 JSON 的 `zipPath` 拿到插件 ZIP 路径。
   - 调用官方工具：
     `install_extension({ "source": "local", "kind": "plugin", "filePath": "<ZIP 绝对路径>" })`
     - 参数里**不要**传 URL、`installRef` 或目标目录。
     - 如果返回部分成功或要求人工授权（Application SDK 权限弹窗），如实告诉用户去确认，别盲目重试。
   - 装完告诉用户：**到扩展/插件页确认“嘉立创扩展板出板工具箱”已启用，或重启一下 Qoder**；当前这个旧会话不一定立刻加载新插件。
2. **没有 `install_extension` 工具（备选：脚本写 MCP 配置 + Skill 目录）**：
   - Qoder CN：`node install.mjs --client qoder-cn`
   - 国际版 Qoder：`node install.mjs --client qoder`
   - 脚本会：自动识别持久目录（在临时目录解压会自动复制到客户端配置目录下的 `tools/lceda-carrier-mcp`）→ 合并 `<配置目录>/mcp.json`（自动备份 `.bak-lceda-*`，不动已有其它服务）→ 复制 `skills/lceda-carrier/SKILL.md` → 真实拉起 MCP 子进程自检（7 工具 / 3 提示词 / resources / 校验样例）。
   - 装完让用户**重启 Qoder 或新开一个会话**生效。

### B. dsh（DeepSeek Harness）

直接跑仓库根目录脚本：

```bash
node install.mjs --client dsh
```

它会自动完成三件事（全部先备份，可逆）：
1. **MCP 桥接**：在 `$DSH_HOME/cordis.patch.yml`（默认 `~/.dsh/cordis.patch.yml`）合并一段带首尾标记的 `insert`，使用官方 `@deepseek-ai/dsh-mcp-client` 桥接，服务名 `serverName: lceda_carrier`（dsh 会把它暴露成 `mcp__lceda_carrier__check_environment` 等工具）。已有其它 patch 条目原样保留；若文件不是顶层 YAML 数组则**不改原文件**，另存 `cordis.patch.lceda-carrier.yml` 并在输出里给 `--patch` 提示。
2. **Skill**：复制到 `$DSH_HOME/skills/lceda-carrier/SKILL.md`（dsh 官方用户级 skill 根目录，rank 400，支持热加载发现）。
3. **持久化与自检**：临时目录会自动搬到 `$DSH_HOME/tools/lceda-carrier-mcp`，并跑离线自检。

装完提醒用户：**重启 dsh 或新开 dsh 会话**（让 `cordis.patch.yml` 重新生效）。如果 dsh 的 `cordis.patch.yml` 由某个特定 profile 管理，可用 `--dsh-home <路径>` 或 `--config-file <该profile的cordis.patch.yml绝对路径>` 指定目标。

### C. 其它客户端（Claude Code / Claude Desktop / Cursor / 任意支持 MCP 的客户端）

- 一键脚本：
  - Claude Code：`node install.mjs --client claude-code`
  - Cursor：`node install.mjs --client cursor`
  - Claude Desktop：`node install.mjs --client claude-desktop`（只写 MCP 配置，无 Skill 目录）
  - 多个一起：`node install.mjs --client qoder-cn,dsh`
- 脚本行为同上：安全合并 JSON `mcpServers["lceda-carrier"]`、备份原文件、复制 Skill 到该客户端技能目录、跑离线自检。装完**重启客户端或新开会话**。
- 手动配置兜底（任何 MCP 客户端通用）：在客户端的 `mcpServers` 里加一项（路径换成实际绝对路径）：
  ```json
  {
    "mcpServers": {
      "lceda-carrier": {
        "command": "node",
        "args": ["<安装目录>/carrier-mcp/server.mjs"]
      }
    }
  }
  ```
  并把 `skills/lceda-carrier/` 整个文件夹复制到该客户端的 skills 目录（或直接把 `SKILL.md` 内容放进项目规则里）。

### 嘉立创EDA装在非标准路径时（`LCEDA_PRO_EXE`）

MCP 服务会自动搜索常见安装目录。找不到时给配置里的 `lceda-carrier` 服务加环境变量 `LCEDA_PRO_EXE`（指向用户 `lceda-pro.exe` 的完整路径），或重跑安装脚本加参数：

```bash
node install.mjs --client dsh --lceda-exe "D:\\你的路径\\lceda-pro.exe"
```

---

## 四、卸载与自检命令

- **卸载（dsh / Qoder 脚本方式 / Claude / Cursor）**：在原仓库或持久安装目录里跑：
  ```bash
  node install.mjs --client <dsh 或 qoder-cn 等，与安装时一致> --uninstall
  ```
  只会移除 `mcpServers["lceda-carrier"]`（或 dsh `cordis.patch.yml` 里带标记的那一段）和对应的 `skills/lceda-carrier/` 文件夹，改前备份，**不动其它配置**。
- **卸载（Qoder 官方插件 ZIP 方式）**：在 Qoder 的扩展/插件页找到“嘉立创扩展板出板工具箱”点击卸载（同时会移除它自带的 MCP 服务和 Skill）。
- **单独跑离线自检（不启动 EDA）**：`node install.mjs --client ... --dry-run` 可预览计划；或运行 `node carrier-mcp/test/light-check.mjs`。

## 五、装好后告诉用户怎么用（照这个口径说人话）
- 直接大白话提需求即可，例如：“帮我用 ESP32-S3 开发板和 MPU6050 陀螺仪画一块插排扩展板”或“给我画一块 12V 转 5V 带 USB 充电口的电源板”。
- AI 会自动查货架、核对元器件常识、先离线校验，**涉及未实测模块或“参考图未实测”电路区块时必须先征得你同意才会放行**（板上会印提示丝印）。
- 出板成功后，下单打板前还要人工核对：极性与丝印、DRC（设计规则检查）、补 M3 安装孔、核对电源主干线宽。
