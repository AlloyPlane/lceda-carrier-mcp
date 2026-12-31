> **归档说明（2026-12-31）**：本文件为历史研究原稿（全文留档未删改正文），结论已被根目录《电路板演进与工具链优化路线图.md》收敛裁决。日常执行请以正式路线图与本文件同级目录下的精炼卡为准。

# 大模型智能体（Codex / GPT / Claude）如何画 PCB：工具调用机制源码拆解与 `carrier-mcp` 改造建议

- 调研日期：2026-12-31
- 调研方式：只拉单文件源码阅读，未 `git clone`，未运行任何第三方脚本，未连接嘉立创 EDA，未改动本仓库任何现有文件。
- 核心源码基线：`openai/codex` commit `cfbdbdcc4a6308425c91e70d30fca332f1bdd530`（Apache-2.0）。下文引用 Codex 路径均相对该仓库根，代码段均不超过 15 行。
- 外部源码基线：`LGAI-Research/PCBWorld`（BSD-3-Clause / 文件头 Apache-2.0 组件，main 分支单文件快照）、`mixelpixx/KiCAD-MCP-Server`（MIT，main）、`lamaalrajih/kicad-mcp`（MIT）、`ErikaAlk/jlceda-mcp`（MIT）、`tscircuit/tscircuit`（MIT，`package.json` version `0.0.3396`）、`tscircuit/prompt-benchmarks`、`atopile/atopile`（MIT，`main`）。外部案例源码仅做静态阅读，未本地复现运行。
- 本仓库核查：`lib/tools.mjs`、`server.mjs`、`docs/`、`packs/` 与 `D:\扩展板\skills\lceda-carrier\SKILL.md` 的只读静态检查（注意 `lib/tools.mjs` 可能仍在被并行开发更新，落地改造前请重读最新代码）。

核实方式标签约定：
- `[已读源码]`：读过对应仓库具体源文件的函数与行号，结论由代码直接支撑。
- `[静态推导]`：读过完整序列化/转换链路与类型定义，由链路组合推导出的行为（未启动 Codex 实跑验证）。
- `[论文实验]`：PCBWorld 论文（arXiv:2607.05915v3，LG AI Research，2026-09-03）报告的实验数字，附对应开源 wrapper 源码交叉印证。
- `[官方规范]`：OpenAI 官方 OpenAPI spec（`openai/openai-openapi` `openapi.yaml`）或 MCP 官方规范（`modelcontextprotocol/modelcontextprotocol` `docs/specification/2025-06-18/server/tools.mdx` 与 `schema.ts`）。
- `[本仓库静态核查]`：对本仓库 `server.mjs`、`lib/tools.mjs` 等文本与 JSON 文件的只读统计，未启动服务。

---

## 零、先看结论：Codex 机制速查与本仓库当前差距

一句话本质：**大模型画 PCB 不是“把铜线坐标想对”，而是“在一个会被截断、会被压缩、会遗忘的工具调用循环里，把几何与电气正确性外包给确定性编译器和 EDA 引擎，模型只负责选型、声明式意图与有限轮次的纠偏决策”。** 工具设计的核心任务，不是给模型更大的画图自由，而是给它更清晰的契约、更小的返回体、可落盘可恢复的状态，以及不重试就不出事的边界。

| 机制点 | Codex 真实行为（源码依据） | 对 `carrier-mcp` 的直接含义 |
|---|---|---|
| MCP 工具的 OpenAI `strict` | 一律硬编码 `strict: false` 发给 Responses API（`codex-rs/tools/src/responses_api.rs` L169-177） | 不需要为 Codex 把所有可选参数塞进 `required`；但 `strict:false` 不代表可以不写类型和结构 |
| `inputSchema` 清洗 | 缺 `properties` 自动补 `{}`（`mcp_tool.rs` L47-54）；无类型又无 `properties/items/enum/format/min/max` 的节点被抹成 `{}`（`json_schema.rs` L219-239） | 本仓库 `validate_wiring_table` 和 `build_carrier_pcb` 的 `plan` 字段只写了 `description` 没写 `type`，**连 description 都会被抹掉**，模型只看到 `{}` `[本仓库静态核查+已读源码]` |
| Schema 关键字白名单 | 强类型 `JsonSchema` 只建模 `$ref/type/description/enum/items/minItems/properties/required/additionalProperties/anyOf/oneOf/allOf/$defs/definitions` 等（`json_schema/types.rs` L49-90） | 不要靠 `default`、`format`、`pattern`、`minimum` 给模型传约束（转为强类型后序列化会丢）；约束写进 `description` 并由服务端硬校验 |
| 单工具 Schema 预算 | 默认 `DEFAULT_COMPACT_TOOL_SCHEMA_BYTES = 5_000`（`json_schema/compaction.rs` L17），超预算压缩/剥 description；普通 MCP 工具 description 不截断（仅 agent plugin 截 1,000B，`mcp_tool.rs` L8-34） | 本仓库 7 个 inputSchema 字面块 222~2,374B，单块安全；但 `validate`（2,208B）和 `build`（1,930B）的中文长描述应聚焦参数与失败下一步 |
| 工具可见性与延迟加载 | MCP 工具包装为 `ToolSpec::Namespace` 或 Deferred 供 `tool_search` 发现；`tool_search` 检索文本包含工具名、参数键名、工具 description、namespace description（`handlers/mcp.rs` L773-810） | 工具 description 首句加一句英文职责定位（如 `Validate wiring table JSON offline before PCB build`），避免纯中文描述在英文提问的 `tool_search` 中召回弱 |
| 工具命名 | `MAX_TOOL_NAME_LENGTH = 128`，超长/冲突用 SHA-1 12 位哈希消重（`codex-mcp/src/tools.rs` L164-305）；命名空间形式如 `mcp__server` 下挂工具 | 现有 Skill「忽略 `mcp__` 前缀、按工具后缀识别 7 工具」的做法完全正确，继续保留 |
| 输出截断 | 默认兜底模型策略 `TruncationPolicyConfig::bytes(10_000)`（`openai_models.rs` L1371，线上模型由 `ModelInfo.truncation_policy` 下发）；序列化余量 1.2 倍；**中间截断保头尾**，插入 `…N tokens truncated…` 与 Warning 头 | **Codex 截断后不会把完整结果落盘给模型**。模型若把关键信息放在 JSON 中间或尾部大数组里就会被吞；`JSON.stringify(out, null, 2)` 的缩进还在白烧预算 |
| `isError` | 仅把 UI/事件状态标为 `Failed`（`mcp_tool_call.rs` L1314-1324），结果文本照常回给模型，不中止循环 | 业务失败要在文本 JSON 里写清 `ok:false`、阶段 `stage` 和下一步 `retryAdvice`，不能只依赖 `isError` |
| MCP `image` 块 | `type:"image"` 转 `InputImage` data URL（`protocol/src/models/mcp_content.rs`）；非视觉模型自动替换为文本 `<image content omitted because you do not support image input>`（`mcp_tool_call.rs` L1250-1253）；混合截断保留图片 | 可以用图片块给视觉模型看 PCB 截图；但**默认 `PreferStructured` 模式下，非空 `structuredContent` 会直接替换掉整个 content（图片全丢）**（`models.rs` L2576-2581 及官方快照实证） |
| `initialize.instructions` | 被存为 `ToolInfo.namespace_description`（`rmcp_client.rs` L1189），只用于 `ToolSpec::Namespace.description`（普通上限 512KB，插件 1,000B）和 `tool_search` 元信息（`handlers/mcp.rs` L745-750, L59-60, L231） | **它不是系统提示词，不保证以全文进入模型主上下文**。本仓库 `SERVER_INSTRUCTIONS` 实测 10,834B，安全红线排在倒数第 4 段，在 1,000B 截断场景或仅看首个命名空间描述时极容易丢失 |
| `AGENTS.md` | 默认 `project_doc_max_bytes = 32768`（`config/defaults.toml` L9），从项目根（`.git` 标记）到 cwd 逐级拼接，分隔符 `\n\n--- project-doc ---\n\n`，不可信项目不加载（`core/src/agents_md.rs`） | 仓库根目前没有 `AGENTS.md`（只有 28KB `AGENT-PROMPT.md`，Codex 不会自动读）。且用户用 Codex 画板时 cwd 常是用户自己的板子目录，需引导用户把精简规则并入其工程 `AGENTS.md` |
| Skills | 扫描项目根到 cwd 的 `.agents/skills`（`host_roots.rs` L244-249）、项目配置层 `skills`（如 `.codex/skills`）、用户 `~/.agents/skills` 及 `$CODEX_HOME/skills`（L151-166）；模型先看 name+description 目录，选定后必须完整读 `SKILL.md`（`catalog_prompt.rs` L17-29） | Skill 是 Codex/Claude 共用的渐进披露通道，适合放跨轮铁律；但 compact 后正文可能被摘要替换，关键红线仍需在工具返回中兜底 |
| 上下文压缩 compact | 用摘要替换整段历史并重建初始上下文（`compact.rs` L436-488），摘要输入上限 `COMPACT_USER_MESSAGE_MAX_TOKENS = 20_000`（L71） | 长画板任务必然经历 compact；模型事后只持有自然语言摘要，板子状态必须落盘成文件/工程路径并可随时只读查询恢复 |

---

## 一、一句话本质结论：大模型画 PCB 的底层闭环

**大模型画 PCB 的本质不是“让模型直接生成一块正确的板子”，而是“让模型在一个带工具反馈的搜索循环里，输出受约束的设计意图，由确定性软件完成几何/电气落地，再用确定性检查把误差压回可接受范围”。**

几组关键对照（不是 A，是 B）：

1. **不是让模型自由输出裸坐标和导线线段，而是让模型选择受限对象（模块包、端口、网络、已核实的引脚）**。PCBWorld 论文 Table 4 实测，同样是 GPT-5.4 在 D3-A 开源板上布线：自由走线但在引擎内交互 `interactive` 的 Clean Pass（CP）是 **0.65**，一次性离线规划再执行 `plan-and-execute` 掉到 **0.19**，完全脱离引擎直接生成整板走线的 `engine-free` 只剩 **0.02**（平均 DRC 违规 DRV 分别是 **1.31 / 16.28 / 34.58**）。最弱的 `GPT-5.4-nano` 在 `engine-free` 下有 **10%** 的生成结果连合法 KiCad 板文件都加载不了（Parse-fail=0.10）`[论文实验，表 4]`。
2. **不是一次生成定终身，而是“小步修改 + 确定性验收”闭环**。但小步不等于步数越多越好：PCBWorld 的交互式模型平均一板要耗 **231.1 秒、42.5 万 token**（D3-A，GPT-5.4），大板 D3-B 平均 **865.8 秒、192 万 token** 且所有受测 LLM 的 Clean Pass 全部归零（CP=0.00）`[论文实验，表 4/26/27]`。通用大模型逐根线微操的成本和上下文膨胀是爆炸级的。
3. **不是把 EDA 状态靠对话记忆扛过去，而是让状态住在文件和 EDA 工程里**。模型记忆（会话上下文）在 compact 后只剩摘要；网表、接线表 IR、`plan.json`、校验报告、PCB 工程文件才是唯一事实来源。
4. **不是让 MCP 服务自己再养一个小智能体替模型做决定，而是让外部强模型当大脑，MCP 提供“窄接口、强校验、可幂等恢复”的工具**。这也是本仓库坚持「不自造智能体、外部模型直接调 MCP」的正确性所在——但要给外部大脑装上防呆护栏，而不是把原始 EDA API 直接摊开。

底层闭环流程图（本仓库适配版）：

```text
用户板子需求
   │
   ▼
[1] check_environment（只读体检，顺带返回精简流程铁律 agentGuide）
   │
   ▼
[2] list_slot_packs / list_block_packs（只读查货架：默认摘要列表，按 id 拉单包 designGuide）
   │  输出：选定的包 id + 端口连接意图（不编型号、不编 LCSC、不编脚序）
   ▼
[3] 生成声明式 IR（接线表 plan：slots / blocks / nets / originMm）
   │
   ▼
[4] validate_wiring_table（离线确定性校验：针序/脚名/电气核算/布局净空/线宽）
   │  ├─ ok=true ─────────────────────────────┐
   │  └─ ok=false：返回精简 {path,code,options,hint} │
   │       按错误签名判重（同签名×2 或满 3 轮即停）     │
   └────────── 只改出错字段 ◄──────────────────────┘
   │  （L0/L1 未实测或针序未核实 → 停下问用户，同意后用户确认才开 allowUnverifiedPinout）
   ▼
[5] build_carrier_pcb（非幂等重操作：独立隐藏会话建工程 → 布线 → 逐焊盘网络核对）
   │  全程结果与 manifest 落盘；超时/断连先查工程与 stage，禁止原参盲重发
   ▼
[6] 需要时 auto_route_pcb（仅布局/线宽参数有变化才重跑，禁止无改动连跑）
   ▼
[7] 确定性验收 + 可选视觉复核
   ├─ 硬门：stage==="done" && ok===true && netVerification.ok===true
   │        && autoRouting.success===true && verification.ok===true（布尔路径保持不变）
   ├─ 软证据：layoutChecks / electricalChecks 警告（处理或如实向用户说明）
   └─ 可选：MCP image 块 / screenshotPath（供视觉复核丝印与布局，绝不替代网络核对与 DRC）
   ▼
工程、接线表、验收报告全部落盘 ── compact 后模型凭文件路径重新只读恢复现场
```

