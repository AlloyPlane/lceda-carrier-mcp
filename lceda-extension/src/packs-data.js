/* 本文件由 scripts/sync-packs.mjs 自动生成，请勿手工编辑。
 * 数据来源（只读）：D:/扩展板/carrier-mcp/packs/*.json（共 12 个模块包）
 */
var CARRIER_PACKS = {
  "audio-es7210-es8311-ns4150b-10p": {
    "id": "audio-es7210-es8311-ns4150b-10p",
    "name": "音频卡槽：ES7210+ES8311+NS4150B（AEC 三芯片模块 10P 排母）",
    "category": "audio_slot",
    "description": "插 ES7210+ES8311+NS4150B AEC 三芯片音频转换器模块的单排 10P 排母。针序按用户提供的 GND,VCC,EN,SDA,SCL,MCK,BCK,DO,WS,DI（焊盘 1→10）。喇叭功率线留在模块本体端子上不进插排。",
    "pinoutVerified": false,
    "mechanicsVerified": true,
    "pinoutNote": "针序由用户 2026-12-29 提供：GND,VCC,EN,SDA,SCL,MCK,BCK,DO,WS,DI（对应焊盘 1→10）；未附实物丝印照片复核，接线前确认 1 脚在 GND 端",
    "mechanicsNote": "10P 脚数与针序由用户实物报出确认；使用 2.54mm 单排 10P 排母封装",
    "silkTitle": "ES7210+ES8311+NS4150B",
    "silkUnverifiedNote": "针序待核",
    "mechanical": {
      "pitchMm": 2.54,
      "rows": 1,
      "type": "排母 2.54mm 1×10 单排"
    },
    "instances": [
      {
        "subKey": "MAIN",
        "label": "10P 排母",
        "lcsc": "C56435384",
        "deviceUuid": "66c1ec3293bf4baa860ae598ce3a7cbf",
        "footprintName": "HDR-TH_10P-P2.54-V-F",
        "pinCount": 10,
        "pinPitchMm": 2.54,
        "sizeMm": [
          29,
          6
        ],
        "relCenterMm": [
          14.5,
          5
        ],
        "labelSide": "bottom",
        "pinMap": {
          "1": "GND",
          "2": "VCC",
          "3": "EN",
          "4": "SDA",
          "5": "SCL",
          "6": "MCK",
          "7": "BCK",
          "8": "DO",
          "9": "WS",
          "10": "DI"
        },
        "bodyOutlineMm": {
          "sizeMm": [
            40,
            25
          ],
          "offsetMm": [
            0,
            10.5
          ],
          "note": "模块本体占位提醒外丝印框（顶层丝印层闭合矩形，插接时提示各自区域别互相侵犯；非焊盘定位框）"
        }
      }
    ]
  },
  "audio-es8311-ns4150b-10p": {
    "id": "audio-es8311-ns4150b-10p",
    "name": "音频卡槽：ES8311+NS4150B（鹿小班 B 款编解码+功放转换器，暂定 1×10 排母）",
    "category": "audio_slot",
    "description": "转换器卡槽暂定规格：脚数 1×10 与信号顺序均未核实。默认禁止摆放，须确认实物孔数后显式放行。丝印用硬件芯片名。",
    "pinoutVerified": false,
    "mechanicsVerified": false,
    "pinoutNote": "排针脚序网上查不到，只能按脚号接；必须实物照片核对",
    "mechanicsNote": "1×10 排母孔数与间距为暂定值，待用户实物照片确认",
    "silkTitle": "ES8311+NS4150B",
    "silkUnverifiedNote": "孔数待核",
    "mechanical": {
      "pitchMm": 2.54,
      "rows": 1,
      "type": "排母 2.54mm 1×10（暂定孔数）"
    },
    "instances": [
      {
        "subKey": "MAIN",
        "label": "暂定 10P 排母",
        "lcsc": "C56435384",
        "deviceUuid": "66c1ec3293bf4baa860ae598ce3a7cbf",
        "footprintName": "HDR-TH_10P-P2.54-V-F",
        "pinCount": 10,
        "pinPitchMm": 2.54,
        "sizeMm": [
          29,
          6
        ],
        "relCenterMm": [
          14.5,
          5
        ],
        "labelSide": "bottom",
        "pinMap": {
          "1": null,
          "2": null,
          "3": null,
          "4": null,
          "5": null,
          "6": null,
          "7": null,
          "8": null,
          "9": null,
          "10": null
        }
      }
    ]
  },
  "audio-i2s-8p": {
    "id": "audio-i2s-8p",
    "name": "8P 音频模块插座（VCC,GND,LRCLK,BCLK,DIN,WS,SCK,SD）",
    "category": "audio_socket",
    "description": "8P 2.54mm 单排排母插 8 针音频模块（含 I2S 信号：LRCLK/BCLK/DIN 及 WS/SCK/SD）。针序按用户提供的 VCC,GND,LRCLK,BCLK,DIN,WS,SCK,SD（焊盘 1→8）。具体芯片型号用户未说明，待确认后可补充进 name/description。注意丝印中 LRCLK 与 WS、BCLK 与 SCK 在 I2S 协议里通常是同类型时钟信号，接线前请核对模块实际电路。",
    "pinoutVerified": false,
    "mechanicsVerified": true,
    "pinoutNote": "针序由用户 2026-12-29 提供：VCC,GND,LRCLK,BCLK,DIN,WS,SCK,SD（对应焊盘 1→8）；未附实物丝印照片复核，接线前确认 1 脚在 VCC 端",
    "silkTitle": "I2S-AUDIO",
    "silkUnverifiedNote": "针序待核",
    "mechanical": {
      "pitchMm": 2.54,
      "rows": 1,
      "type": "排母 2.54mm 8P 单排"
    },
    "instances": [
      {
        "subKey": "MAIN",
        "label": "8P 排母",
        "lcsc": "C2833314",
        "deviceUuid": "0e38e28db54642f09a548036253a4f8e",
        "footprintName": "HDR-TH_8P-P2.54-V-F",
        "pinCount": 8,
        "pinPitchMm": 2.54,
        "sizeMm": [
          24,
          6
        ],
        "relCenterMm": [
          12,
          5
        ],
        "labelSide": "bottom",
        "pinMap": {
          "1": "VCC",
          "2": "GND",
          "3": "LRCLK",
          "4": "BCLK",
          "5": "DIN",
          "6": "WS",
          "7": "SCK",
          "8": "SD"
        }
      }
    ]
  },
  "audio-ics43434-max98357-10p": {
    "id": "audio-ics43434-max98357-10p",
    "name": "音频卡槽：ICS43434+MAX98357（麦克风+功放二合一 8P 排母）",
    "category": "audio_slot",
    "description": "插 ICS43434+MAX98357 二合一音频模块（本体 24.5×13.6mm，排针在 24.5mm 长侧）。实物为 8P（纠正原暂定 10P）。针脚按用户实物丝印 VCC,GND,LRCLK,BCLK,DIN,WS,SCK,SD 并确认 SD 在左，故焊盘 1→8（从左到右）为 SD,SCK,WS,DIN,BCLK,LRCLK,GND,VCC。",
    "pinoutVerified": true,
    "mechanicsVerified": true,
    "pinoutNote": "2026-12-29 用户实物丝印照片（VCC,GND,LRCLK,BCLK,DIN,WS,SCK,SD）并确认 SD 在左：从左到右焊盘1→8 为 SD,SCK,WS,DIN,BCLK,LRCLK,GND,VCC",
    "mechanicsNote": "本体 24.5×13.6mm、排针沿 24.5mm 长侧、实物 8P 由用户 2026-12-29 提供（原暂定 10P 作废）",
    "silkTitle": "ICS43434+MAX98357",
    "silkUnverifiedNote": "孔数待核",
    "mechanical": {
      "pitchMm": 2.54,
      "rows": 1,
      "type": "排母 2.54mm 1×8 单排"
    },
    "instances": [
      {
        "subKey": "MAIN",
        "label": "8P 排母",
        "lcsc": "C2833314",
        "deviceUuid": "0e38e28db54642f09a548036253a4f8e",
        "footprintName": "HDR-TH_8P-P2.54-V-F",
        "pinCount": 8,
        "pinPitchMm": 2.54,
        "sizeMm": [
          24,
          6
        ],
        "relCenterMm": [
          12,
          5
        ],
        "labelSide": "bottom",
        "pinMap": {
          "1": "SD",
          "2": "SCK",
          "3": "WS",
          "4": "DIN",
          "5": "BCLK",
          "6": "LRCLK",
          "7": "GND",
          "8": "VCC"
        },
        "bodyOutlineMm": {
          "sizeMm": [
            24.5,
            13.6
          ],
          "offsetMm": [
            0,
            4.8
          ],
          "note": "模块本体占位提醒外丝印框（24.5×13.6mm，排针在 24.5mm 长侧、中心距框边约 2mm）"
        }
      }
    ]
  },
  "bts7960-2x4-header": {
    "id": "bts7960-2x4-header",
    "name": "BTS7960 控制插座（上下两排 4P 排母直插，组成 2×4 位）",
    "category": "driver_control_socket",
    "description": "直接在底板上焊上下两只 2.54mm 单排 4P 排母（排距 2.54mm，组成 2×4 双排插位），直插 BTS7960 模块自带的 2×4 控制排针，省掉中间端子转换器。引脚物理位置沿用 bts7960-ctrl-2x4 的对应关系：上排从左到右 LPWM,L_EN,L_IS,GND，下排从左到右 RPWM,R_EN,R_IS,VCC。从左到右焊盘号按 4,3,2,1 排列。B+/B-/M+/M- 大电流线留在模块端子上不进排母。",
    "pinoutVerified": false,
    "mechanicsVerified": true,
    "pinoutNote": "引脚对应关系沿用原 bts7960-ctrl-2x4（信号物理左右顺序不变）；从左往右看两排焊盘号均为 4、3、2、1（左 4 脚 = LPWM/RPWM，最右 1 脚 = GND/VCC），未按实物丝印照片核对",
    "mechanical": {
      "pitchMm": 2.54,
      "rows": 2,
      "rowSpacingMm": 2.54,
      "type": "排母 2.54mm 4P 单排 ×2（上下两排，排距 2.54mm 组成 2×4）"
    },
    "silkTitle": "BTS7960",
    "silkUnverifiedNote": "针序待核",
    "forbiddenSignals": [
      "B+",
      "B-",
      "M+",
      "M-"
    ],
    "instances": [
      {
        "subKey": "A",
        "label": "上排 4P 排母",
        "lcsc": "C2718488",
        "footprintName": "HDR-TH_4P-P2.54-V-F",
        "pinCount": 4,
        "pinPitchMm": 2.54,
        "sizeMm": [
          14,
          6
        ],
        "relCenterMm": [
          7,
          5
        ],
        "labelSide": "top",
        "labelOffsetMm": 3.4,
        "padLayoutNote": "从左到右焊盘号依次为 4、3、2、1（4 脚在最左端，1 脚在最右端）",
        "pinMap": {
          "1": "GND",
          "2": "L_IS",
          "3": "L_EN",
          "4": "LPWM"
        }
      },
      {
        "subKey": "B",
        "label": "下排 4P 排母",
        "lcsc": "C2718488",
        "footprintName": "HDR-TH_4P-P2.54-V-F",
        "pinCount": 4,
        "pinPitchMm": 2.54,
        "sizeMm": [
          14,
          6
        ],
        "relCenterMm": [
          7,
          7.54
        ],
        "labelSide": "bottom",
        "labelOffsetMm": 3.4,
        "padLayoutNote": "从左到右焊盘号依次为 4、3、2、1（4 脚在最左端，与上排 A 的 4 脚同列）",
        "pinMap": {
          "1": "VCC",
          "2": "R_IS",
          "3": "R_EN",
          "4": "RPWM"
        }
      }
    ]
  },
  "bts7960-ctrl-2x4": {
    "id": "bts7960-ctrl-2x4",
    "name": "BTS7960 控制信号卡槽（2×4 一体插拔端子，仅控制线）",
    "category": "driver_control_socket",
    "description": "KVCH-5.08-2×4P 一体插拔式端子针座（口朝上），只接 BTS7960 的 8 根控制线。B+/B-/M+/M- 大电流线永远留在模块端子上，不进来。",
    "pinoutVerified": false,
    "mechanicsVerified": true,
    "pinoutNote": "信号名顺序来自网查 1..8 定义 + 封装交叉脚号推得，未按实物丝印照片核实；转换器排母侧接线必须同步此表",
    "mechanical": {
      "pitchMm": 5.08,
      "rows": 2,
      "type": "一体插拔端子针座 KF2EDGKVCH-5.08-2*4P（2×4，ZC 口朝上）"
    },
    "silkTitle": "BTS7960-CTRL",
    "silkUnverifiedNote": "针序待核",
    "forbiddenSignals": [
      "B+",
      "B-",
      "M+",
      "M-"
    ],
    "instances": [
      {
        "subKey": "MAIN",
        "label": "2×4 控制端子座",
        "lcsc": "C2975001",
        "deviceUuid": "85f86fbacaa049d8a00be619cccdafcb",
        "footprintName": "CONN-TH_8P-P5.08_KEFA_KF2EDGKVCH-5.08-2X4P",
        "pinCount": 8,
        "pinPitchMm": 5.08,
        "sizeMm": [
          26,
          22
        ],
        "relCenterMm": [
          13,
          12
        ],
        "labelSide": "top",
        "labelOffsetMm": 5.5,
        "padLayoutNote": "焊盘号交叉排列（实测）：下排从左到右 = 1/3/5/7，上排从左到右 = 2/4/6/8。pinMap 键是脚号不是从左到右序号：即 pad1=RPWM(下排左1)、pad2=LPWM(上排左1)…依此类推。原理图脚号 n 对应焊盘 n（已实测验证）。",
        "pinMap": {
          "1": "RPWM",
          "2": "LPWM",
          "3": "R_EN",
          "4": "L_EN",
          "5": "R_IS",
          "6": "L_IS",
          "7": "VCC",
          "8": "GND"
        }
      }
    ]
  },
  "esp32-s3-devkitc-1-44p": {
    "id": "esp32-s3-devkitc-1-44p",
    "name": "ESP32-S3 DevKitC-1 44脚开发板插座（22P排母×2）",
    "category": "mcu_socket",
    "description": "两只 22P 单排排母，间距 22.86mm，对应乐鑫官方 ESP32-S3-DevKitC-1 v1.1 两侧排针（J1 上排、J2 下排）。仅适用官方针序，第三方改版需核照片。",
    "pinoutVerified": true,
    "mechanicsVerified": true,
    "pinoutNote": "依据乐鑫官方 ESP32-S3-DevKitC-1 v1.1 用户指南 J1/J3 排针表；pinMap 键为排母焊盘号/脚号（pad 1 在左），GND 写全称",
    "silkTitle": "ESP32-S3",
    "mechanical": {
      "pitchMm": 2.54,
      "rows": 2,
      "rowSpacingMm": 22.86,
      "type": "排母 2.54mm 22P 单排 ×2"
    },
    "pinAliases": {
      "3.3V": "3V3",
      "5V_IN": "5V",
      "EN": "RST"
    },
    "instances": [
      {
        "subKey": "A",
        "label": "上排 J1（22P 排母）",
        "lcsc": "C56435446",
        "deviceUuid": "bf11668af1944ff2a5dc0d239580fe12",
        "footprintName": "HDR-TH_22P-P2.54-V-F",
        "pinCount": 22,
        "pinPitchMm": 2.54,
        "sizeMm": [
          58,
          6
        ],
        "relCenterMm": [
          29,
          5
        ],
        "labelSide": "top",
        "labelOffsetMm": 3.4,
        "padLayoutNote": "脚号 pad 1 在左（x 小的一端），从左到右 1..22",
        "pinMap": {
          "1": "GND",
          "2": "5V",
          "3": "IO14",
          "4": "IO13",
          "5": "IO12",
          "6": "IO11",
          "7": "IO10",
          "8": "IO9",
          "9": "IO46",
          "10": "IO3",
          "11": "IO8",
          "12": "IO18",
          "13": "IO17",
          "14": "IO16",
          "15": "IO15",
          "16": "IO7",
          "17": "IO6",
          "18": "IO5",
          "19": "IO4",
          "20": "RST",
          "21": "3V3",
          "22": "3V3"
        },
        "bodyOutlineMm": {
          "sizeMm": [
            68,
            28.86
          ],
          "offsetMm": [
            5,
            -11.43
          ],
          "note": "细框=外形线：本体58×28.86mm（含两排排母，排距22.86mm）+ 3V3侧外延10mm蓝牙天线区（3V3在A排21/22脚右端），左边缘不动、框中心右移5mm；粗框=警戒线自动四边外扩1.5mm（71×31.86mm），框内为模块领域范围。只挂在A实例上，B实例不重复画框。"
        }
      },
      {
        "subKey": "B",
        "label": "下排 J2（22P 排母）",
        "lcsc": "C56435446",
        "deviceUuid": "bf11668af1944ff2a5dc0d239580fe12",
        "footprintName": "HDR-TH_22P-P2.54-V-F",
        "pinCount": 22,
        "pinPitchMm": 2.54,
        "sizeMm": [
          58,
          6
        ],
        "relCenterMm": [
          29,
          27.86
        ],
        "labelSide": "bottom",
        "labelOffsetMm": 3.4,
        "padLayoutNote": "脚号 pad 1 在左（x 小的一端），从左到右 1..22",
        "pinMap": {
          "1": "GND",
          "2": "GND",
          "3": "IO19",
          "4": "IO20",
          "5": "IO21",
          "6": "IO47",
          "7": "IO48",
          "8": "IO45",
          "9": "IO0",
          "10": "IO35",
          "11": "IO36",
          "12": "IO37",
          "13": "IO38",
          "14": "IO39",
          "15": "IO40",
          "16": "IO41",
          "17": "IO42",
          "18": "IO2",
          "19": "IO1",
          "20": "RX",
          "21": "TX",
          "22": "GND"
        }
      }
    ]
  },
  "k230-7p-socket": {
    "id": "k230-7p-socket",
    "name": "K230 7P 排针接口插座（5V/GND/IO33/IO32/IO9/IO10/GND）",
    "category": "sensor_socket",
    "description": "7P 2.54mm 单排排母（兴飞 XFCN PM254V-11-07-H85，LCSC C2832270）作 K230 排针接口插座。脚序按用户提供 5V,GND,IO33,IO32,IO9,IO10,GND 对应排母焊盘 1→7（从左到右，1 脚 5V 在最左方形焊盘）。本体细框按排母封装实测几何尺寸四边各外扩 1.5mm 余量绘制，非 K230 开发板整板外形。",
    "pinoutVerified": false,
    "mechanicsVerified": true,
    "pinoutNote": "针序由用户 2026-12-31 提供：5V,GND,IO33,IO32,IO9,IO10,GND（对应排母焊盘 1→7，从左到右，1 脚 5V 在最左）；用户未指明具体 K230 板型排针，接线前请对照实物丝印确认 5V 端对准 1 脚",
    "silkTitle": "K230",
    "silkUnverifiedNote": "针序待核",
    "pinAliases": {
      "5v": "5V"
    },
    "mechanical": {
      "pitchMm": 2.54,
      "rows": 1,
      "type": "排母 2.54mm 7P 单排"
    },
    "instances": [
      {
        "subKey": "MAIN",
        "label": "7P 排母插座",
        "lcsc": "C2832270",
        "deviceUuid": "bcde43c8f8474f598d92de798b3b26c2",
        "libraryUuid": "0819f05c4eef4c71ace90d822a990e87",
        "footprintName": "HDR-TH_7P-P2.54-V-F",
        "pinCount": 7,
        "pinPitchMm": 2.54,
        "sizeMm": [
          20,
          6
        ],
        "relCenterMm": [
          10,
          5
        ],
        "labelSide": "bottom",
        "labelOffsetMm": 8,
        "unverifiedNoteExtraOffsetMm": 6,
        "pinMap": {
          "1": "5V",
          "2": "GND",
          "3": "IO33",
          "4": "IO32",
          "5": "IO9",
          "6": "IO10",
          "7": "GND"
        },
        "bodyOutlineMm": {
          "sizeMm": [
            21.51,
            5.65
          ],
          "offsetMm": [
            0,
            0
          ],
          "note": "细框=7P 排母本体实测 18.51×2.65mm 四边各留 1.5mm 余量后 21.51×5.65mm，粗框=细框外再扩 1.5mm 警戒线；此框为 7P 排针接口插座框，非 K230 开发板整板外形尺寸"
        }
      }
    ]
  },
  "lubancat-zero-40p": {
    "id": "lubancat-zero-40p",
    "name": "鲁班猫0号（LubanCat Zero W/N）40Pin插座（20P单排排母×2）",
    "category": "mcu_socket",
    "description": "两只 20P 单排排母（非 2×20 双排），脚距 2.54mm、排距 2.54mm。对应野火 LubanCat Zero 系列顶边 40Pin 排针：A 为物理偶数排（2,4..40，靠板顶边一行），B 为物理奇数排（1,3..39，靠板内一行），从左到右物理脚号递增。",
    "pinoutVerified": true,
    "mechanicsVerified": true,
    "pinoutNote": "依据野火官方《LuBanCat Zero系列引脚图》、Zero W V2 官方机械尺寸图（LubanCat_Zero_W_EBF410067V2_机械尺寸_20230605.pdf）与结构图 LubanCat zero W PCB.PDF、Zero N V2 机械尺寸 PDF，以及 V2 原理图第22页 J7(2X20PIN) 逐脚网络交叉核对。排针方孔 pin1 在靠板内侧（奇数排）左端：偶数排 2..40 距板顶边 1.63mm，奇数排 1..39 距板顶边 4.17mm，首列距板左边缘 10.67mm。适用 LubanCat Zero W（官方板框 69.3×35mm，本包细框按四边各留 1.5mm 余量画为 72.3×38mm）；Zero N V2 排针行列位置与奇偶朝向完全一致，仅板宽 69.6mm、排针水平居中（相对本框左移 0.15mm，误差仅 0.15mm）。",
    "applicableModule": "野火 LubanCat Zero W（69.3×35mm）40Pin 排针；几何兼容 Zero N V2（69.6×35mm）",
    "datasheetUrl": "https://www.lubancat.com/",
    "verifiedLevel": "L0-reference",
    "silkTitle": "LubanCat-Zero",
    "mechanical": {
      "pitchMm": 2.54,
      "rows": 2,
      "rowSpacingMm": 2.54,
      "type": "排母 2.54mm 20P 单排 ×2"
    },
    "pinAliases": {
      "3.3V": "3V3"
    },
    "instances": [
      {
        "lcsc": "C56435444",
        "deviceUuid": "23dabeaf02ab442f88fe2c28d1277432",
        "footprintName": "HDR-TH_20P-P2.54-V-F-2",
        "pinCount": 20,
        "pinPitchMm": 2.54,
        "sizeMm": [
          51.05,
          2.75
        ],
        "padLayoutNote": "20P 单排排母实测：20 个焊盘，脚距 100mil(2.54mm)，pad \"1\" 在 x 最小端且为 RECT 方形焊盘；从左到右 pad 1..20，第 k 个焊盘相对本排中心 dx=(k-10.5)*2.54 mm",
        "subKey": "A",
        "label": "上排 A（物理偶数脚 2,4..40，20P排母）",
        "relCenterMm": [
          0,
          0
        ],
        "labelSide": "top",
        "labelOffsetMm": 3.4,
        "titleExtraGapMm": -12.5,
        "pinMap": {
          "1": "5V",
          "2": "5V",
          "3": "GND",
          "4": "GPIO2_C5",
          "5": "GPIO2_C6",
          "6": "GPIO0_C2",
          "7": "GND",
          "8": "GPIO2_C3",
          "9": "GPIO2_C4",
          "10": "GND",
          "11": "GPIO1_B2",
          "12": "GPIO4_C6",
          "13": "GPIO1_B3",
          "14": "GPIO3_B3",
          "15": "GND",
          "16": "GPIO3_B6",
          "17": "GND",
          "18": "GPIO3_A5",
          "19": "GPIO3_A6",
          "20": "GPIO3_A7"
        },
        "bodyOutlineMm": {
          "sizeMm": [
            72.3,
            38
          ],
          "offsetMm": [
            -0.15,
            -15.87
          ],
          "note": "细框=官方板框 69.3×35mm 四边各留 1.5mm 余量后的 72.3×38mm（中心不变），粗框=细框四边再外扩 1.5mm 警戒线（75.3×41mm）。相对 A 排（偶数排，距官方板顶边 1.63mm）中心：框中心向左偏 0.15mm（官方排针中心距左板边 34.80mm，板中心 34.65mm），向下偏 15.87mm（17.5-1.63=15.87mm，dy 负值代表向下）。只挂在 A 实例上，B 不重复画框。"
        },
        "extraSilkTexts": [
          {
            "text": "1脚",
            "dxMm": -28.2,
            "dyMm": 6.4,
            "font": "宋体",
            "fontSize": 40,
            "lineWidth": 7,
            "rot": 0
          },
          {
            "text": "2",
            "dxMm": -24.13,
            "dyMm": 9.4,
            "font": "default",
            "fontSize": 44,
            "lineWidth": 7,
            "rot": 90
          },
          {
            "text": "4",
            "dxMm": -21.59,
            "dyMm": 9.4,
            "font": "default",
            "fontSize": 44,
            "lineWidth": 7,
            "rot": 90
          },
          {
            "text": "6",
            "dxMm": -19.05,
            "dyMm": 9.4,
            "font": "default",
            "fontSize": 44,
            "lineWidth": 7,
            "rot": 90
          },
          {
            "text": "8",
            "dxMm": -16.51,
            "dyMm": 9.4,
            "font": "default",
            "fontSize": 44,
            "lineWidth": 7,
            "rot": 90
          },
          {
            "text": "10",
            "dxMm": -13.97,
            "dyMm": 9.4,
            "font": "default",
            "fontSize": 44,
            "lineWidth": 7,
            "rot": 90
          },
          {
            "text": "12",
            "dxMm": -11.43,
            "dyMm": 9.4,
            "font": "default",
            "fontSize": 44,
            "lineWidth": 7,
            "rot": 90
          },
          {
            "text": "14",
            "dxMm": -8.89,
            "dyMm": 9.4,
            "font": "default",
            "fontSize": 44,
            "lineWidth": 7,
            "rot": 90
          },
          {
            "text": "16",
            "dxMm": -6.35,
            "dyMm": 9.4,
            "font": "default",
            "fontSize": 44,
            "lineWidth": 7,
            "rot": 90
          },
          {
            "text": "18",
            "dxMm": -3.81,
            "dyMm": 9.4,
            "font": "default",
            "fontSize": 44,
            "lineWidth": 7,
            "rot": 90
          },
          {
            "text": "20",
            "dxMm": -1.27,
            "dyMm": 9.4,
            "font": "default",
            "fontSize": 44,
            "lineWidth": 7,
            "rot": 90
          },
          {
            "text": "22",
            "dxMm": 1.27,
            "dyMm": 9.4,
            "font": "default",
            "fontSize": 44,
            "lineWidth": 7,
            "rot": 90
          },
          {
            "text": "24",
            "dxMm": 3.81,
            "dyMm": 9.4,
            "font": "default",
            "fontSize": 44,
            "lineWidth": 7,
            "rot": 90
          },
          {
            "text": "26",
            "dxMm": 6.35,
            "dyMm": 9.4,
            "font": "default",
            "fontSize": 44,
            "lineWidth": 7,
            "rot": 90
          },
          {
            "text": "28",
            "dxMm": 8.89,
            "dyMm": 9.4,
            "font": "default",
            "fontSize": 44,
            "lineWidth": 7,
            "rot": 90
          },
          {
            "text": "30",
            "dxMm": 11.43,
            "dyMm": 9.4,
            "font": "default",
            "fontSize": 44,
            "lineWidth": 7,
            "rot": 90
          },
          {
            "text": "32",
            "dxMm": 13.97,
            "dyMm": 9.4,
            "font": "default",
            "fontSize": 44,
            "lineWidth": 7,
            "rot": 90
          },
          {
            "text": "34",
            "dxMm": 16.51,
            "dyMm": 9.4,
            "font": "default",
            "fontSize": 44,
            "lineWidth": 7,
            "rot": 90
          },
          {
            "text": "36",
            "dxMm": 19.05,
            "dyMm": 9.4,
            "font": "default",
            "fontSize": 44,
            "lineWidth": 7,
            "rot": 90
          },
          {
            "text": "38",
            "dxMm": 21.59,
            "dyMm": 9.4,
            "font": "default",
            "fontSize": 44,
            "lineWidth": 7,
            "rot": 90
          },
          {
            "text": "40",
            "dxMm": 24.13,
            "dyMm": 9.4,
            "font": "default",
            "fontSize": 44,
            "lineWidth": 7,
            "rot": 90
          },
          {
            "text": "1",
            "dxMm": -24.13,
            "dyMm": 6.4,
            "font": "default",
            "fontSize": 44,
            "lineWidth": 7,
            "rot": 90
          },
          {
            "text": "3",
            "dxMm": -21.59,
            "dyMm": 6.4,
            "font": "default",
            "fontSize": 44,
            "lineWidth": 7,
            "rot": 90
          },
          {
            "text": "5",
            "dxMm": -19.05,
            "dyMm": 6.4,
            "font": "default",
            "fontSize": 44,
            "lineWidth": 7,
            "rot": 90
          },
          {
            "text": "7",
            "dxMm": -16.51,
            "dyMm": 6.4,
            "font": "default",
            "fontSize": 44,
            "lineWidth": 7,
            "rot": 90
          },
          {
            "text": "9",
            "dxMm": -13.97,
            "dyMm": 6.4,
            "font": "default",
            "fontSize": 44,
            "lineWidth": 7,
            "rot": 90
          },
          {
            "text": "11",
            "dxMm": -11.43,
            "dyMm": 6.4,
            "font": "default",
            "fontSize": 44,
            "lineWidth": 7,
            "rot": 90
          },
          {
            "text": "13",
            "dxMm": -8.89,
            "dyMm": 6.4,
            "font": "default",
            "fontSize": 44,
            "lineWidth": 7,
            "rot": 90
          },
          {
            "text": "15",
            "dxMm": -6.35,
            "dyMm": 6.4,
            "font": "default",
            "fontSize": 44,
            "lineWidth": 7,
            "rot": 90
          },
          {
            "text": "17",
            "dxMm": -3.81,
            "dyMm": 6.4,
            "font": "default",
            "fontSize": 44,
            "lineWidth": 7,
            "rot": 90
          },
          {
            "text": "19",
            "dxMm": -1.27,
            "dyMm": 6.4,
            "font": "default",
            "fontSize": 44,
            "lineWidth": 7,
            "rot": 90
          },
          {
            "text": "21",
            "dxMm": 1.27,
            "dyMm": 6.4,
            "font": "default",
            "fontSize": 44,
            "lineWidth": 7,
            "rot": 90
          },
          {
            "text": "23",
            "dxMm": 3.81,
            "dyMm": 6.4,
            "font": "default",
            "fontSize": 44,
            "lineWidth": 7,
            "rot": 90
          },
          {
            "text": "25",
            "dxMm": 6.35,
            "dyMm": 6.4,
            "font": "default",
            "fontSize": 44,
            "lineWidth": 7,
            "rot": 90
          },
          {
            "text": "27",
            "dxMm": 8.89,
            "dyMm": 6.4,
            "font": "default",
            "fontSize": 44,
            "lineWidth": 7,
            "rot": 90
          },
          {
            "text": "29",
            "dxMm": 11.43,
            "dyMm": 6.4,
            "font": "default",
            "fontSize": 44,
            "lineWidth": 7,
            "rot": 90
          },
          {
            "text": "31",
            "dxMm": 13.97,
            "dyMm": 6.4,
            "font": "default",
            "fontSize": 44,
            "lineWidth": 7,
            "rot": 90
          },
          {
            "text": "33",
            "dxMm": 16.51,
            "dyMm": 6.4,
            "font": "default",
            "fontSize": 44,
            "lineWidth": 7,
            "rot": 90
          },
          {
            "text": "35",
            "dxMm": 19.05,
            "dyMm": 6.4,
            "font": "default",
            "fontSize": 44,
            "lineWidth": 7,
            "rot": 90
          },
          {
            "text": "37",
            "dxMm": 21.59,
            "dyMm": 6.4,
            "font": "default",
            "fontSize": 44,
            "lineWidth": 7,
            "rot": 90
          },
          {
            "text": "39",
            "dxMm": 24.13,
            "dyMm": 6.4,
            "font": "default",
            "fontSize": 44,
            "lineWidth": 7,
            "rot": 90
          },
          {
            "text": "GND",
            "dxMm": -19.05,
            "dyMm": 12.4,
            "font": "default",
            "fontSize": 50,
            "lineWidth": 9,
            "rot": 0
          },
          {
            "text": "GND",
            "dxMm": -13.97,
            "dyMm": 12.4,
            "font": "default",
            "fontSize": 50,
            "lineWidth": 9,
            "rot": 0
          },
          {
            "text": "GND",
            "dxMm": -8.89,
            "dyMm": 12.4,
            "font": "default",
            "fontSize": 50,
            "lineWidth": 9,
            "rot": 0
          },
          {
            "text": "GND",
            "dxMm": -1.27,
            "dyMm": 12.4,
            "font": "default",
            "fontSize": 50,
            "lineWidth": 9,
            "rot": 0
          },
          {
            "text": "GND",
            "dxMm": 6.35,
            "dyMm": 12.4,
            "font": "default",
            "fontSize": 50,
            "lineWidth": 9,
            "rot": 0
          },
          {
            "text": "GND",
            "dxMm": 11.43,
            "dyMm": 12.4,
            "font": "default",
            "fontSize": 50,
            "lineWidth": 9,
            "rot": 0
          },
          {
            "text": "GND",
            "dxMm": 16.51,
            "dyMm": 12.4,
            "font": "default",
            "fontSize": 50,
            "lineWidth": 9,
            "rot": 0
          },
          {
            "text": "GND",
            "dxMm": 24.13,
            "dyMm": 12.4,
            "font": "default",
            "fontSize": 50,
            "lineWidth": 9,
            "rot": 0
          }
        ]
      },
      {
        "lcsc": "C56435444",
        "deviceUuid": "23dabeaf02ab442f88fe2c28d1277432",
        "footprintName": "HDR-TH_20P-P2.54-V-F-2",
        "pinCount": 20,
        "pinPitchMm": 2.54,
        "sizeMm": [
          51.05,
          2.75
        ],
        "padLayoutNote": "20P 单排排母实测：20 个焊盘，脚距 100mil(2.54mm)，pad \"1\" 在 x 最小端且为 RECT 方形焊盘；从左到右 pad 1..20，第 k 个焊盘相对本排中心 dx=(k-10.5)*2.54 mm",
        "subKey": "B",
        "label": "下排 B（物理奇数脚 1,3..39，20P排母）",
        "relCenterMm": [
          0,
          2.54
        ],
        "labelSide": "bottom",
        "labelOffsetMm": 3.4,
        "bodyOutlineMm": null,
        "pinMap": {
          "1": "3V3",
          "2": "GPIO1_A0",
          "3": "GPIO1_A1",
          "4": "GPIO1_A2",
          "5": "GND",
          "6": "GPIO1_A3",
          "7": "GPIO1_A4",
          "8": "GPIO1_A5",
          "9": "3V3",
          "10": "GPIO4_C3",
          "11": "GPIO4_C5",
          "12": "GPIO4_C2",
          "13": "GND",
          "14": "GPIO3_B4",
          "15": "GPIO1_A7",
          "16": "GPIO1_B0",
          "17": "GPIO3_B1",
          "18": "GPIO3_B2",
          "19": "GPIO1_B1",
          "20": "GND"
        }
      }
    ]
  },
  "mpu6050-gy521-6p": {
    "id": "mpu6050-gy521-6p",
    "name": "MPU6050 模块插座（6P 排母：VCC,GND,SDA,SCL,AD0,INT）",
    "category": "sensor_socket",
    "description": "6P 2.54mm 单排排母插 6 针版 MPU6050 加速度/陀螺仪模块（无 XDA/XCL 脚）。针序按用户提供的 VCC,GND,SDA,SCL,AD0,INT，与 8 针版（mpu6050-gy521-8p）针数和顺序均不同，不可混插。",
    "pinoutVerified": false,
    "mechanicsVerified": true,
    "pinoutNote": "针序由用户 2026-12-29 提供：VCC,GND,SDA,SCL,AD0,INT（对应焊盘 1→6）；未附实物丝印照片复核，接线前确认 1 脚在 VCC 端",
    "silkTitle": "MPU6050",
    "silkUnverifiedNote": "针序待核",
    "mechanical": {
      "pitchMm": 2.54,
      "rows": 1,
      "type": "排母 2.54mm 6P 单排"
    },
    "instances": [
      {
        "subKey": "MAIN",
        "label": "6P 排母",
        "lcsc": "C40877",
        "deviceUuid": "ab1895ae0bab4bdab903edaafc647c59",
        "footprintName": "HDR-TH_6P-P2.54-V-F",
        "pinCount": 6,
        "pinPitchMm": 2.54,
        "sizeMm": [
          18,
          6
        ],
        "relCenterMm": [
          9,
          5
        ],
        "labelSide": "bottom",
        "pinMap": {
          "1": "VCC",
          "2": "GND",
          "3": "SDA",
          "4": "SCL",
          "5": "AD0",
          "6": "INT"
        },
        "bodyOutlineMm": {
          "sizeMm": [
            22,
            18
          ],
          "offsetMm": [
            0,
            7
          ],
          "note": "模块本体占位提醒外丝印框（顶层丝印层闭合矩形，插接时提示各自区域别互相侵犯；非焊盘定位框）"
        }
      }
    ]
  },
  "mpu6050-gy521-8p": {
    "id": "mpu6050-gy521-8p",
    "name": "MPU6050 / GY-521 模块插座（8P 排母）",
    "category": "sensor_socket",
    "description": "8P 2.54mm 单排排母插 GY-521 加速度/陀螺仪模块。孔数与间距确定，各脚信号顺序为网查常见排法，尚未用实物丝印照片核实。",
    "pinoutVerified": false,
    "mechanicsVerified": true,
    "pinoutNote": "网查 GY-521 常见顺序 VCC,GND,SCL,SDA,XDA,XCL,AD0,INT；未按实物丝印照片核实",
    "silkTitle": "MPU6050",
    "silkUnverifiedNote": "针序待核",
    "mechanical": {
      "pitchMm": 2.54,
      "rows": 1,
      "type": "排母 2.54mm 8P 单排"
    },
    "instances": [
      {
        "subKey": "MAIN",
        "label": "8P 排母",
        "lcsc": "C2833314",
        "deviceUuid": "0e38e28db54642f09a548036253a4f8e",
        "footprintName": "HDR-TH_8P-P2.54-V-F",
        "pinCount": 8,
        "pinPitchMm": 2.54,
        "sizeMm": [
          24,
          6
        ],
        "relCenterMm": [
          12,
          5
        ],
        "labelSide": "bottom",
        "pinMap": {
          "1": "VCC",
          "2": "GND",
          "3": "SCL",
          "4": "SDA",
          "5": "XDA",
          "6": "XCL",
          "7": "AD0",
          "8": "INT"
        },
        "bodyOutlineMm": {
          "sizeMm": [
            22,
            18
          ],
          "offsetMm": [
            0,
            7
          ],
          "note": "模块本体占位提醒外丝印框（顶层丝印层闭合矩形，插接时提示各自区域别互相侵犯；非焊盘定位框）"
        }
      }
    ]
  },
  "pca9685-16ch-servo": {
    "id": "pca9685-16ch-servo",
    "name": "PCA9685 16路舵机驱动板 控制侧插座（6P 排母）",
    "category": "servo_socket",
    "description": "插 PCA9685 控制侧单排 6P（针序按用户提供的 V+,VCC,SDA,SCL,OE,GND，非 Adafruit 参考顺序）。16 路舵机 3×16 大电流/信号口留在模块本体上不进插排。",
    "pinoutVerified": false,
    "mechanicsVerified": true,
    "pinoutNote": "针序由用户 2026-12-29 提供：V+,VCC,SDA,SCL,OE,GND（对应焊盘 1→6）。注意 1 脚 V+ 为舵机电源(5-6V)、2 脚 VCC 为逻辑电平(3.3/5V)，接反或混接会烧板；未附实物丝印照片复核，接线前确认 1 脚方向",
    "mechanicsNote": "控制侧单排 6P 为用户插排采用的暂定规格",
    "silkTitle": "PCA9685",
    "silkUnverifiedNote": "顺序待核",
    "mechanical": {
      "pitchMm": 2.54,
      "rows": 1,
      "type": "排母 2.54mm 6P 单排（控制侧）"
    },
    "instances": [
      {
        "subKey": "MAIN",
        "label": "6P 控制排母",
        "lcsc": "C40877",
        "deviceUuid": "ab1895ae0bab4bdab903edaafc647c59",
        "footprintName": "HDR-TH_6P-P2.54-V-F",
        "pinCount": 6,
        "pinPitchMm": 2.54,
        "sizeMm": [
          18,
          6
        ],
        "relCenterMm": [
          9,
          5
        ],
        "labelSide": "bottom",
        "pinMap": {
          "1": "V+",
          "2": "VCC",
          "3": "SDA",
          "4": "SCL",
          "5": "OE",
          "6": "GND"
        },
        "bodyOutlineMm": {
          "sizeMm": [
            27,
            24
          ],
          "offsetMm": [
            0,
            10
          ],
          "note": "模块本体占位提醒外丝印框（顶层丝印层闭合矩形，插接时提示各自区域别互相侵犯；非焊盘定位框）"
        }
      }
    ]
  }
};

if (typeof module !== "undefined" && module.exports) { module.exports = CARRIER_PACKS; }
