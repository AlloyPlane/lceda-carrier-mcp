# lceda-carrier-mcp — 嘉立创EDA 插排扩展板 / 电路区块集成板自动生成工具

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](./LICENSE)

让 AI（Qoder、Claude、Cursor、DeepSeek Harness 等支持 MCP 的客户端）像**搭积木**一样在嘉立创EDA专业版里自动出电路板：从两个货架挑现成的包——

1. **插排卡槽包（`slots`）**：板上焊排母、排针、接线端子等“插座”，现成的模块（ESP32-S3 主控板、MPU6050 陀螺仪、PCA9685 舵机驱动、BTS7960 电机驱动等）插上去用。
2. **电路区块包（`blocks`）**：把成熟小电路（如 5V 转 3.3V 稳压、12V 转 5V 降压充电电源）连同芯片、电容、电感、二极管等内部接线一起嵌进主板，你只管连它的对外端口。

AI 只需要写一份 **连线表 JSON**（写清楚用哪些模块/区块、哪些引脚或端口连到一起），本工具就会自动在嘉立创EDA专业版里：**建工程 → 放器件画原理图连线 → 转 PCB 摆位 → 画板框和中文丝印 → 自动布线 → 逐焊盘核对网络 → 返回工程路径与截图**。

> 本工具基于 **MCP（Model Context Protocol，模型上下文协议）**——一套让 AI 调用外部工具的通用标准；运行方式走 **stdio（标准输入输出管道）**，不占用网络端口。

---

## 1. 运行前提

- **Windows 10 / 11**
- **嘉立创EDA专业版**（实测版本 `4.1.148`，需带 `lceda-pro` 命令行能力，主程序如 `D:\LCEDA-Pro-4.1.148\lceda-pro.exe`）
- **Node.js ≥ 18**（纯 Node 内置模块实现，**零第三方依赖，不需要 `npm install`**）

---

## 2. 一分钟快速开始

### 方式 A：一行命令直接跑（免 clone，走 GitHub）

查内置模块包货架（第一次运行 `npx` 会自动从 GitHub 拉取缓存）：

```bash
npx --yes --package=github:AlloyPlane/lceda-carrier-mcp lceda-carrier-cli packs
```

如果当前网络连 GitHub 的 git 端口（github.com:443）超时（国内偶发，典型表现是 `git clone` 卡死），可用 GitHub 压缩包下载域名的直连写法（不经过 git，走 codeload.github.com）：

```bash
npx --yes --package=https://codeload.github.com/AlloyPlane/lceda-carrier-mcp/tar.gz/refs/heads/main lceda-carrier-cli packs
```

离线校验一份连线表（在仓库目录下，或把 `--plan` 换成你自己的 JSON 路径）：

```bash
npx --yes --package=github:AlloyPlane/lceda-carrier-mcp lceda-carrier-cli validate --plan carrier-mcp/examples/wiring-verified-esp32-only.json
```

> `npx` 后固定写 `--yes --package=github:AlloyPlane/lceda-carrier-mcp lceda-carrier-cli` 是为了准确指定运行 `lceda-carrier-cli` 这个命令（包内同时提供 `lceda-carrier-mcp` MCP 服务入口和 `lceda-carrier-cli` 命令行入口两个程序）。

### 方式 B：接入 AI 客户端（MCP 配置）

**免 clone（`npx` 直接启动）**，在 MCP 客户端配置中加入：

```json
{
  "mcpServers": {
    "lceda-carrier": {
      "command": "npx",
      "args": ["-y", "github:AlloyPlane/lceda-carrier-mcp"],
      "env": {
        "LCEDA_PRO_EXE": "D:\\LCEDA-Pro-4.1.148\\lceda-pro.exe"
      }
    }
  }
}
```

- 如果你的网络连不上 GitHub git 端口导致上面的 `github:` 参数拉取超时，可把 `args` 换成压缩包直连写法：`["-y", "--package=https://codeload.github.com/AlloyPlane/lceda-carrier-mcp/tar.gz/refs/heads/main", "lceda-carrier-mcp"]`。
- Windows 上如果客户端报“找不到 npx”，改用：`"command": "cmd"`，`"args": ["/c", "npx", "-y", "github:AlloyPlane/lceda-carrier-mcp"]`。
- `LCEDA_PRO_EXE` 改成你自己电脑上嘉立创EDA专业版主程序 `lceda-pro.exe` 的真实路径；默认也会自动搜索常见安装目录。

**本地 clone 后运行**（便于改代码、加自己的模块包）：

```bash
git clone https://github.com/AlloyPlane/lceda-carrier-mcp.git
```

```json
{
  "mcpServers": {
    "lceda-carrier": {
      "command": "node",
      "args": ["D:\\你的路径\\lceda-carrier-mcp\\carrier-mcp\\server.mjs"],
      "env": {
        "LCEDA_PRO_EXE": "D:\\LCEDA-Pro-4.1.148\\lceda-pro.exe"
      }
    }
  }
}
```

接入后 AI 会获得 7 个工具（列货架、查环境、校验连线表、生成 PCB 等）和 3 个预置工作流程提示词，开箱即用。

