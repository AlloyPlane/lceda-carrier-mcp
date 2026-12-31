# 连线意图核对（wiringChecks）速查

> 一句话说清：以前机器只会对照“连线表”画线和查线，连线表本身漏了一根，机器也跟着漏；现在多了一道“按电气常识查连线表”的关卡——模块有没有电、有没有共地、串口是不是 TX 对 TX、SDA 和 SCL 有没有接到一起。这关卡是程序规则，不调模型，秒级出结果。

## 一、它在返回值的哪里

`validate_wiring_table` 与 `build_carrier_pcb` 都带 `wiringChecks` 数组，每条长这样：

```json
{ "code": "POWER_NOT_CONNECTED", "severity": "error", "blocking": true,
  "message": "槽位 陀螺仪（MPU6050…）接了信号线，但电源脚一个都没接（陀螺仪.1(VCC)）…",
  "hint": "把电源脚接到对应电压网络（如 5V / 3V3）；若模块由自身 USB 或外部独立供电，就在连线表 nc 里显式写出这些电源脚表示已确认", "slotId": "陀螺仪" }
```

- `blocking:true` → 已经让 `ok` 变成 `false`，并且同一条也出现在 `issues` 里（带 `path`）。
- `blocking:false` → 只是提醒，不影响 `ok`，但汇报时要逐条说清楚。

## 二、检查码一览

**阻断级（默认严格模式，error）**

| code | 白话 | 怎么修 |
|---|---|---|
| `POWER_NOT_CONNECTED` | 模块接了信号线，却一条电源脚都没接——没电不会干活 | 补电源网络；模块自带 USB 供电就在 `nc` 里声明电源脚 |
| `GND_NOT_CONNECTED` | 接了信号线却没共地——电平没有参考点，通信供电都不稳 | 把该槽位 GND 脚接进 GND 网络 |
| `UART_TX_TX_CONNECTED` | 两个 TX 接在同一根线上 | 改成甲 TX→乙 RX、乙 TX→甲 RX 交叉 |
| `I2C_SDA_SCL_SHORTED` | SDA 和 SCL 被接到同一个网络 | 拆成两根线，各自命名 |
| `SPI_MISO_MOSI_SHORTED` | MISO 和 MOSI 接到同一个网络 | 拆成两根线 |
| `LOGIC_OVERVOLTAGE` | 3.3V 逻辑脚（如 ESP32 的 IO）接到了 5V 网络 | 加电平转换，或改接 3.3V；包里声明 `fiveVoltTolerant` 的脚不报 |
| `NC_PIN_CONNECTED` | 在 `nc` 里说“故意不接”，却又把它接进了网络 | 二选一：删 nc 或删接线 |
| `PACK_PINMAP_DATASHEET_MISMATCH` | 模块包脚表与包里登记的官方引脚表对不上 | 回头核针序：按照片/官方图修包的 `pinMap`，别改连线表迁就 |

**提醒级（warn，不阻断）**

| code | 白话 | 怎么处理 |
|---|---|---|
| `PIN_UNDECLARED_UNCONNECTED` | 功能脚（RST/TX/RX/EN…）空着，又没在 `nc` 里说明 | 确认是否故意不接：是就写进 `nc`，不是就补线 |
| `I2C_BUS_INCOMPLETE` | I2C 只接了 SDA 没接 SCL（或反过来） | 补另一根；确实不用 I2C 就两根都不接并声明 nc |

## 三、`nc` 怎么写（“故意不接”的显式声明）

- 顶层写法（推荐）：`"nc": ["主控.5V", "主控.3V3", "主控.RST"]`，引用格式与 `nets` 里的脚完全一致（`槽位.信号名` 或 `槽位.脚号`）。
- 槽位级写法（相对引用）：`slots: [{ id:"主控", pack:"…", nc:["RST","TX","RX"] }]`，省掉槽位名前缀。
- 同名信号多脚（如 ESP32 的 3V3 占两个脚）会一次覆盖全部同名脚。
- 写错引用会报 `UNKNOWN_NC_REF`（找不到那个脚）或 `INVALID_NC`（不是字符串/数组），这两条也是阻断。

不是 A 是 B：`nc` **不是**“忽略这个槽位”的开关，**是**“这个脚我确认不接”的签字。它只放行被点名的脚，电源、地、其它脚照样查。

## 四、开关

- `options.strictWiring:false`：把阻断级降为提醒（`blocking` 全为 `false`）。只在用户明确要求“先出图再说”时使用，并在汇报里说明哪些项被降级。
- `options.intentCheck:false`：整体关闭本关卡。默认不要用。

## 五、出板后的丝印脚号核对（`verification.silkLabels`）

建板流程里丝印开启时，机器会把 PCB 上的丝印文字与期望脚号（布局时的 `padNames`）按最近焊盘配对：

| code | 白话 |
|---|---|
| `SILK_LABEL_MISALIGNED` | 写着某脚号的丝印落在别的焊盘旁——上下排印反或错位 |
| `SILK_LABEL_MISSING` | 某焊盘旁找不到对应脚号丝印 |
| `SILK_LABEL_FAR` | 脚号丝印离焊盘太远 |
| `SILK_OVER_PAD` | 脚号丝印压在别的焊盘上 |

这些已计入 `verification.ok`。`skipped:true` 表示本次没有期望表（例如关了丝印或走的是单独重布线路径），不是通过。丝印核对只证明“字印对了地方”，**不证明**模块包脚表本身正确——脚表对不对仍要靠实物丝印照片核对。

## 六、智能体自纠闭环（最多 3 轮）

1. 读 `issues` / `verification.issues` 的 `code` + `path`（或 `x`/`y`）+ `hint`。
2. 只改出错字段：连线表的 `nets`/`nc`，或 `originMm`/`partShiftMm`。
3. 重新 `validate_wiring_table`，通过再 `build_carrier_pcb`，然后打开 `screenshotPath` 看图复核。

同一错误连续 2 次没消掉就停下向用户求助；不要原参重发，不要整份重写。
