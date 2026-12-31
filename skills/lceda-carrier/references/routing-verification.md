# PCB 布线、几何与四重核对细节（按需阅读分册）

本质判断：本册供布线后整改、验收失败排查时查阅。完整手册见包内 `ROUTING-GUIDE.md` 或 MCP 资源 `lceda-carrier://guide/pcb-routing/<分章>`（分章 3.2～5KB；其中数字总表分章 `checklist-numbers-sources` 为 14.5KB）。

## 一、电源与布线几何速记
- **回流环路**：5V 去路与 GND 回路近、短，回路面积越小干扰越小；电机/舵机大电流回流不穿过音频/麦克风/串口小信号地路径；信号不跨地平面分割。
- **线宽参考（1oz 铜）**：外层 3.6A 用 80mil（2.03mm）余量充足（IPC-2221 ΔT=10℃ 估算约 4.0A）；同宽内层只能过约 2A；精确核算用 Saturn PCB Toolkit。信号线常规 0.2～0.25mm，普通电源 0.4～0.64mm，2A 约 0.76mm，>2～3A 优先铺铜或开窗加锡。改动走线后必须重新铺铜并清孤岛。
- **多路电源分路**：多路 5V（`5V_ZERO`/`5V_K230`/`5V_ESP`/`5V_SERVO` 等）各自独立进板，正极板内绝不互并只共 GND；不同来源 3.3V 也分开。
- **2.54 排针几何**：焊盘宽约 1.65mm、中心距 2.54mm、针间铜隙约 0.89mm；80mil 线禁穿针间，垂直排针方向进出或绕排针端头。矩形焊盘按真实矩形边算净距（别用外接圆，会多算约 0.34mm）；圆端帽擦邻线时可从焊盘铜内沿出线方向退约 0.7mm 起笔（起点须留在焊盘铜内）。
- **美观车道图**：只用 0°/45°/90°，少段数少过孔；用八方向直线可见图+障碍物相切车道线，候选坐标去重间距约 0.5mm（别用 2.2mm 滤掉走廊）；上图前看渲染图防绕板外圈。
- **M3 安装孔**：3.2mm NPTH 非金属化孔（`metallization=false`、无网络）；孔心距相邻板边建议 **5.0mm**（最低 ≥3mm 防崩边）；代码硬查铜皮/过孔距孔心 **≥4.0mm**（线中心距孔心 ≥ `4.0 + w/2` mm，`M3_CLEARANCE`）。
- **嘉立创 EDA 接口坑**：网络名自动转大写，比对统一 `.toUpperCase()`；`PrimitiveLine.create` 会裁剪合并碰到的线，重铺前先实时查并删净旧线（ID 不盲信缓存）；线端点恰在过孔心会判点接触 `No Connection`（DRC 标记常在线中点），所有过孔建完后沿原线补严格落在原线与过孔盘内部的共线搭接子段清零，且不引入新间距违规。

## 二、四重核对与参数
四重缺一不可：
1. 原理图 Protel2 网表 vs PCB 逐脚网络名（统一大写，对应 `netVerification`）。
2. 纯铜皮几何并查集（不看网络名）：查跨网短路岛与同网断路孤岛。
3. 官方 DRC 到 passed 0：`pcb_Drc.check(true,false,true)` 与 `pcb_Drc.getDrcResult()`。
4. 丝印文字按坐标配对最近焊盘核对脚号与网络名（防 40P 上下排印反、防印 `5V` 实空接）。`verification` 只覆盖第 1～3 重加电源分路/M3 检查，第 4 重需人工看丝印。

工具参数与排障：
- `build_carrier_pcb` 默认 `verifyPcb:true`、`autoBridgeVias:true`；`auto_route_pcb` 两者默认 `false`（防只布部分网络时误报其余断路），布全板后可显式开启。
- `verification` 看 `ok`、`issues`/`issueCounts`（`code`、坐标、`hint`）与 `drcByType`：
  - `POWER_RAIL_SHORT` / `COPPER_SHORT`：短路红线，立即停手删改跨网铜线，绝不改网名掩盖。
  - `DRC_NO_CONNECTION` / `COPPER_OPEN`：看 `bridgedSegments` 后仍断处，对对应网络重跑 `auto_route_pcb` 或补共线重叠段。
  - `NETLIST_PIN_MISMATCH` / `NETLIST_READ_FAILED`：核脚号映射并 `importChanges`，或查网表读取错误详情。
  - `M3_CLEARANCE`：改道至线中心距孔心 ≥ `4.0+w/2` mm。