为什么这个闭环适合 Codex/GPT/Claude：它把 LLM 最擅长的「理解需求、做方案权衡、按错误提示修局部 JSON」放在上下文里，把它最拉胯的「长距离几何推理、逐根线推挤避障、几千个引脚编号记忆」交给代码和嘉立创 EDA 引擎。

---

## 二、Codex 源码级机制拆解

以下源码均来自 `openai/codex` commit `cfbdbdcc4a6308425c91e70d30fca332f1bdd530`，标注 `[已读源码]` 的条目为直接读文件核实。

### 2.1 工具 schema 清洗、命名与注册：清洗层不等于 OpenAI API strict 层

#### （1）MCP 工具到 Responses API 的转换链

链路：`tools/list` 返回的 `rmcp::model::Tool` → `regular_mcp_tool_info_from_listed_tool`（`codex-rs/codex-mcp/src/rmcp_client.rs` L1177-1196）包装成 `ToolInfo`（其中 `namespace_description` 取自 MCP `initialize` 的 `server_instructions`）→ `create_tool_spec`（`codex-rs/core/src/tools/handlers/mcp.rs` L720-751）包装成 `ToolSpec::Namespace` 或 Deferred 工具 → `mcp_tool_to_responses_api_tool`（`codex-rs/tools/src/responses_api.rs` L121-134）→ `parse_mcp_tool`（`codex-rs/tools/src/mcp_tool.rs` L10-73）。

`mcp_tool.rs` L42-57 先补 `properties` 再清洗 schema：

```rust
// codex-rs/tools/src/mcp_tool.rs L44-57
if let serde_json::Value::Object(obj) = &mut serialized_input_schema
    && obj.get("properties").is_none_or(serde_json::Value::is_null)
{
    obj.insert(
        "properties".to_string(),
        serde_json::Value::Object(serde_json::Map::new()),
    );
}
let input_schema =
    parse_external_tool_input_schema(&serialized_input_schema, schema_max_bytes)?;
```

随后 `tool_definition_to_responses_api_tool` 把 `strict` 写死为 `false`（`responses_api.rs` L169-178）：

```rust
// codex-rs/tools/src/responses_api.rs L169-177
pub fn tool_definition_to_responses_api_tool(tool_definition: ToolDefinition) -> ResponsesApiTool {
    ResponsesApiTool {
        name: tool_definition.name,
        description: tool_definition.description,
        strict: false,
        defer_loading: tool_definition.defer_loading.then_some(true),
        parameters: tool_definition.input_schema,
        output_schema: tool_definition.output_schema,
    }
}
```

注意 `ResponsesApiTool.output_schema` 字段上标了 `#[serde(skip)]`（`responses_api.rs` L43-44）：MCP `outputSchema` 在 Codex 里不会发给 OpenAI 模型，只给 Codex 内部 Code Mode 等逻辑使用。

#### （2）OpenAI API 的 `strict:true` 是什么，Codex 为什么绕开它

`[官方规范]` OpenAI 官方 `openapi.yaml`（约 4.74MB，本次拉取阅读）中 `FunctionTool`（L89235 起）的 `strict` 说明为 "Whether strict parameter validation is enforced for this function tool"，Chat Completion `Function`（L58111-58120）注明 `strict` 默认 `false`，开启后只支持 JSON Schema 子集。OpenAI Structured Outputs 的严格子集要求：对象 `additionalProperties:false`、所有 `properties` 字段都出现在 `required` 中、可选字段用 `type:[..., "null"]`（nullable union）表达。Codex 源码注释也复述了这一点（`responses_api.rs` L36-38：`When strict is set to true, the JSON schema, required and additional_properties must be present. All fields in properties must be present in required.`）。

Codex 自己有两套做法，必须分清 `[已读源码]`：

- **MCP 工具走 `strict:false` + 宽容清洗器**：不要求全 `required`，也不自动把 `additionalProperties` 改成 `false`。
- **Codex 内置工具自己也用 `strict:false`，但主动写 `additionalProperties:false` + 最小真实 `required`**：例如 `exec_command`（`codex-rs/core/src/tools/handlers/shell_spec.rs` L92-111）、`update_plan`（`plan_spec.rs`）和 `view_image`（`codex-rs/core/src/tools/handlers/view_image_spec.rs` L39-47）：

```rust
// codex-rs/core/src/tools/handlers/view_image_spec.rs L39-46
ToolSpec::Function(ResponsesApiTool {
    name: VIEW_IMAGE_TOOL_NAME.to_string(),
    description: "View a local image file from the filesystem when visual inspection is needed. Use this for images already available on disk."
        .to_string(),
    strict: false,
    defer_loading: None,
    parameters: JsonSchema::object(properties, Some(vec!["path".to_string()]), Some(false.into())),
```

`strict:false` 配合 `additionalProperties:false` 的作用不是让 API 硬拦，而是给模型一个明确的「只许这些键」的 JSON Schema 信号，减少模型自造参数名。Codex 里真正的 `strict` 另一个同名概念是 `code_mode_only_strict_3p_tools`（`core/src/tools/spec_plan.rs` L300 附近及 `spec_plan_strict_third_party_tests.rs` L868-887），那是强制第三方 MCP 工具延迟加载到 `tool_search` 后面的特性开关，与 JSON Schema `strict` 无关，不要混淆。另外 `apply_patch` 根本不用 JSON Schema，而是 `ToolSpec::Freeform` + Lark 语法（`apply_patch_spec.rs` 与 `codex-rs/assets/tools/apply_patch.lark`）——大模型写结构化补丁用自由文本语法有时比嵌套 JSON 更稳，这对我们设计 `plan` 传递格式有启发（见第四节）。

#### （3）`sanitize_json_schema` 对本仓库 schema 的真实副作用

`parse_external_tool_input_schema`（`codex-rs/tools/src/json_schema.rs` L79-95）执行 `sanitize_json_schema` → `prune_unreachable_definitions` → `compact_large_tool_schema`（默认 5,000 字节预算，`compaction.rs` L17）→ 转成强类型 `JsonSchema`（`types.rs` L49-90）。清洗规则（`json_schema.rs` L159-255）：

- `const` 改成单元素 `enum`（L208-210）；布尔 schema `true/false` 改成 `{type:"string"}`（L163-166）。
- 有 `anyOf/oneOf/allOf` 或 `$ref` 时保留组合结构并直接返回（L215-217），所以用 `anyOf:[{type:'object'},{type:'string'}]` 可以完整保留父级 `description`。
- 推断类型优先级：`properties/required/additionalProperties` → `object`；`items/prefixItems` → `array`；`enum/format` → `string`；`minimum/maximum/...` → `number`；都猜不出来时（L236-238）：

```rust
// codex-rs/tools/src/json_schema.rs L236-239
} else {
    map.retain(|key, value| key == "encrypted" && value.as_bool() == Some(true));
    return hints;
}
```

`map.retain` 把 `description` 也一起删掉了！`[本仓库静态核查]` 我们 `lib/tools.mjs` 中 `validate_wiring_table` 和 `build_carrier_pcb` 的 `plan` 正是只有 `description` 没有 `type`/`properties` 的对象，进入 Codex 后**会退化成空 schema `{}`**，模型看不到任何类型提示，也看不到字段里写的「可以是对象、JSON 字符串或路径」的说明。

此外 `JsonSchema` 强类型结构体（`types.rs` L49-90）字段列表是封闭白名单，没有 `default`、`format`、`pattern`、`minimum`、`maximum`、`title` 字段（serde 未开 `deny_unknown_fields`，反序列化时静默忽略未知键，而后续发给 Responses API 的是序列化后的 `JsonSchema` 结构体）`[静态推导]`。因此写在 `inputSchema` 里的 `default: false`、`minimum: 1` 不会出现在 Codex 发给模型的 `parameters` 里。默认值与取值范围要写在 `description` 里，并由工具服务端代码真正兜底。

描述长度：`MAX_MCP_TOOL_DESCRIPTION_BYTES = 1_000` 只用于 `parse_agent_plugin_mcp_tool`（agent plugin 路径，`mcp_tool.rs` L8, L27-34）；普通 MCP 工具 `parse_mcp_tool` 传的是 `description_limit: None`（L10-13），不做 1,000B 截断。但超长中文描述会吃掉上下文预算和注意力，仍应精简。

#### （4）工具命名、并行调用标记与延迟暴露

- 命名清洗 `normalize_tools_for_model_with_prefix`（`codex-rs/codex-mcp/src/tools.rs` L164-293）：模型侧看到工具名最长 `MAX_TOOL_NAME_LENGTH = 128`（L305），冲突时拼 SHA-1 前 12 位哈希；调用 MCP 时仍用原始 `tool.name`（`ToolInfo.callable_name`）。OpenAI API 侧 Responses `tool_search` 加载的工具名 `maxLength: 128`、字符集 `^[a-zA-Z0-9_.-]+$`（`openapi.yaml` L91119-91130），Chat 函数名限制 64 字符（L58106-58108）。我们的 `serverInfo.name = 'lceda-carrier-mcp'` 带连字符，不同 Codex 版本/包装下会出现 `mcp__lceda-carrier-mcp__build_carrier_pcb` 或命名空间工具形式，Skill 按后缀匹配 7 个工具名的策略最稳。
- **并行调用陷阱**：`McpHandler::supports_parallel_tool_calls`（`codex-rs/core/src/tools/handlers/mcp.rs` L195-207）在 `annotations.readOnlyHint == true` 时返回支持并行：

```rust
// codex-rs/core/src/tools/handlers/mcp.rs L195-207 摘要
fn supports_parallel_tool_calls(&self) -> bool {
    self.tool_info.supports_parallel_tool_calls
        || self.tool_info.tool.annotations.as_ref()
            .and_then(|a| a.read_only_hint).unwrap_or(false)
}
```

只要标了 `readOnlyHint:true`，Codex 就可能同时并发发起多个该工具调用。因此绝不能给会建/改 EDA 会话的 `build_carrier_pcb`、`auto_route_pcb`、`run_eda_js` 标 `readOnlyHint:true`；`validate_wiring_table` 也要确认它内部不会并发争抢同一个嘉立创 EDA 隐藏会话或写同一临时文件后再标。
- **延迟暴露与 `tool_search`**：Codex 支持 `ToolExposure`（Direct / Deferred / CodeModeOnly / Hidden）。MCP 工具处于 Deferred 时，模型初始只看到一个 deferred namespace 列表（见 Codex 官方测试快照 `all__suite__rmcp_client__mixed_mcp_output_structured_only.snap` 中 `Deferred tool namespaces: - mcp__pages`），模型先调 `tool_search` 把工具拉进上下文再调用。`tool_search` 的检索语料 `build_mcp_search_text`（`handlers/mcp.rs` L773-810）拼入了扁平工具名、`callable_name`、原始工具名、server 名、title、工具 `description`、参数 `properties` 键名以及 `namespace_description`。启示：工具 `description` 里要有清晰的英文+中文功能关键词（如 `Validate wiring table (接线表/连线表 JSON) offline`），参数名保持稳定清晰，能显著提高被 `tool_search` 搜中的概率。

### 2.2 输出超长截断、落盘真相与 stdout/stderr/退出码处理

#### （1）MCP 工具输出的包装与截断

Codex 把 MCP 结果包装成 `McpToolOutput::response_payload`（`codex-rs/core/src/tools/context.rs` L278-325）：

```rust
// codex-rs/core/src/tools/context.rs L279-290
fn response_payload(&self) -> FunctionCallOutputPayload {
    let mut payload = self.result.as_function_call_output_payload(self.output_mode);
    if let Some(items) = payload.content_items_mut() {
        sanitize_original_image_detail(self.original_image_detail_supported, items);
    }
    let wall_time_seconds = self.wall_time.as_secs_f64();
    let header = format!("Wall time: {wall_time_seconds:.4} seconds\nOutput:");
```

随后对 payload 施加 `truncate_function_output_payload(..., with_serialization_allowance(self.truncation_policy), ...)`。`with_serialization_allowance` 是 `policy * 1.2`（加 20% 序列化余量，`codex-rs/utils/output-truncation/src/lib.rs`）；`TruncationPolicy` 分 `Bytes(usize)` 和 `Tokens(usize)`，按约 4 字节/token 折算（`codex-rs/protocol/src/protocol.rs` L3968-4003）。截断策略是**保头尾、掐中间**：`format_truncated_text`（`utils/output-truncation/src/lib.rs` L69-71）在文本开头加 `Warning: truncated output (original token count: ...) \nTotal output lines: ...`，中间插入 `…N tokens truncated…`（或 `…N chars truncated…`）。

预算是多少：`model_info.truncation_policy` 来自模型配置，`openai_models.rs` L1371 的兜底默认模型信息写的是 `TruncationPolicyConfig::bytes(10_000)`（10,000 字节，约 2,500 token）`[已读源码]`（线上具体模型可能由 models-manager 下发不同值，但 10KB 量级就是必须警惕的红线）。