---

## 3. 例子：外部直流 12V 转 5V 电源充电模块

内置正式电路区块 `lm2596-5v-buck-charger` 基于 LM2596S-5.0 固定 5V 降压方案：螺丝端子输入（建议直流 8~16V）、螺丝端子 5V 输出 + USB-A 母座（D+/D- 短接做 DCP 充电识别）+ 红色电源指示灯。单独出一块电源板只需：

```json
{
  "projectName": "电源充电模块_LM2596",
  "slots": [],
  "blocks": [{ "id": "电源块", "pack": "lm2596-5v-buck-charger" }],
  "nets": {
    "DC_IN": ["电源块.DC_IN"],
    "5V_OUT": ["电源块.5V_OUT"],
    "GND": ["电源块.GND"]
  },
  "options": {
    "allowUnverifiedPinout": true,
    "pinLabels": false,
    "boardMarginMm": 12
  }
}
```

在本地仓库根目录执行（会真实启动嘉立创EDA建工程，请确保当前没有其它脚本在占用 EDA 会话）：

```bash
node carrier-mcp/cli.mjs build --plan 你的plan文件.json --allow-unverified --out work/psu.png
```

命令行子命令一览见 `node carrier-mcp/cli.mjs help`（支持 `help` / `packs` / `validate` / `ir` / `build`）。

---

## 4. 内置货架与目录结构

| 路径 | 内容 |
| --- | --- |
| `carrier-mcp/` | MCP 服务（`server.mjs`）、命令行（`cli.mjs`）与核心引擎（`lib/`） |
| `carrier-mcp/packs/` | 7 个插排卡槽模块包（ESP32-S3 44 脚开发板、MPU6050、PCA9685、BTS7960、音频 Codec/功放等） |
| `carrier-mcp/block-packs/` | 电路区块包：`ams1117-5v-to-3v3-ind`（5V 转 3.3V）、`lm2596-5v-buck-charger`（12V 转 5V/2.5A 带 USB 口），附完整格式规范 `SCHEMA.md` |
| `carrier-mcp/community-packs/` | 社区模块包提交规范、模板与贡献指南 |
| `carrier-mcp/examples/` | 可直接参考或改用的连线表示例与 MCP 配置示例 |
| `lceda-extension/` | 嘉立创专业版 `.eext` 图形界面扩展插件（在 EDA 里填表选模块直接生成） |
| `调研/`、`扩展板整体设计指南与战略.md` | 模块化接口生态、开源许可、同行项目源码精读等调研与设计文档 |

---

## 5. 安全铁律与验证等级（重要，打板前必读）

- **针序未核默认拦截**：模块或区块未通过实测等级认证时，工具默认报错拦截（`PINOUT_UNVERIFIED`），只有明确传 `allowUnverifiedPinout: true` 才放行，并在板上丝印提醒字。
- **验证等级白话说明**：
  - `L0-reference`（**参考图未实测**）：按官方参考电路和器件库画好、在电脑里核对过网络连接，但**还没打 PCB 板通电验证**。目前内置的两个电路区块都属于这一级，板上会印“参考图未实测”。
  - `L1` 引脚/接线核对级、`L2` 打板实测级、`L3` 小批量验证级：分别代表针序经过实物核对、打板通电测过、小批量使用验证过（详见 `carrier-mcp/README.md` 与社区包规范）。
- **自动布线 ≠ 可以直接下单**：工具会核对“焊盘网络名”是否一致，但大电流走线宽度、电容正负极、二极管方向、芯片散热、接口插拔空间仍需人工检查并跑一遍嘉立创 DRC（设计规则检查，查线间距、短路等）。
- **不碰你的工作现场**：默认只开独立的隐藏会话干活，干完销毁会话，不修改你正打开的工程；测试脚本也只新建带 `TEST_` 前缀的新工程。

---

## 6. 文档导航与开源许可

- **详细使用手册、连线表完整字段规范、7 个工具说明与踩坑记录**：[`carrier-mcp/README.md`](./carrier-mcp/README.md)
- **给 AI 看的标准操作手册（AGENT-PROMPT）**：[`carrier-mcp/AGENT-PROMPT.md`](./carrier-mcp/AGENT-PROMPT.md)
- **电路区块包 JSON 规范**：[`carrier-mcp/block-packs/SCHEMA.md`](./carrier-mcp/block-packs/SCHEMA.md)
- **社区贡献指南**：[`carrier-mcp/community-packs/CONTRIBUTING.md`](./carrier-mcp/community-packs/CONTRIBUTING.md)

欢迎提交 Issue 和 Pull Request 贡献你自己的卡槽包、电路区块包或插件改进！

---

## License

本项目以 [MIT License](./LICENSE) 开源。

**免责声明**：本工具输出仅供参考设计使用，尤其是标记为“参考图未实测 / L0-reference”的电路区块，未经实物打板验证。因使用本工具生成的设计进行打样、生产或通电所造成的任何直接或间接损失（如元件损坏、火灾、设备故障等），作者概不负责。软件按“现状”提供，不附带任何明示或默示担保。