另一个同名截断 `truncate_mcp_tool_result`（`utils/output-truncation/src/lib.rs` L99-179）只在超 `max_bytes` 时给结果做有界预览（优先保留 `resource_link`，用一半预算），它在 `mcp_tool_call.rs` L152, L1278-1291 被用于 `MCP_TOOL_CALL_EVENT_MAX_BYTES`（即 `DEFAULT_OUTPUT_BYTES_CAP = 1024 * 1024`，`codex-rs/utils/pty/src/lib.rs` L39）——**那是给 UI 事件预览截断用的 1MB 上限，不是模型上下文预算，也不会把完整结果存成文件再把路径交给模型**。同样，模型上下文截断器也绝不落盘。结论：**落盘完整结果并返回路径这件事，Codex 不会替我们做，必须 `carrier-mcp` 自己做。**

#### （2）exec_command 的 stdout / stderr / 退出码 / session_id 处理

Codex 执行 shell 命令走 `exec_command` / `write_stdin`（`handlers/shell_spec.rs`），返回结构含 `chunk_id/wall_time_seconds/exit_code/session_id/output`（`handlers/mcp.rs` 之外在 `core/src/tools/context.rs` L590-612 的 `UnifiedExecCodeModeResult`）。给模型看的文本头 `response_header`（L634-658）包含：

```text
Chunk ID: ...
Wall time: 0.1234 seconds
Process exited with code 1        （或 Process running with session ID ...）
Original token count: ...
Output:
```

`core/src/unified_exec/output.rs` 的 `CapturedStream` 用 `HeadTailBuffer` 保留头尾并记 `omitted_bytes`，超捕获上限同样掐中段。`exec_command` 的 `max_output_tokens` 默认 10,000 tokens（`shell_spec.rs` 描述原文 "Defaults to 10000 tokens; larger requests may be capped by policy."），并受模型 `truncation_policy` 双重取小（`context.rs` L615-623 `model_output_policy`）。启示：让模型自己去 shell 跑脚本/读文件时，stdout 同样会被头尾截断，长报告还是要写文件；如果 `carrier-mcp` 走 CLI 备选路径给 Codex 用，stdout 应只输出紧凑摘要 JSON，详细报告落盘，退出码非 0 配合简短 stderr 原因最清晰。

#### （3）本仓库现状与差距

`[本仓库静态核查]` `server.mjs` L172-187：

```javascript
const out = await tool.handler(args);
sendResult(id, {
  content: [{ type: 'text', text: typeof out === 'string' ? out : JSON.stringify(out, null, 2) }]
}, framed);
```

三个问题：
1. `JSON.stringify(out, null, 2)` 的美化缩进对机器解析毫无增益，却在中文字段密集的报告里增加 25%~50% 的空白字节，直接把结果推向 Codex 中间截断线。
2. 没有任何大小预算、落盘或 Top-N 裁剪；`packs/*.json` 12 个包合计 34,973B（最大单包 14,203B）`[本仓库静态核查]`，`list_block_packs` 若把 `designGuide` 等完整字段一次性返回，很容易超过 10KB 级模型预算，中间的包参数被悄悄截掉。
3. 只有抛异常才 `isError:true`；业务上 `ok:false` 返回体没有 `isError`，也没有统一的 `retryAdvice` 告诉模型这次到底能不能原参重发。

顺带说 `isError` 的真实效果：Codex 在 `notify_mcp_tool_call_completed`（`codex-rs/core/src/mcp_tool_call.rs` L1314-1324）里看到 `result.is_error.unwrap_or(false)` 就把该项标为 `McpToolCallStatus::Failed`（供 UI 显示失败状态），返回给模型的内容依然照常组装发送，循环不会停。所以把 `isError:true` 当作“模型会收到错误提示并处理”的信号是有效的，但“是不是该重试”必须由文本里的明确指令决定。

### 2.3 MCP `type:"image"` block 处理：怎么进视觉大脑，怎么被悄悄丢掉

`[已读源码]` 协议模型在 `codex-rs/protocol/src/models/mcp_content.rs`：`McpContent` 用 `#[serde(tag="type", rename_all="snake_case")]` 反序列化 `Text / Image / Audio / ResourceLink / Resource` 五种块。图片块 `McpMedia` 字段为 `data` 和 `mimeType`（兼容 `mime_type` 别名），`data_url()` 逻辑：`data` 已经以 `data:` 开头就直接用，否则拼 `data:{mimeType||application/octet-stream};base64,{data}`。因此服务端返回**纯 base64（不带 `data:` 前缀）+ `mimeType:"image/png"`** 是最标准、兼容性最好的写法。`from_mcp_content_block` 把 `Image` 转成 `FunctionCallOutputContentItem::InputImage`（`ImageReference::Inline { image_url }`），并可通过 `_meta["codex/imageDetail"]` 指定图像 detail；`Text` 转为 `InputText`；`ResourceLink/Resource` 则序列化成 JSON 字符串放进 `InputText`（图片不会自动写成临时文件路径，而是直接以 data URL 内联进视觉输入）。

三个关键边界，全部有源码或官方快照实证：

1. **非视觉模型不会崩，只会收到占位文本**：`codex-rs/core/src/mcp_tool_call.rs` L1250-1253 在模型不支持图片输入时，把图片块替换成文本 `"<image content omitted because you do not support image input>"`。所以返回图片块是安全的，但图片不能是唯一的信息载体，`text` 块里必须同时给出文字结论和 `screenshotPath`。
2. **`structuredContent` 会把图片吞掉（最重要的坑）**：`CallToolResult::as_function_call_output_payload`（`codex-rs/protocol/src/models.rs` L2576-2581）在 `McpOutputMode::PreferStructured` 且 `structuredContent` 非空时，直接返回 `FunctionCallOutputBody::Text(serde_json::to_string(structured_content))`，`content` 里的图片和文字块都不进模型输入。而 `core/src/tools/context.rs` L185-191 `mcp_output_mode` 显示：只有开启 `Feature::McpDirectCallMixedOutput` 才用 `PreserveBoth`，否则默认就是 `PreferStructured`。
   官方测试快照把这一点拍得清清楚楚（`codex-rs/core/tests/suite/snapshots/`）：
   - `all__suite__rmcp_client__mixed_mcp_output_structured_only.snap`：`Output:` 后面只有 `{"changed":true}`，图片和文本消失；
   - `all__suite__rmcp_client__mixed_mcp_output_with_media.snap`：`Output: | {"changed":true} | <input_image> | The page changed | <input_image> | ...`，图文都在。
3. **混合截断保图片，但文本仍可能被砍**：`codex-rs/utils/output-truncation/src/lib.rs` 的混合输出策略注释明确「Charge mixed text and audio against the budget in order while preserving images」，即文本/音频计入 token 预算截断，图片本身保留（但不计 token 并不意味着无限多张大图不占视觉上下文窗口）。因此我们返回图片时， accompanying text 控制在 1~2KB 内最稳。

逃生口：Codex 自带 `view_image` 工具（`view_image_spec.rs` L16-47），参数只需 `path`（本地文件路径），可选 `detail: "high" | "original"`，描述为 "View a local image file from the filesystem when visual inspection is needed."。所以**只要 `text` 里返回了截图的本地绝对路径 `screenshotPath`，即使宿主客户端不支持转发 MCP image 块，Codex 也能自己用 `view_image` 把图读进视觉上下文**。官方 MCP 规范 `tools.mdx` L223-233 也规定图片块标准结构就是 `{"type":"image","data":"base64...","mimeType":"image/png"}` `[官方规范]`。

### 2.4 `AGENTS.md`、MCP `instructions`、prompts/resources 与 Skills 注入

#### （1）`AGENTS.md` 发现与字节预算 `[已读源码]`

`codex-rs/core/src/agents_md.rs` 与 `codex-rs/config/defaults.toml`（L9 `project_doc_max_bytes = 32768`）：

- 默认从 cwd 向上找项目根标记（默认 `.git`），找到后不再继续往上扩；收集从项目根到 cwd（含）每一层的 `AGENTS.md`，按顺序拼接，分隔符为 `"\n\n--- project-doc ---\n\n"`。
- 支持同目录更高优先级的 `AGENTS.override.md`（常量 `LOCAL_AGENTS_MD_FILENAME`）以及 `project_doc_fallback_filenames` 配置的备选文件名；**`AGENT-PROMPT.md` 不在默认文件名里，Codex 永远不会自动加载它**。
- 若 `project_doc_max_bytes == 0` 或项目被标记为不可信（`config.active_project.is_untrusted()`），直接不加载；内容超过 32,768B 预算时直接截断并发 warning。我们的 `AGENT-PROMPT.md` 有 28KB，即使改名成 `AGENTS.md` 也会顶满预算，重写成 2~4KB 的精炼版才合格。

#### （2）MCP `initialize.instructions` 的真实去向（本仓库最容易误判的一点）`[已读源码+静态推导]`

本仓库 `server.mjs` L12-26 拼接的 `SERVER_INSTRUCTIONS` 经 Node 静态求值实测 **5,200 字符、10,834 UTF-8 字节**，在 L122 通过 `initialize` result 的 `instructions` 字段返回。

Codex 侧并不是把它塞进 system prompt，而是：

- `rmcp_client.rs` L1189：`namespace_description: server_instructions.map(str::to_string)` 存到每个 `ToolInfo` 的命名空间描述上；
- `handlers/mcp.rs` L745-750：包装成 `ToolSpec::Namespace(ResponsesApiNamespace { name, description, tools })`（序列化结构见 `codex-rs/tools/src/responses_api.rs` L59-63），普通 MCP 命名空间描述上限 `MAX_MCP_NAMESPACE_DESCRIPTION_BYTES = 512 * 1024`（`handlers/mcp.rs` L60, L747），而 agent plugin 路径上限只有 `1_000` 字节（L59 `MAX_AGENT_PLUGIN_MCP_NAMESPACE_DESCRIPTION_BYTES = 1_000`，经 `effective_namespace_description` L753-763 或插件解析层截断）；
- 另外作为 `ToolSearchSourceInfo.description`（`handlers/mcp.rs` L229-235）和 `tool_search` 搜索文本的一部分（L804-809）。

结论：`instructions` 在 Codex 里主要是**命名空间元数据/搜索索引元数据**，不是保证注入主系统提示词的规则通道。10.8KB 的内容里，第 1 段是自我介绍、第 9~11 段才是 `安全红线（allowUnverifiedPinout 同意门）`、`验收诚实` 和 `布线铁律`——一旦被 1,000B 截断或模型只扫到命名空间开头，安全红线就丢了。**安全红线绝不能只放在 `instructions` 末尾**，必须同时出现在：(a) 精简 `instructions` 的最前部；(b) 具体写操作工具的 `description` 与返回体 `nextSteps`；(c) `AGENTS.md` / Skill；(d) 第 1 步必调的 `check_environment` 返回体里。

关于 MCP `prompts` 与 `resources`：Codex 有内置 MCP 资源工具（`codex-rs/core/src/tools/handlers/mcp_resource_spec.rs` 的 `create_list_mcp_resources_tool` L40、`create_read_mcp_resource_tool` L113 等，`strict:false`，可挂在 `mcp_utils` 命名空间下），所以模型有能力调用工具读取 `lceda-carrier://guide/...`。但模型**不会自动去读**——除非它先在上下文里看到了 URI 和「为什么要读」的理由。我们的 `SKILL.md` 已写明分章 URI 和整本 URI，这是有效的触发链；而 `prompts`（3 个工作流提示词）本质是用户显式调用的入口模板（如斜杠命令），不能指望模型画板中途自己想起来去 `prompts/get`——因此 3 个 prompts 的正文必须与 Skill/AGENTS.md 的核心规则保持一致，不能只更新其中一处。

#### （3）Skills 发现、预算与渐进披露 `[已读源码]`

- 目录扫描（`codex-rs/ext/skills/src/host_roots.rs`）：项目层从 cwd 向项目根逐级收集 `.agents/skills`（L28 `AGENTS_DIR_NAME = ".agents"`，L244-249，注意越靠近 cwd 的目录顺序在前）；配置层 Project 加 `<config_folder>/skills`（如 `.codex/skills`，L141-149）；User 层同时兼容旧 `$CODEX_HOME/skills`、新 `~/.agents/skills` 和系统技能缓存目录（L151-172）。
- 目录注入预算：`SkillsExtensionConfig.max_context_tokens`（`ext/skills/src/config.rs` L14-15）可覆盖目录 token 预算，`omit_descriptions`（L13）在预算紧张时只保留技能名而省略描述。因此 Skill 的 `name` 和 frontmatter `description` 要自带关键触发词（如「嘉立创EDA 扩展板 接线表 画板 lceda-carrier-mcp」），不能只靠正文写得好。
- 渐进披露规则（`ext/skills/src/catalog_prompt.rs` L17-29, L173-184）：Codex 给模型的指令明确要求「决定使用某 skill 后，主智能体必须完整读取 `SKILL.md` 再动手，若分页/截断要读到 EOF；不要委派子代理去总结 skill 规则；只在需要时打开 SKILL.md 直接链接的 references」。这解释了为什么 `SKILL.md` 里放「按步骤先调哪个工具、失败最多修几轮」比放在深层 reference 文件里有效得多——模型一定会读 `SKILL.md` 全文，但不一定去读二级链接文件。

### 2.5 上下文压缩（compact）：为什么长任务状态必须落到网表/文件/工具查询

`[已读源码]` `codex-rs/core/src/compact.rs` 与 `codex-rs/prompts/templates/compact/prompt.md`：

- 压缩触发后，局部 compact 把 `SUMMARIZATION_PROMPT` 作为一条 user 消息追加到历史克隆上，调模型生成交接摘要；若压缩请求本身超出上下文窗口，循环 `history.remove_first_item()` 丢弃最老历史条目（L400-402），且 compact 输入本身限制 `COMPACT_USER_MESSAGE_MAX_TOKENS: usize = 20_000`（L71）。
- 生成结果后（L436-438, L488）：拼成 `format!("{SUMMARY_PREFIX}\n{summary_suffix}")`，调 `build_compacted_history` 生成新历史并 `sess.replace_compacted_history(...)` 替换旧会话，再通过 `build_compaction_replacement_history` 重新插入初始上下文/世界状态（L99-135）。
- compact 提示词要求的交接摘要只有四类内容：当前进展与关键决定、重要上下文/约束/用户偏好、剩余待办、继续所需的关键数据/示例/引用。

这意味着：**compact 是一场有损的自然语言交接，不是结构化状态快照**。模型不会记得 3 轮前某个接口 `originMm` 为什么从 `[12, 35]` 改成了 `[14, 35]`，也不会逐字记得上次 `issues` 里第 4 条的 `options` 白名单。因此：

1. MCP 工具本身必须尽量**无隐式会话记忆**（每次调用参数自包含，不依赖「上一轮我在服务端缓存里存了 plan」），这样 compact 后模型凭文件重新调用任何工具都不会错乱。
2. 工具返回体里始终带上磁盘锚点：`planFile`（已校验通过的接线表 JSON 路径）、`manifestPath` / `projectPath`（工程路径）、`resultFile`（完整验收报告路径）、`screenshotPath`。compact 后模型只要读这几个文件或重跑一次只读校验就能恢复真实现场。
3. Skill 和 `AGENTS.md` 里写死一条「compact 恢复协议」：上下文压缩或对话很长之后，继续画板前先读取当前 `plan.json` / 最近一次 `resultFile`，不要凭摘要记忆直接改参数重出板。

---

## 三、GPT/Codex/Claude 画 PCB 的真实路线与失败-治理案例对照

### 3.1 四条主要技术路线总对照

| 路线 | 代表项目与核实依据 | 模型输出什么 | 正确性谁来保证 | 典型死法 | 治理机制（代码/实验证据） |
|---|---|---|---|---|---|
| A. Python 脚本 + KiCad CLI（开环改脚本为主） | `kicad-cli pcb drc --format json` 调用见 `lamaalrajih/kicad-mcp` `cli_drc.py` L48-65 与 `atopile/atopile` `src/faebryk/libs/kicad/drc.py` L13-32 `[已读源码]` | 整段 `pcbnew`/`kiutils`/`skidl` Python 脚本或 DSL 源文件 | `kicad-cli` DRC JSON 报告、解析/编译报错 | 改一处坏另一处；几百条 DRC 塞爆上下文；幻觉库封装/引脚号；脚本每次全量重写引入新错 | atopile 用强类型 `C_kicad_drc_report_file.loads` 解析报告；`kicad-mcp` 做 `violation_categories` 聚类计数（但原样塞全量数组是反例，见 3.2.2） |
| B. 声明式 DSL / JSON 接线表 | tscircuit TSX（`tscircuit/prompt-benchmarks` `lib/prompt-templates/create-circuit-board1.ts` L12-82）`[已读源码]`；atopile `.ato`（`pyproject.toml` ANTLR4 运行时依赖）；本仓库 IR 接线表 `[本仓库静态核查]` | 组件、封装字符串、网络连接关系（CSS 选择器或 `实例.端口`），局部位置可声明 | 编译器类型/端口检查 + `CircuitRunner` 渲染 / 自建编译器 + 电气/布局预检 + EDA 布线 | 声明了不存在的封装字符串；`trace` 选择器写错对象；声明层没有物理净空概念导致叠件 | tscircuit `evaluate-tscircuit-code.ts` L3-13 `renderUntilSettled()` 捕错返回 `{success,error}` 供 AI 纠错循环；本仓库额外加离线针序/电气/净空 `validate_wiring_table` |
| C. 细粒度 EDA MCP（几十到几百工具） | `mixelpixx/KiCAD-MCP-Server`（约 250 工具）`[已读源码]`；`lamaalrajih/kicad-mcp`；`ErikaAlk/jlceda-mcp`（agent 29 工具）`[已读源码]` | 单步 GUI/引擎操作：`move_component`、`route_track`、`create_via`、`run_drc` | 工具后端执行结果 + 每次操作后 `run_drc` / `get_state` / 截图 | 工具太多选错或撑爆客户端上限；模型没见过 schema 乱编参数；裸坐标单位混；部分成功后整批重试重复放置 | KiCAD-MCP-Server Toolboxes 分组开关、禁止单一 `execute_tool` 黑盒、`failure-as-error.ts` 区分全失败与部分写入；jlceda-mcp `maxTurns` 硬上限与串行执行 |
| D. 引擎在环逐步布线 MDP（RL/评测环境） | `LGAI-Research/PCBWorld`（论文 arXiv:2607.05915v3 + wrapper 源码）`[已读源码][论文实验]` | 每步 6 个动作之一（`net_select/start_route/make_line/make_via/finish/...`），候选点索引或自由 mm 坐标 | KiCad 9.0.8 `PNS::ROUTER` 引擎维持线距/间距 + 动作掩码 + 38 项 DRC 评估 | 幻觉坐标/幻影端点（parse fail/mask reject）；过孔压焊盘、跨层悬空线；反复做无效果动作空转 | 动作掩码 veto 回 idle（不改板）、`rejection_streak` 提示 `rejected ×N (do NOT repeat)`、`[no effect]` 历史标记、`early_stop_no_geometry_progress: 10` |

PCBWorld 的 6 个 LLM 动作（论文 Table 1）和观测设计值得单独说：环境基于 KiCad 9.0.8 + kicad-python 0.6.0，封装了 58 个 Python API（14 个复现 `PNS::ROUTER`、28 个 DRC/板状态、16 个辅助），headless 可跑；6 个动作是 `net_select(net_id)`、`net_end()`、`start_route(p_start)`、`make_line(p_end, routing_mode)`、`make_via(p_end, routing_mode)`、`finish(routing_mode)`，`routing_mode` 为 `push_n_shove` / `walkaround`。论文特别强调观测用精确数值嵌套结构（`board_static` + `routing_geometry`）序列化为 S-expression（`configs/llm.yaml` `state_format: sexpr`，坐标统一保留 3 位小数 mm）而不是只给渲染图，理由是 EDA 设计规则严格依赖精确状态。但即便是这种精确数值观测 + 专用布线引擎 + 6 个原子动作的优待环境，通用 LLM 在大板 D3-B 上 CP 仍为 0，单局烧掉近 200 万 token（论文表 26/27）`[论文实验]`。

这个对照直接回答了我们该选哪条路：**通用外部大脑（Codex/GPT/Claude）走「B 声明式 IR + A 离线/CLI 确定性检查 + 引擎内建板布线」的混合路线（也就是 `carrier-mcp` 现在的路线），远优于纯 A 开环整板脚本和纯 C 裸坐标细粒度微操。** 原因不是理论偏好，而是 token 经济学和出错面：把高频微操留给 KiCad/嘉立创 EDA 布线器，把 LLM 的调用次数压到个位数到十几次，每次修改都有明确的局部字段 `path` 和离线硬门拦截。

### 3.2 三个细粒度 MCP 项目的源码深拆

#### 3.2.1 `mixelpixx/KiCAD-MCP-Server`（MIT）：工具膨胀与 `execute_tool` 网关的血泪教训

工具规模：`docs/TOOL_INVENTORY.md` 共 603 行，其中以 `` | ` `` 开头的工具行有 312 行，按类别统计前列为 `schematic` 33、`export` 28、`component` 24、`board` 19、`symbol_library` 18、`routing` 17、`drc` 11 `[本机拉取源码静态计数]`；`src/tools/toolboxes.ts` L5 注释写 "The server registers about 250 tools"（注释与文档行数口径略有差异，量级一致：两三百个工具）。

`src/tools/toolboxes.ts` L1-28 的头部注释是本次调研最有价值的工程复盘之一，原文直接写出了三次失败 `[已读源码]`：

```text
// mixelpixx/KiCAD-MCP-Server src/tools/toolboxes.ts L5-8, L15-22（文字摘录）
 * Why. The server registers about 250 tools. Every definition a client loads
 * costs context, and some clients cap the count: VS Code Copilot stops at 128
 * (discussion #446).
 ...
 * The first gated design routed every call through a single execute_tool instead, and the
 * model invented arguments for tools whose schemas it had never seen (see router.ts).
 ...
 * Claude Code and VS Code Copilot re-read the list, but the model can call the new tools from
 * the user's next message, not in the turn that opened them. Claude Desktop ignores the
 * notification until it is restarted.
```

这段注释给出三条铁律：
1. **工具数量有客户端硬上限和上下文软成本**：VS Code Copilot 超过 128 个工具直接截断；我们 7 个显式工具完全处于安全区，不要拆成几十个细粒度工具。
2. **绝对不要用单一 `execute_tool(toolName, args)` 包装器替代真实 schema 工具**：KiCAD-MCP-Server 第一版这么干，结果是模型因为从未见过内部工具的 schema，凭空编造参数。对应到我们这里：**绝不能把主流程收敛成「一个万能工具 + 自由字符串命令」，更要警惕 `run_eda_js` 被模型当成主流程滥用**——`run_eda_js` 里模型手写的 EDA JS API 调用没有任何 inputSchema 约束，和 `execute_tool` 黑盒是同一个病理（模型没见过 API schema 就靠幻觉拼参数）。`run_eda_js` 只能当最后逃生口。
3. **不要依赖运行时动态增删工具（`notifications/tools/list_changed`）来做主流程路由**：作者实测 Claude Code 和 VS Code Copilot 虽然重读列表，但模型要到用户下一条消息才能调新工具；Claude Desktop 重启前直接忽略通知。Codex 侧虽在 `connection_manager.rs` L309-335 有 `refresh_after_notifications` 重拉逻辑，但跨客户端行为差异太大。我们 `capabilities.tools.listChanged: false`（`server.mjs` L120）保持 7 工具常驻，是正确选择。

第二个重要机制是 `src/tools/failure-as-error.ts` L16-24 与 L66-88 `[已读源码]`：

- 后端返回 `{"success": false}` 时包装层自动补 `isError: true`（解决客户端看到正常 result 就以为成功继续往下走的问题）；
- **但「部分成功」刻意不标 `isError`**：批量添加元件/连线时，如果已经写入了一部分（`added > 0`、`connected > 0` 等 `APPLIED_WORK_FIELDS` 非空），就不能标失败。注释原话点破了原因：*"Flagging that reply would tell an agent the call did nothing, and retrying the whole batch would add the written components and wires a second time."* 他们把 `isError` 的语义收敛为「什么都没发生，可安全整体重试」。

映射到我们的非幂等建板：如果模型遇到超时或 `isError` 就原样重调 `build_carrier_pcb`，轻则多建一堆重复工程，重则把用户工程窗口或布线状态搞乱。所以我们的返回里必须显式给出「已做到哪一步 + 下一步该从哪个工具接着做」，让模型永远不需要靠「重发整个请求」来碰运气。

#### 3.2.2 `lamaalrajih/kicad-mcp`（MIT）：`kicad-cli` DRC 正确姿势与三个反面教材

`[已读源码]` `kicad_mcp/tools/drc_impl/cli_drc.py`：

- 正确姿势：L48-55 调 `kicad-cli pcb drc --format json --output <临时文件> <板文件>`，结果写文件再 `json.load` 解析（不是刮人话 stdout），不传 `--exit-code-violations`，因此 L61 `returncode != 0` 判断的是 CLI 自身执行故障而不是「有违规」。atopile 的 `src/faebryk/libs/kicad/drc.py` L18-30 也是同样姿势（额外加 `severity_all=True`），并用 `C_kicad_drc_report_file.loads(out)` 做强类型解析。
- 反面教材 1（返回体失控）：L90-106 虽然统计了按 `message` 分类的 `violation_categories` 字典，但返回结果 L105 依然原样带上 `"violations": violations`（完整未裁剪的违规明细数组）。一块板子跑出有 200 条违规时，每条带坐标、规则、涉及对象描述，一次就能返回几十 KB JSON 把上下文冲爆。
- 反面教材 2（stdout 污染风险）：L38、L45、L57、L62、L85 等多处直接 `print(...)` 打调试信息。stdio 传输的 MCP 服务器用 stdout 传 JSON-RPC 帧，往 stdout 裸 `print` 是非规范噪声（应写 stderr 或 MCP logging 通知）。本仓库 `server.mjs` 全走自定义 JSON-RPC stdout 帧，必须确保所有业务/调试日志绝不写 `process.stdout`。
- 反面教材 3（无超时与粗粒度历史）：L58 `subprocess.run(cmd, capture_output=True, text=True)` 没有 `timeout`；`utils/drc_history.py` L43-91 把历史写入 `%APPDATA%/kicad_mcp/drc_history/*.json`（只保留最近 10 条），但每条只存 `total_violations` 和 `violation_categories` 计数。只有总数趋势，无法回答「这次修改到底是新增了哪条违规、还是只是修好了 5 条又冒出 3 条」。
- 亮点治理：`utils/boundary_validator.py` L25-80 在生成前做坐标边界校验，产出结构化 `ValidationIssue { severity, component_ref, message, position, suggested_position }` 与 `corrected_positions`——治理「坐标出界/坐标混单位」靠的是生成前的确定性边界检查与建议位置，不是靠模型自己心算。

#### 3.2.3 `ErikaAlk/jlceda-mcp`（MIT）：嘉立创 EDA 同类细粒度 MCP + 内置 Agent 的脆弱点

这个项目与我们最接近（同样驱动嘉立创 EDA），直接读它的 `src/agent.ts` 能看到「细粒度工具 + 模型循环」的真实长相 `[已读源码]`：

- 工具规模：文件内 `simple('get_state'|'screenshot'|'run_drc', ...)` 3 个 + 26 个带 `name: '...'` 的显式工具（`get_tracks`, `get_pads`, `move_component`, `relocate_component`, `route_track`, `create_via`, `delete_tracks`, `create_pour_rect`, `create_keepout_rect`, `create_differential_pair`, `calc_trace_width` 等）= **29 个** 传给 Anthropic 的工具（L83-452）；`src/tools/design.ts` 另有 6 处 `server.tool/registerTool` MCP 注册。
- 循环结构（L463-528）：`while (turn < maxTurns)`，每个 assistant 回合里的 `tool_use` 块用 `for ... await tool.execute(block.input)` **串行**执行，结果 `JSON.stringify(output, null, 2)` 全量塞进 `tool_result` 加回 `messages`，直到模型不再发工具调用或达到 `maxTurns`。`maxTurns` 是唯一的防死循环闸门，代码里没有重复动作签名检测、没有无进展早停、没有幂等保护。
- 单位与经验靠 system prompt 硬扛（L5-66）：system prompt 写死「坐标系：mil（密耳），1 mil = 0.0254 mm」「所有坐标单位为 mil」，并用 40 多行自然语言写 USB 差分 90Ω/6-8mil、晶振禁布区 50-100mil、电源线宽 ≥20mil 等经验。模型一旦把 mm 数值当 mil 传（或反过来），底层 `bridge.command` 直接照单执行，只有事后 `run_drc` 或肉眼截图才能发现。L58-61 用「移动元件前先了解当前位置」「批量操作时逐个执行，出错及时停止」这类自然语言恳求模型小心，约束强度远弱于代码硬校验。

对比我们的优势：我们全程用 **mm**（`originMm`、`partShiftMm` 键名直接带 `Mm` 后缀自说明单位），连线用 `实例.端口/信号` 声明式网络，针序/电压/电流/热耗/布局净空在 `validate_wiring_table` 里离线硬算，不靠模型记 40 行布线口诀，也不让模型逐根拉 `route_track`。这条路线对 Codex/GPT 更友好的判断，有上述源码反例支撑。

### 3.3 声明式路线（tscircuit / atopile）的代码级证据

- **tscircuit**：`[已读源码]` `tscircuit/tscircuit` `package.json`（version `0.0.3396`）提供 `tsci` CLI；官方专门有一个 `tscircuit/prompt-benchmarks` 仓库用于评测和改进「生成电路代码的系统提示词」，含 Code Runner（TSX 转译、沙箱执行、渲染）、AI Integration（OpenAI 补全与错误纠正）、type-checking 工具。
  - 声明式连接语法（`lib/prompt-templates/create-circuit-board1.ts` L12-34, L60-82）：`<board width="10mm" height="10mm" />`、`<chip footprint="soic8" name="U1" pinLabels={{1:"VCC",...}} />`、`<trace from=".U1 .D3" to="net.VCC" />`——连线两端用 **CSS 选择器引用元件位号和引脚/网络名**，而不是手写铜线两端坐标。Prompt 里同时内联可用 `footprint` 字符串白名单（`0402/0603/soic8...`，L36-55）和规则 "If you are not told explicitly that an import exists, do not import it."（L93），这就是「防止幻觉封装和不存在库组件」的直接代码证据。
  - 渲染闭环（`lib/utils/evaluate-tscircuit-code.ts` L3-13）：用 `CircuitRunner.execute(...)` + `renderUntilSettled()` 执行并跑到收敛，异常被捕获返回 `{ success: false, error }` 回给 AI 纠错。
  - 局限：模型仍是在写 TSX 代码字符串（自由代码语法，错了就是编译错误），且默认 `pcbX/pcbY` 不给就默认 `0`（模板 L62 明确写默认 `0`），不给坐标时元件会叠在原点——这恰好解释了为什么声明式 DSL 如果缺少服务端默认布局与叠件检查，模型图省事全用默认坐标就会叠板。我们的 `slots/blocks` 有槽位默认排布和 `INSTANCE_BOX_OVERLAP` 布局检查，正好补这个洞。
- **atopile**：`[已读源码]` `pyproject.toml` 依赖 `antlr4-python3-runtime==4.13.2`（自定义 `.ato` 语言的 ANTLR 语法解析）和 `atopile-easyeda2kicad>=0.9.7`（器件库到 KiCad 封装链路），CLI 构建入口 `src/atopile/cli/build.py`；编译到 KiCad 板后，`src/faebryk/libs/kicad/drc.py` L13-32 调 `kicad-cli pcb drc --format json --severity_all` 并用 `C_kicad_drc_report_file.loads(out)` 解析强类型报告。说明即便是专门做硬件 DSL 的团队，也是「DSL 编译器管电气/语法，KiCad 引擎与 CLI 管物理落地与 DRC」，没有任何一家让 LLM 直接保证物理正确性。

### 3.4 典型失败模式 → 根因 → 代码佐证的治理 → 本仓库落点

| 典型失败 | 真实案例中的证据 | 根因 | 已被代码验证的治理 | `carrier-mcp` 落点 |
|---|---|---|---|---|
| 幻觉器件封装 / 编造脚序 / 编不存在模块 | PCBWorld `engine-free` Parse-fail 最高 10%；tscircuit prompt 专门列 footprint 白名单并禁止编 import；jlceda-mcp 靠 prompt 喊规则 | 模型凭训练记忆猜料号和脚位 | 固定包货架 + 脚序/针序未核实硬拦截 + 错误里给 `options` 白名单 | 保留 `list_slot_packs`/`list_block_packs` + `validate_wiring_table` 的 `issues[].options`；修 `plan` schema 丢类型问题 |
| 单位混乱 / 坐标出界 / 默认原点叠件 | jlceda-mcp 全链路 mil 靠提示词提醒；tscircuit `pcbX/pcbY` 默认 0 叠原点；`boundary_validator.py` 越界预检 | 单位无类型区分、无生成前几何校验 | 键名/类型自带单位（`Mm`）+ 边界预检 + `suggested_position` | 继续用 `originMm`/`partShiftMm`；`additionalProperties:false` 前先补齐 handler 实际支持的参数；布局警告前置处理 |
| 改一处坏另一处 / 整份重写引入新错 | 开环 `plan-and-execute` CP 0.19 vs `interactive` 0.65（PCBWorld 表 4） | 开环全量重生成缺乏局部差分与回归核对 | 只按 `issues[].path` 局部改 + 每次改完确定性 `validate` 重验 + 最终逐焊盘 `netVerification` | Skill 已规定「最多 3 轮、别整份重写」，需补「禁止 A→B→A 摆动」和错误签名判重 |
| 微调不收敛 / 空转死循环 | PCBWorld `feedback.py` L82-116 `rejection_streak`、`NO_EFFECT_PREFIX`；`llm.yaml` `early_stop_no_geometry_progress: 10` | 模型对同一无效动作反复重发，或换汤不换药 | 相同拒绝体合并计数 `(rejected ×N)` + `do NOT repeat`；无几何进展打 `[no effect]`；连续 10 步无进展早停 | Skill 加硬停止条件（签名连续 2 轮不变即停、总轮数≤3）；服务端可在返回里加 `issuesSignature`/`repeatCount`/`stopRetrying` 字段辅助 |
| 巨大 DRC / 全量目录 / 美化 JSON 塞爆上下文 | `kicad-mcp` `cli_drc.py` L105 原样回传全部 `violations`；`jlceda-mcp` `JSON.stringify(...,null,2)`；Codex 默认兜底 10KB 截断 | 把「机器全量存档」和「模型决策输入」混为一谈 | 聚类计数 + 截断明细 + 完整文件落盘（`kicad-mcp` 做了计数但没落盘裁剪，我们两件事都做） | `server.mjs` 紧凑序列化 + 6~8KB 内联预算 + `work/tool-results/*.json` 落盘 + `resultFile`；`list_*` 加 `ids`/`detail` 按需拉取 |
| 工具 schema 不可见导致模型瞎编参数 | KiCAD-MCP-Server `toolboxes.ts` L15-16 单一 `execute_tool` 失败自述 | 网关隐藏了真实工具的参数 schema | 真实注册显式工具（每个有自己的 schema） | 坚持 7 个显式命名工具；压缩 `run_eda_js` 使用场景；`plan` 补明确类型 |
| 部分成功后整体重试导致重复写入/重复建板 | KiCAD-MCP-Server `failure-as-error.ts` L16-24 刻意不给部分写入标 `isError` | 把「非幂等部分失败」误当成「零副作用失败」 | `isError` 只代表零副作用可安全重试；已落地工作单独计数报告 | `build_carrier_pcb` 返回 `stage` + `retryAdvice{safeToRetry,action,reason}`；超时先查工程/manifest，布线未完成用 `auto_route_pcb` 接续 |
| compact 后凭印象继续改板 | Codex `compact.rs` L436-488 摘要替换历史 | 会话历史被有损摘要替换 | 状态落盘 + 自包含参数 + 无记忆只读恢复查询 | 返回体固定携带 `planFile`/`projectPath`/`resultFile`；Skill 写「compact 后先读落盘 plan 与最新报告」 |

---

## 四、落到 `carrier-mcp` 的具体改造建议清单

### 4.0 现有契约盘点与兼容性前提（先读这一节再动手）

`[本仓库静态核查]` 当前契约现状（基于 2026-12-31 工作区快照）：

- **7 个工具**（`lib/tools.mjs` `TOOLS`）：`check_environment`、`list_slot_packs`、`list_block_packs`、`validate_wiring_table`、`build_carrier_pcb`、`auto_route_pcb`、`run_eda_js`。
- **3 个 prompts**（`server.mjs` L28 起）：`carrier-board-workflow`、`block-board-workflow`、`repair-wiring-errors`。
- **MCP resources**：元器件常识与 PCB 布线手册整本 URI（`lceda-carrier://guide/component-basics`、`lceda-carrier://guide/pcb-routing`）及分章 URI（`server.mjs` L19, L25, L132-145）。
- **`initialize.instructions`**：`SERVER_INSTRUCTIONS`（10,834B，`server.mjs` L122）。
- **当前 schema 与传输层事实**：
  1. 7 个 `inputSchema` 顶层都是 `{type:'object'}`，**没有一个设 `additionalProperties:false`**；除 `run_eda_js.required=['code']` 外均无 `required`。`plan` 在 validate 和 build 中都缺 `type`（会被 Codex 清洗成 `{}`）。7 个 `inputSchema` 字面块大小分别为 313 / 238 / 222 / 818 / 2,374 / 989 / 640 字节（均低于 5KB 压缩阈值）。7 个 `description` 合计约 7,079B（`validate` 2,208B、`build` 1,930B、`list_block_packs` 1,100B 为最长的三个）。
  2. **`server.mjs` L167 是白名单映射**：`TOOLS.map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema }))`。这意味着**只在 `lib/tools.mjs` 里给工具加 `annotations` 或 `outputSchema` 是传不出去的**，必须同步改 `server.mjs` L167 把这两个键映射进去。
  3. `server.mjs` L120 声明 `tools:{ listChanged:false }`——和「7 工具常驻不增删」完全一致，保持不变。
  4. `server.mjs` L180 统一 `JSON.stringify(out, null, 2)`，无 `structuredContent`、无 `image`、无截断/落盘逻辑。
  5. `validate_wiring_table` 已有 `includeIr`（默认 `false`）和结构化 `issues`（`path/code/options/hint`）；`build_carrier_pcb` 返回 `selfCheck`、`nextSteps`，验收硬门为 `stage==="done" && ok===true && netVerification.ok===true && autoRouting.success===true && verification.ok===true`；`auto_route_pcb` 有 `verifyPcb`/`autoBridgeVias`（默认 `false`）。
  6. 仓库根无 `AGENTS.md`，有 28KB `AGENT-PROMPT.md`；Skill 位于仓库外的 `D:\扩展板\skills\lceda-carrier\SKILL.md`（不在 Codex 默认扫描的 `.agents/skills` 目录内，需要安装/链接到 `~/.agents/skills/` 或项目 `.agents/skills/` 才能被 Codex 自动发现）。

下面五层建议按优先级排序。标注说明：**【内部实现】** 对调用方契约零变化；**【兼容扩展】** 只加可选参数或可选返回字段、原有字段名与语义不变；**【文案同步】** 需同步 Skill/3 个 prompts/工具描述中的表述但工具契约不变。所有建议均不改动 7 个工具名、3 个 prompt 名和 resources URI。

### 4.1 第一层：MCP `inputSchema` 与 `annotations` 兼容设计

#### 建议 1.1：修 `plan` 类型缺失与嵌套约束（最高优先级，改动小收益大）【兼容扩展】

- **问题依据**：`plan` 目前 `{ description: ... }` 无 `type`，被 Codex `sanitize_json_schema`（`json_schema.rs` L236-238）连同 `description` 一起抹成 `{}`。
- **改法**：给两个工具的 `plan` 写成显式联合类型，任选其一（两者都在 Codex `JsonSchema` 白名单内：`JsonSchemaType::Multiple` 与 `any_of`，`types.rs` L28-33, L80-81）：

```json
"plan": {
  "anyOf": [ { "type": "object" }, { "type": "string" } ],
  "description": "接线表 IR 对象，或 plan JSON 字符串/文件路径。含 slots/blocks/nets/originMm；详见 validate 返回的 ir 或 examples。"
}
```

  `anyOf` 写法最稳，因为 `has_composition_keyword` 会让清洗器原样保留父级 `description` 并分别清洗两个子分支。若服务端还支持「直接传文件路径字符串」，把这点写在 `description` 里即可（字符串类型不变，服务端继续按路径读取）。
- 把 `plan`（或 handler 实际强制要求的字段）加进 `required`：`validate_wiring_table` 若业务上 `plan` 必填（建议核对 handler 是否支持无 plan 的其他调用方式），则 `required:["plan"]`；若存在无 `plan` 的合法调用，则保持非必填并在描述里写清条件，**不要为凑 strict 乱加必填**。
- `run_eda_js.args` 目前 `{type:'object'}` 无 `properties`：Codex 会自动补 `properties:{}`（`mcp_tool.rs` L47-54），但其他严格校验器（或 `additionalProperties:false`）可能报错，建议显式补 `properties:{}` 和 `additionalProperties:true`（允许脚本参数透传）。

#### 建议 1.2：谨慎加顶层 `additionalProperties:false`，先补全 handler 实际读取的参数【兼容扩展，但有前置核查】

- Codex 内置工具（`exec_command`、`view_image`、`update_plan`）清一色 `strict:false` + `additionalProperties:false` + 最小 `required`，证明这是模型最熟悉的形态。
- **前置红线**：`build_carrier_pcb` 的 `inputSchema` 字面块有 2,374B，而 `tools.mjs` 描述里提到的新参数（例如并行开发中新加的 `verifyPcb`/`autoBridgeVias`/`allowUnverifiedPinout`/派生区块 `partShiftMm`/`omitGroups`/`blockPacksDirs` 等）必须逐一与 `handler(args)` 里实际解构/读取的键核对。凡是 handler 会读的键但 `properties` 漏写的，先补进 `properties`；全部补齐后，再给 7 个工具的**顶层**加 `additionalProperties:false`。
- `options` 这类开放选项包若 handler 支持透传未知开关，可不给 `options` 加 `additionalProperties:false`（或在描述里列出全部支持键但顶层封死）；避免封死一个还没写进 schema 的常用开关把老用户挡住。
- 嵌套对象（如 slot/block 实例项）补 `type:"object"`、`properties` 和关键 `required`（例如实例的 `pack` 或 `id`），减少模型写出缺半边结构的实例对象。

#### 建议 1.3：不要为 Codex 强推 `strict:true` 全 required 模式；但把默认值/范围写进 `description`【内部实现】

- 依据：Codex 对所有 MCP 工具固定发 `strict:false`（`responses_api.rs` L173）。如果强行把所有可选参数（如 `allowUnverifiedPinout`、`includeIr`、`includeImage`、`options` 等 20 个键）塞进 `required` 再配 nullable 类型，模型每次调用都要被迫填一大串 `null`，既浪费 token 又容易把某个默认该 `false` 的开关误填成非 null 值或漏填报错。
- 同时删掉对 `inputSchema.default`、`minimum`、`maximum` 的心理依赖：Codex 强类型 `JsonSchema` 不保留它们（`types.rs` L49-90）。例如 `autoBridgeVias` 的默认 `false`、`partShiftMm` 单轴 `≤20mm`，直接写在对应字段 `description` 里，并由服务端代码真正执行默认值和上限校验。

#### 建议 1.4：补 `annotations`（先改 `server.mjs` 映射）+ 工具描述精简与关键词【兼容扩展】

- 先改 `server.mjs` L167：

```javascript
tools: TOOLS.map((t) => ({
  name: t.name,
  description: t.description,
  inputSchema: t.inputSchema,
  ...(t.annotations ? { annotations: t.annotations } : {}),
  ...(t.outputSchema ? { outputSchema: t.outputSchema } : {})
}))
```

- `annotations` 建议值（依据 MCP 官方 `schema.ts` `ToolAnnotations` 默认值：未标时客户端按 `readOnlyHint=false`、`destructiveHint=true`、`idempotentHint=false`、`openWorldHint=true` 理解 `[官方规范]`；以及 Codex `readOnlyHint` 触发并行调用 `handlers/mcp.rs` L195-207）：

| 工具 | `readOnlyHint` | `destructiveHint` | `idempotentHint` | `openWorldHint` | 说明 |
|---|---|---|---|---|---|
| `list_slot_packs` / `list_block_packs` | `true` | `false` | `true` | `false` | 纯读本地货架 JSON，并行绝对安全 |
| `validate_wiring_table` | 先核实再定 | `false` | `true` | `false` | 若内部纯本地离线计算（不写共享会话/临时同名文件）就标 `true`；若会连嘉立创 EDA 桥或共享进程，标 `false` 更稳 |
| `check_environment` | 先核实再定 | `false` | `true` | `true` | 若只探测路径/进程版本可标 `true`；若会启动/连接共享 EDA 会话则标 `false` |
| `build_carrier_pcb` / `auto_route_pcb` | `false` | `false` | `false` | `false` | 明确告诉客户端和 Codex：非只读、不可安全并发重放；`destructiveHint:false` 是因为它们新建独立工程/覆盖自己生成的目标，不破坏用户既有工程（若会覆盖同名已有目标，可保留默认 true 让客户端多一次审批） |
| `run_eda_js` | `false` | `true` | `false` | `true` | 可执行任意 EDA JS，明确标危险与不可幂等 |

- **工具描述 SEO 与瘦身**：每个工具 `description` 第一句改成「英文短语 + 中文短语 + 一句话用途 + 何时不要用」，例如 `validate_wiring_table` 首句：`Validate wiring table (接线表/连线表 plan JSON) offline before PCB build.`。把动辄两三千字节的设计哲学段落移到 `AGENTS.md`/Skill/resources，描述正文控制在 500~900B 内，聚焦：必填/常用参数示例、返回关键布尔与 `issues` 字段、失败下一步、`allowUnverifiedPinout` 用户同意红线。7 个工具全量 description 从 7KB 压到 4KB 左右，能降低每次请求的固定开销，并提高 `tool_search` 命中率。
- **兼容性**：新增 `annotations`、补 `properties`/`required`（仅限 handler 本就强制的字段）和 `anyOf` 类型说明对现有合法调用完全透明；Skill 的 7 工具后缀识别、3 个 prompts 名称和 resources URI 均无需改动。只需确认 prompts 文案里没有教模型传未声明的顶层多余参数。

### 4.2 第二层：返回值大小控制、紧凑序列化与文件落盘【内部实现 + 兼容扩展】

- **依据**：Codex 默认兜底 `truncation_policy` 10,000B（`openai_models.rs` L1371）× 1.2 序列化余量，超限直接掐中间且**不落盘**；`kicad-mcp` 原样回传全量 `violations` 是已核实的反面教材（`cli_drc.py` L105）。

具体四步改法：

1. **统一紧凑序列化（改 `server.mjs` L180）**：默认 `JSON.stringify(out)`（去掉 `null, 2` 缩进）。立即省掉大量换行与空格，模型解析 JSON 完全不受影响。对极少数确实需要给人眼直接读的场景，由工具自己决定返回带格式的字符串，不在传输层统一 pretty-print。
2. **统一出口包装器（在 `server.mjs` `tools/call` 或各工具 handler 出口加一层 `packToolResult(toolName, out)`）**：
   - 设定内联文本软预算 **6,000~8,000 字节**（远低于 10KB 截断线，给 `Wall time:` 头和后续合并留足空间）。
   - 超预算时：把**完整原始 `out`** 写入 `work/tool-results/<tool>-<YYYYMMDD-HHMMSS>-<短hash>.json`（目录自动 `mkdirSync(...,{recursive:true})`），返回精简 JSON：

```json
{
  "ok": false,
  "summary": "validation failed: 37 issues (12 unique codes)",
  "counts": { "issues": 37, "warnings": 4 },
  "topIssues": [ { "path": "nets.5", "code": "...", "hint": "...", "options": ["..."] } ],
  "truncated": true,
  "inlineCount": 10,
  "resultFile": "D:/.../work/tool-results/validate_wiring_table-20261231-xxx.json",
  "nextSteps": "Fix issues by path (first 10 shown); full issues in resultFile."
}
```

   - **验收布尔路径绝不动**：如果精简的是 `build_carrier_pcb` / `auto_route_pcb` 的返回，现有的 `ok`、`stage`、`netVerification.ok`（以及 `mismatches` 可变成 `mismatchesCount` + 前 5 条 `mismatchesSample` 吗？——**注意兼容性陷阱**：`lib/tools.mjs` 描述和 Skill 目前要求核对 `netVerification` 及 `mismatches 为空`，若 Skill 只检查 `netVerification.ok===true` 布尔，则把 `mismatches` 截成前几条 sample 不影响 `ok` 判断；但如果外部脚本直接读 `out.netVerification.mismatches.length` 判断真假，把 `mismatches` 截短会让脚本误判通过！**安全做法**：`mismatches` 非空时不要把数组截短后仍放在原键名下冒充全量；而是保留完整 `mismatches`（通常失败时也就几条到几十条），只在超 8KB 时把整个 `netVerification` 完整对象落盘到 `resultFile`，内联放 `{ok, count, sample}` 并保留顶层 `netVerification.ok` 原布尔值——把 `netVerification` 做成 `{ ...原字段保留布尔, mismatches: 前10条, mismatchesTotal: 原长度, fullReportFile }` 并确保顶层 `netVerification.ok` 不变，这样布尔判断链 100% 兼容，且绝不会把非空误判为空因为 `ok:false` 不变）。同理 `autoRouting.success`、`verification.ok` 和 `selfCheck` 关键布尔原样保留。
3. **`list_slot_packs` / `list_block_packs` 分页与详情参数**【兼容扩展】：增加可选参数 `ids?: string[]`（按包 id 精确查）、`detail?: "summary" | "full"`（默认 `"summary"`）。`summary` 模式每个包只返回 `id, name, version, verifiedLevel, 端口/卡槽数量摘要, ports 或 pins 名称清单, 一句话用途`；`designGuide` 全文、`thermalModel`、`partShiftMm` 细节等放在 `detail:"full"` 或 `ids:["lm2596-5v-buck-charger"]` 时返回。工具 `description` 写明两步用法：「先 summary 挑包，再 `ids:[选中的id]` 拉单包完整 `designGuide`」。这样默认列表控制在 3~5KB，选包后单次拉 1~2 个包的完整 guide 也只有几 KB，永不触发截断。原 `detail:"full"` 可完整还原旧返回体，老客户端需要全量时传 `detail:"full"` 即可。
4. **不要加 `structuredContent` 或 `outputSchema` 来替代 text**：
   - `outputSchema` 在 Codex 里 `#[serde(skip)]` 不发给模型（`responses_api.rs` L43-44）。
   - `structuredContent` 一旦非空，在 Codex 默认 `PreferStructured` 下会让模型只收到 `structuredContent` 的 JSON 字符串，丢掉 `content` 里的文本说明和**所有图片块**（`models.rs` L2576-2581 + 官方快照实证）；且 MCP 官方规范也要求加 `structuredContent` 时 SHOULD 同时保留 text JSON 以兼容旧客户端（`tools.mdx` L298-300）。保持单一 `text`（紧凑 JSON）+ 按需 `image` 块是最稳方案。

**与 3 个 prompts 和 Skill 的兼容性**：现有 3 个 prompts 和 `SKILL.md` 都依赖 `issues` 的 `path/code/options/hint` 字段名和验收布尔。只要内联未超预算时返回字段与现在完全一致（仅空白缩进变紧凑），超预算时保留 `issues` 键名放前 10~20 条并额外给 `issuesTotal` + `resultFile`，模型和 Skill 的读取逻辑都不用改。建议顺手在 `repair-wiring-errors` prompt 文案和 Skill 里补一句「若返回 `truncated:true`，完整 `issues` 见 `resultFile`，可用只读文件工具查看」。

### 4.3 第三层：MCP 图片 block 喂视觉大脑（且兼容非视觉客户端）【兼容扩展】

- **依据**：Codex 原生支持 MCP `type:"image"` 转 `InputImage`（`mcp_content.rs`）；非视觉模型自动降级为提示文本不报错（`mcp_tool_call.rs` L1250-1253）；不带 `structuredContent` 时图片不会被吞；Codex 也支持用 `view_image` 按本地路径读图（`view_image_spec.rs`）。

具体改法：

1. `build_carrier_pcb`（可选同步到 `auto_route_pcb`）新增可选布尔参数 `includeImage`（默认 `false`，写进 `properties` 并写进 `description`：「默认 false；需要视觉检查丝印/布局时传 true，返回截图 PNG image block」）。默认 false 的理由：每次建板都自动附 base64 截图（几十到几百 KB）会在后续每一轮请求里反复占用历史带宽，compact 前越滚越大。
2. `lib/tools.mjs` 的 handler 不直接破坏原有返回结构：当 `includeImage===true` 且已有截图文件（返回里的 `screenshotPath`）时，在内部返回对象上附加一个非业务字段（如 `__imageFile: screenshotPath`），由 `server.mjs` 的 `packToolResult` 统一消费并 `delete` 掉该内部字段后再序列化 text JSON，避免泄漏内部标记。
3. `server.mjs` 组装返回：

```javascript
// 仅示意 server.mjs 内部组装逻辑（不含 structuredContent！）
const textPayload = { ...out }; // 内部 __imageFile 已剔除
const content = [{ type: 'text', text: JSON.stringify(textPayload) }];
if (imagePath && fs.existsSync(imagePath)) {
  content.push({
    type: 'image',
    data: fs.readFileSync(imagePath).toString('base64'),
    mimeType: 'image/png'
  });
}
sendResult(id, { content }, framed); // 不要加 structuredContent
```

4. 图片尺寸控制：截图如果是超大分辨率原图（例如 4K 全屏 EDA 窗口），base64 体积大且视觉 token 消耗高；建议截图阶段就生成专门给模型看的预览尺寸（宽 1200~1600px PNG 或 JPEG，`mimeType` 对应 `image/png`/`image/jpeg`），高清原图仍保留在磁盘路径上，需要看焊盘细节时让模型用 `view_image` 的 `detail:"original"` 看原图（`view_image_spec.rs` L24-28 原生支持 `"original"`）。
5. 在工具 `description` 与 Skill 里写清图片的定位：「图片用于复核丝印位置、接口朝向和明显叠件；最终验收仍以 `netVerification`/`verification` 布尔与 DRC 为准，看图不能替代网络核对」。非图片客户端或模型不支持视觉时，`screenshotPath` 文本字段始终在，用户或支持 shell 的 Codex 可自行查看。

**兼容性**：`includeImage` 为新增可选参数且默认 false，老调用方拿到的 content 结构与现在完全一样；不引入 `structuredContent`，不存在 `PreferStructured` 吞图问题。Skill 可补一句可选分支，不强制要求所有模型看图。

### 4.4 第四层：Codex 用户的 `AGENTS.md` 自动指引 + `instructions` 与 `check_environment` 三层兜底【文案同步 + 新增仓库文件】

核心原则：**不要把鸡蛋放在 `initialize.instructions` 一个篮子里**。Codex 源码证明它只进 `namespace_description`（`rmcp_client.rs` L1189），而在其他客户端它可能被忽略、截断或放进不同位置。可靠的做法是四层冗余、各司其职：

1. **仓库根新增精简 `AGENTS.md`（建议 2~4KB，上限不超过 8KB）**（本轮只建议，不创建文件）：
   - 内容结构（面向在 `carrier-mcp` 目录或引入本工具的项目里工作的 Codex）：
     - 一句话定位 + 7 工具清单与标准调用顺序（`check_environment` → `list_*` → 写 `plan` → `validate_wiring_table` → `build_carrier_pcb` → 必要时 `auto_route_pcb`）。
     - 工具发现说明：MCP 工具可能显示为 `mcp__...__validate_wiring_table` 或命名空间形式，按 7 个后缀识别；不要绕过它们直接用 `run_eda_js` 拼整板。
     - 三条安全与验收硬红线：`allowUnverifiedPinout` 必须用户明确同意；验收五个布尔条件；`build_carrier_pcb` 非幂等禁止盲目重发。
     - 指向 Skill、MCP resources 分章 URI 和本目录 `DESIGN-RULES.md` 的按需读取指引，以及 compact 恢复协议（先读落盘 `plan.json` 与最近 `resultFile`）。
   - **关键诚实提醒**：Codex 只在「cwd 位于包含该 `AGENTS.md` 的目录树下（且不超出项目根）」时才自动读到它。用户用 Codex 给自己的产品画扩展板时，cwd 往往是用户自己的板子仓库，不是 `carrier-mcp` 安装目录。因此配套在 README/安装脚本里提供一段 **15~20 行、可直接追加到用户板子工程根 `AGENTS.md` 的模板片段**（或一键 `npx` 初始化命令把片段写入用户项目 `AGENTS.md`）。这才是「Codex 用户自动获得指引」真正落地的路径。
2. **`SERVER_INSTRUCTIONS` 瘦身并调整顺序（`server.mjs` L12-26）**：
   - 从 10,834B 精简到 **≤2,500B**：把「安全红线（`allowUnverifiedPinout` 须用户同意、大电流线不进卡槽）」和「验收诚实五布尔」提到**数组最前面第 1~2 段**，把 10KB 的 `CORE_COMPONENT_RULES`/`CORE_ROUTING_RULES` 全文拼接从 `instructions` 里拿掉，改成一句话摘要 + 资源 URI（`lceda-carrier://guide/component-basics` 等）+「先调 `check_environment` 获取流程与规则卡」。
   - 依据：防 agent plugin 场景 1,000B 命名空间描述截断（`handlers/mcp.rs` L59），也避免 10.8KB 文本塞进每个命名空间元数据里稀释注意力。对 `instructions` 内容做摘要属于文案调整，不破坏任何协议契约；但要把从 `instructions` 移除的常识铁律确认仍在 resources、Skill 和 `validate` 的结构化警告里能拿到，不做信息净损失。
3. **在 `check_environment` 返回值里附一份 ≤1.5KB 的 `agentGuide`（最可靠的「主动推送」通道）**【兼容扩展】：
   - `check_environment` 是现有 6 步标准流程的第 1 步，几乎所有按 Skill/指引工作的模型都会先调它。工具返回的 text JSON 是**必然原样进入模型上下文**的（只有超长才会被截断，1.5KB 完全安全）。
   - 在返回对象里加一个固定字段 `agentGuide`（字符串数组或短字符串）：放 8~10 条最短流程指令（包括上述三条红线、validate 最多 3 轮且同签名 2 次即停、build 超时不盲重先查落盘、compact 后先读 `planFile`/`resultFile`、resources 整本 URI）。
   - 这一改动对 `check_environment` 原有环境检查字段完全无影响（纯新增字段），却保证了即使客户端完全忽略 `instructions`、用户没装 Skill、工作目录里没有 `AGENTS.md`，模型在第 1 步也能拿到完整安全契约。
4. **让 Codex 能自动发现我们的 Skill**：当前 Skill 在 `D:\扩展板\skills\lceda-carrier\SKILL.md`，不在 Codex 默认根里。提供安装说明（或安装命令）将其复制/链接到用户级 `~/.agents/skills/lceda-carrier/SKILL.md` 或项目级 `<项目根>/.agents/skills/lceda-carrier/SKILL.md`（依据 `host_roots.rs` L162 和 L244-249）。同时把 `SKILL.md` frontmatter 的 `description` 保持信息密度高（含「嘉立创EDA」「接线表」「扩展板」「carrier-mcp」关键词），以防 Codex 开启 `omit_descriptions` 或按描述匹配时识别不出。

### 4.5 第五层：Skill 防死循环与幂等约束（服务端给抓手，提示词写死规矩）

- **依据**：
  - PCBWorld `feedback.py` 与 H.1：相同拒绝体合并为 `(rejected ×N)` 并提示 `do NOT repeat`；被接受但没产生几何进展的动作打 `[no effect]` 并回溯标记前置 `start_route`；`configs/llm.yaml` 用 `early_stop_no_geometry_progress: 10` 做无进展早停。
  - KiCAD-MCP-Server `failure-as-error.ts`：非幂等/部分写入绝不能给模型「什么都没发生，放心整体重试」的错觉。
  - jlceda-mcp `agent.ts`：只靠 `maxTurns` 兜底，循环内无重复检测，容易一路撞满轮次。

建议服务端提供轻量确定性字段（模型看布尔和枚举比每次自己算哈希更可靠），同时在 Skill、3 个 prompts（尤其 `repair-wiring-errors`）和精简 `AGENTS.md` 里同步同一套规则：

#### （1）`validate_wiring_table`：错误签名判重与最小修改【兼容扩展 + 文案同步】

- 服务端单次进程内用一个极小的内存状态（或纯函数比对本次与上次调用）：对 `issues` 计算规范化签名 `issuesSignature`（例如把 `code + ':' + path` 排序后做短 SHA-1），并统计同一 `plan` 连续出现的次数，返回：
  - `issuesSignature: string`
  - `repeatCount: number`（本次与上一次校验的错误签名完全相同时递增，不同则归 1）
  - `stopRetrying: boolean`（规则：`!ok && repeatCount >= 2` 时为 `true`）
- 返回新增字段是纯增量，原有 `issues` 数组和字段原样保留。Skill 里对应写死：
  - 「若 `ok:false`，只修改 `issues[].path` 指定的字段，禁止整份推翻重写，禁止把上次已否决的值改回去（A→B→A 摆动）。」
  - 「当返回 `stopRetrying:true`，或自行比对发现与上一轮 `issues` 的 `(path,code)` 集合完全相同时，立即停止重试，向用户列出未解问题的 `hint`/`options` 请用户拍板；总 validate 修复轮次上限仍为 3 轮。」
  - 「`plan` 字符串或对象本身未做任何改动时，禁止重调 `validate_wiring_table` 期待不同结果。」
- 服务端单进程缓存上次签名只是辅助（Codex 重启 MCP 后清零也没关系，Skill 规则本身就能独立工作），不必为此引入复杂的磁盘数据库。

#### （2）`build_carrier_pcb` 与 `auto_route_pcb`：非幂等与部分完成恢复【兼容扩展 + 文案同步】

- `build_carrier_pcb` 每次新建工程、分钟级耗时、非幂等。所有返回（含异常 `catch` 分支）统一附带确定性生成的 `retryAdvice` 对象：

```json
"retryAdvice": {
  "safeToRetrySameArgs": false,
  "nextAction": "inspect_existing_project | run_auto_route | revalidate_plan | ask_user | none",
  "reason": "Board project already created at <projectPath>; re-running build creates a duplicate project."
}
```

  服务端按当前 `stage` 决定 `nextAction`：
  - 在校验/参数准备阶段就失败（`stage` 显示尚未创建 EDA 工程）：`revalidate_plan`，`safeToRetrySameArgs:false`（先改 plan）。
  - 工程已建、布线或后续验收未过（`projectPath` 已存在）：`nextAction:"run_auto_route"` 或 `"ask_user"`，`safeToRetrySameArgs:false`，并保留 `projectPath`、`planFile`、`manifestPath`。
  - 只有明确属于环境瞬断且确认零工程产物落盘时，才允许 `safeToRetrySameArgs:true`（默认一律 false 最保守）。
- 针对 MCP 超时/断连导致客户端连返回体都没收到的情况，Skill 和 `AGENTS.md` 写死恢复步骤：
  1. 超时或 RPC 错误后**禁止立即重发 `build_carrier_pcb`**；
  2. 先检查本地约定输出目录/`plan` 关联的落盘 manifest/工程目录（可用只读 shell 列目录），或调只读的 `check_environment` / 只读查询确认 EDA 里是否已存在刚建的工程；
  3. 若工程已建，只在需要布线/复核时对该工程调 `auto_route_pcb`，绝不再跑一遍 `build_carrier_pcb`。
- `auto_route_pcb` 防连跑规则（写进工具 description + Skill）：「若布局 `originMm`/`rotation`、线宽或 `autoBridgeVias` 等输入参数与上一次调用相比没有任何变化，禁止再次调用 `auto_route_pcb`（确定性引擎同参重跑大概率结果相同）。布线未收敛最多调整参数重试 2 次，仍不通则停止并向用户列出未布通网络与人工布线建议。」

#### （3）布局微调与 `run_eda_js` 逃生口护栏【文案同步】

- 布局微调上限写死：用 `originMm` 处理 `layoutChecks` 警告最多 **2 轮**；每次只挪报错实例并复查邻件；严禁为了消 `PORT_FRONT_BLOCKED`（端口前方遮挡）把接口往板内缩而制造 `PORT_EDGE_SETBACK`（接口缩在板内）——若空间确实不够，停下来向用户报告板框尺寸/接口数量冲突让用户选方案，不无限震荡挪位。
- `allowUnverifiedPinout:true` 保持现有最高安全门：模型绝不得自行把它从 false 改成 true 来「通过校验」；必须由模型停下向用户说明未核实风险，用户明确回复同意后才可传入。
- `run_eda_js`：在工具 description 开头加醒目标注 `Escape hatch only (last resort). Do NOT use for standard carrier board build or wiring.`（英文短句确保 `tool_search` 和模型第一眼看到）。Skill 里规定：仅用于标准工具无法表达的只读诊断或一次性收尾；调用前先记录当前工程状态/确保有备份，单次脚本内自包含完成读取-修改-校验；脚本执行报错时不得用同一脚本体原样重发超过 1 次（第 2 次仍错必须停下向用户报告）。

#### （4）同步清单与兼容性矩阵

所有文案改动必须**四处同步**（只改一处会导致不同入口的模型行为分裂）：`SKILL.md`、`server.mjs` 的 `PROMPTS`（至少 `carrier-board-workflow`、`block-board-workflow`、`repair-wiring-errors` 三个正文里涉及重试次数/超时重发的地方）、精简后的 `SERVER_INSTRUCTIONS`、以及拟新增的 `AGENTS.md` 片段。

| 改造项 | 7 工具名是否变 | 原有必填/可选参数是否变 | 原有返回关键字段是否变 | 3 个 prompts 名称与契约 | MCP resources URI | `instructions` |
|---|---|---|---|---|---|---|
| 1. `plan` 改 `anyOf` 类型 + 补 description | 不变 | 类型表达更明确（原本就接受对象/字符串），兼容 | 不变 | 不变 | 不变 | 不变 |
| 2. 补全 properties 后加顶层 `additionalProperties:false` | 不变 | 多传未声明废参数会被拒（前置核对 handler 后无合法参数受损） | 不变 | 检查 prompt 示例不含未声明参数即可 | 不变 | 不变 |
| 3. 加 `annotations`（先改 `server.mjs` 映射） | 不变 | 不变 | 不变（协议层多一个可选字段） | 不变 | 不变 | 不变 |
| 4. 紧凑 JSON + 超 6~8KB 落盘摘要 | 不变 | 不变 | 布尔与 `ok` 路径不变；超大数组在原键名前 N 条或加 `*Total`/`resultFile`（按 4.2 安全规则设计） | 文案补一句 `resultFile` 即可 | 不变 | 不变 |
| 5. `list_*` 增加 `ids`/`detail`（默认 summary） | 不变 | 只加可选参数 | summary 精简长字段；传 `detail:"full"` 还原旧全量（需确认现有 Skill 是否默认读取列表里的 `designGuide` 全文，若 Skill 依赖默认全量，则把默认设为 summary 的同时同步改 Skill 先 summary 后 `ids` 拉取） | 文案同步两步查包法 | 不变 | 不变 |
| 6. `includeImage`（默认 false）返回 `image` block | 不变 | 只加可选参数 | 默认完全不变；开启时多一个 image 块，text JSON 原样 | 不变或加一句可选说明 | 不变 | 不变 |
| 7. 精简 `instructions` + `check_environment.agentGuide` | 不变 | 不变 | 只加可选 `agentGuide` 字段 | 内容保持一致（铁律不丢） | URI 原样保留 | 内容瘦身重排（协议字段不变） |
| 8. 错误签名/`retryAdvice` + Skill 停止规则 | 不变 | 不变 | 只加 `issuesSignature`/`repeatCount`/`stopRetrying`/`retryAdvice` 可选字段 | 3 个 prompt 正文的「最多 3 轮」补充「同错 2 次即停、超时不盲重」 | 不变 | 同步精简版红线 |

**建议落地顺序**：先做 `1`（修 `plan` 类型）+ `4` 的紧凑序列化与落盘 + `3`（annotations 与 `server.mjs` 映射），这三项纯服务端、零文案分裂风险；接着做 `7` 的 `check_environment.agentGuide` 和 `SERVER_INSTRUCTIONS` 瘦身重排；最后一次性同步 `AGENTS.md`、Skill 与 3 个 prompts 的防死循环/非幂等文案，并做一轮不连接 EDA 的 `validate_wiring_table` 契约回归（验证 7 个工具 `tools/list` schema 经 Codex `sanitize_json_schema` 同类规则处理后 `plan` 仍保留类型和描述）。

---

## 附录：源码与资料索引（便于复查）

### A. OpenAI Codex（`openai/codex`，Apache-2.0，commit `cfbdbdcc4a6308425c91e70d30fca332f1bdd530`）

- 工具命名清洗与 128 字符上限：`codex-rs/codex-mcp/src/tools.rs`（`normalize_tools_for_model_with_prefix` L164-293，`MAX_TOOL_NAME_LENGTH` L305）
- MCP `ToolInfo` 与 `namespace_description` 来源：`codex-rs/codex-mcp/src/rmcp_client.rs`（`regular_mcp_tool_info_from_listed_tool` L1177-1196，`list_tools_for_client_uncached` L951-1005）
- 工具列表通知刷新与 exposure：`codex-rs/codex-mcp/src/connection_manager.rs`（`refresh_notified_catalog` L309-335，`prepare_tools_for_model` L358-385）
- MCP 工具解析、补 `properties`、schema 预算入口：`codex-rs/tools/src/mcp_tool.rs`（`parse_mcp_tool` L10-14，`MAX_MCP_TOOL_DESCRIPTION_BYTES` L8，L37-74）
- Responses 工具声明与 `strict:false`：`codex-rs/tools/src/responses_api.rs`（`ResponsesApiNamespace` L59-63，`mcp_tool_to_responses_api_tool` L121-134，`tool_definition_to_responses_api_tool` L169-178，`output_schema` 的 `#[serde(skip)]` L43-44）
- JSON Schema 清洗与强类型白名单：`codex-rs/tools/src/json_schema.rs`（`parse_external_tool_input_schema` L79-95，`validate_tool_input_schema` L116-142，`sanitize_json_schema` L159-259 尤其 L236-238）、`codex-rs/tools/src/json_schema/types.rs`（`JsonSchema` L49-90，`JsonSchemaType` L28-33）、`codex-rs/tools/src/json_schema/compaction.rs`（`DEFAULT_COMPACT_TOOL_SCHEMA_BYTES` L17）、测试 `codex-rs/tools/src/mcp_tool_tests.rs`
- 工具包装与 `tool_search` / 并行 / 命名空间描述：`codex-rs/core/src/tools/handlers/mcp.rs`（`supports_parallel_tool_calls` L195-207，`source_info` L229-235，`truncation_policy` L343-346，`create_tool_spec` L720-751，`MAX_*_NAMESPACE_DESCRIPTION_BYTES` L59-60，`build_mcp_search_text` L773-810）、`codex-rs/core/src/tools/spec_plan.rs`（`code_mode_only_strict_3p_tools`）
- 内置工具 spec 对照：`codex-rs/core/src/tools/handlers/shell_spec.rs`（`exec_command` L92-111）、`apply_patch_spec.rs`（Freeform Lark）、`plan_spec.rs`（`update_plan`）、`view_image_spec.rs`（`view_image` L16-48）
- MCP 输出内容映射与 `structuredContent` 吞图：`codex-rs/protocol/src/models/mcp_content.rs`（`McpContent`、`McpMedia`、`data_url()`、`from_mcp_content_block`）、`codex-rs/protocol/src/models.rs`（`McpOutputMode`、`as_function_call_output_payload` L2488-2600 尤其 L2576-2581）、`codex-rs/core/src/tools/context.rs`（`mcp_output_mode` L185-191，`McpToolOutput::response_payload` L278-325，`ExecCommandToolOutput` L590-685）、快照 `codex-rs/core/tests/suite/snapshots/all__suite__rmcp_client__mixed_mcp_output_structured_only.snap` 与 `..._with_media.snap`
- 截断常量与策略：`codex-rs/utils/output-truncation/src/lib.rs`（`format_truncated_text` L69-71，`truncate_mcp_tool_result` L99-179，混合截断保图片 L287 起及注释）、`codex-rs/utils/string/src/truncate.rs`、`codex-rs/protocol/src/protocol.rs`（`TruncationPolicy` L3968-4003）、`codex-rs/protocol/src/openai_models.rs`（`TruncationPolicyConfig::bytes(10_000)` L1371）、`codex-rs/utils/pty/src/lib.rs`（`DEFAULT_OUTPUT_BYTES_CAP` L39）、`codex-rs/core/src/mcp_tool_call.rs`（`MCP_TOOL_CALL_EVENT_MAX_BYTES` L152，不支持图片输入替换文本 L1250-1253，`is_error` 状态标记 L1314-1324）、`codex-rs/core/src/unified_exec/output.rs`
- `AGENTS.md`：`codex-rs/core/src/agents_md.rs`、`codex-rs/config/defaults.toml`（`project_doc_max_bytes = 32768` L9）
- Skills：`codex-rs/ext/skills/src/host_roots.rs`（`AGENTS_DIR_NAME` L28，各层根 L128-191，`.agents/skills` 祖先扫描 L193-300）、`codex-rs/ext/skills/src/catalog_prompt.rs`（阅读纪律 L17-29 与 L173-184）、`codex-rs/ext/skills/src/config.rs`（预算 L14-15）、`codex-rs/ext/skills/src/prompt_catalog/budget.rs`、`codex-rs/core/src/skills.rs`
- compact：`codex-rs/core/src/compact.rs`（`COMPACT_USER_MESSAGE_MAX_TOKENS` L71，截最老历史 L400-402，替换历史 L436-488，初始上下文重建 L99-135）、`codex-rs/prompts/templates/compact/prompt.md`
- MCP resources 工具：`codex-rs/core/src/tools/handlers/mcp_resource_spec.rs`（L40-143）

### B. 官方规范与外部项目

- OpenAI 官方 OpenAPI spec：`openai/openai-openapi` `openapi.yaml`（`Function` strict 默认 false 及子集说明 L58106-58121；`FunctionTool` L89235 起含 `defer_loading`、`output_schema`、`strict`；`ToolSearchOutputFunctionToolParam` L91119 起 `name` 长度 128 与字符集正则，且注明 strict 省略时 Responses 会在 schema 兼容时尝试 strict 并回退 non-strict）。
- MCP 官方规范 2025-06-18：`modelcontextprotocol/modelcontextprotocol` 仓库 `docs/specification/2025-06-18/server/tools.mdx`（`image` content L223-233，`structuredContent` SHOULD 同时带 text L296-307，Tool Execution Errors `isError:true` L393-397）与 `schema/2025-06-18/schema.ts`（`ToolAnnotationsSchema` 各 hint 默认值）。
- PCBWorld：论文 arXiv `https://arxiv.org/html/2607.05915v3`（表 1 六动作、§5.3 表 3、§5.4 表 4、附录 F 表 11 LLM 失败→DRC 桶映射、附录 H.1 LLM Wrapper 与表 12 回退策略、附录 L.1 表 25-27 token/时延、附录 M.1 prompt 占位符与 `history_length=2`）；源码 `LGAI-Research/PCBWorld`：`methods/llm_agent/wrappers/adapter.py`（`candidate_rows` L46-50，动作掩码 `action_mask_dict` L135-136，自适应 `max_steps` L174-190）、`feedback.py`（`NO_EFFECT_PREFIX` L29，`is_no_progress` L49-54，`update_rejection_streak` L82-95，`render_rejection_streak` L98-116）、`action_converter.py`（`_parse_action_text` L25-64，解析失败 fallback L111-149）、`memory.py`（`SimpleMemory.fetch` L65-107）、`configs/llm.yaml`（`action_target: free`、`state_format: sexpr`、`early_stop_no_geometry_progress: 10`）。注：论文 H.1 写明推理步间采用固定模板静态 system（含 `board_static` 以便 prefix caching）+ 动态 user（每步重生成观测、最近 `history_length=2` 轮动作历史、`rejected ×N` 拒绝槽），这也是附录 L.1 中 `System` 累计 token 数值较高但前缀可复用的原因。
- KiCAD-MCP-Server：`mixelpixx/KiCAD-MCP-Server`（MIT）`src/tools/toolboxes.ts`（L1-28 复盘注释、L35-42 控制工具与 CORE 集）、`src/tools/failure-as-error.ts`（L16-24 部分成功不标错原则、`APPLIED_WORK_FIELDS` L35-47、`reportsFailure` L66-80）、`src/tools/tool-response.ts`（`formatKicadResult` L18-30）、`docs/TOOL_INVENTORY.md`。
- kicad-mcp：`lamaalrajih/kicad-mcp`（MIT）`kicad_mcp/tools/drc_impl/cli_drc.py`（L48-106）、`kicad_mcp/utils/drc_history.py`（L43-91）、`kicad_mcp/utils/boundary_validator.py`（L25-80）。
- jlceda-mcp：`ErikaAlk/jlceda-mcp`（MIT）`src/agent.ts`（`SYSTEM_PROMPT` L5-66，`simple` 与工具表 L83-446，Anthropic 循环 L448-529）、`src/tools/design.ts`。
- 声明式路线：`tscircuit/tscircuit`（MIT，`package.json` `0.0.3396`）；`tscircuit/prompt-benchmarks`（README、`lib/prompt-templates/create-circuit-board1.ts` L12-95、`lib/utils/evaluate-tscircuit-code.ts` L1-25）；`atopile/atopile`（MIT，`pyproject.toml` 依赖，`src/atopile/cli/build.py`，`src/faebryk/libs/kicad/drc.py` L13-32）。

### C. 本仓库与 Skill 只读核查位置

- `D:\扩展板\carrier-mcp\server.mjs`：`SERVER_INSTRUCTIONS` L12-26（实测 10,834B）、`initialize` L117-124（`listChanged:false`、`instructions`）、`resources` L132-145、`prompts` L28-35 与 L147-163、`tools/list` L165-170、`tools/call` L172-188。
- `D:\扩展板\carrier-mcp\lib\tools.mjs`：`TOOLS` 7 个工具 `name/description/inputSchema/handler`。
- `D:\扩展板\skills\lceda-carrier\SKILL.md`：7 工具后缀识别、CLI 备选、resources URI、6 步流程与「validate 最多 3 轮」、独立隐藏会话、`allowUnverifiedPinout` 用户同意门、四重核对与「DRC 通过 ≠ 实物实测」红线。
- `D:\扩展板\carrier-mcp` 根目录：当前无 `AGENTS.md`，存在 `AGENT-PROMPT.md`（约 28KB，Codex 不自动加载）。
