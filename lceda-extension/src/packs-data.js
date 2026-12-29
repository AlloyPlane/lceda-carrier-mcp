/* 本文件由 scripts/sync-packs.mjs 自动生成，请勿手工编辑。
 * 数据来源（只读）：D:/扩展板/carrier-mcp/packs/*.json（共 7 个模块包）
 */
var CARRIER_PACKS = {
  "audio-es7210-es8311-ns4150b-10p": {
    "id": "audio-es7210-es8311-ns4150b-10p",
    "name": "音频卡槽：ES7210+ES8311+NS4150B（AEC CODEC 模块转换器，暂定 1×10 排母）",
    "category": "audio_slot",
    "description": "转换器卡槽暂定规格：脚数 1×10 与信号顺序均未核实。默认禁止摆放，须确认实物孔数后显式放行。丝印用硬件芯片名。",
    "pinoutVerified": false,
    "mechanicsVerified": false,
    "pinoutNote": "排针脚序网上查不到，只能按脚号接；必须实物照片核对",
    "mechanicsNote": "1×10 排母孔数与间距为暂定值，待用户实物照片确认",
    "silkTitle": "ES7210+ES8311+NS4150B",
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
  "audio-ics43434-max98357-10p": {
    "id": "audio-ics43434-max98357-10p",
    "name": "音频卡槽：ICS43434+MAX98357（鹿小班 A 款二合一转换器，暂定 1×10 排母）",
    "category": "audio_slot",
    "description": "转换器卡槽暂定规格：脚数 1×10 与信号顺序均未核实（网上查不到转换器排针顺序）。默认禁止摆放，须用户确认实物孔数后显式放行。丝印用硬件芯片名。",
    "pinoutVerified": false,
    "mechanicsVerified": false,
    "pinoutNote": "排针脚序网上查不到，只能按脚号接；必须实物照片核对",
    "mechanicsNote": "1×10 排母孔数与间距为暂定值，待用户实物照片确认",
    "silkTitle": "ICS43434+MAX98357",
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
        }
      }
    ]
  },
  "pca9685-16ch-servo": {
    "id": "pca9685-16ch-servo",
    "name": "PCA9685 16路舵机驱动板 控制侧插座（6P 排母）",
    "category": "servo_socket",
    "description": "插 PCA9685 控制侧单排 6P（参考 Adafruit 6 针排布，国产板排布可能不同）。16 路舵机 3×16 大电流/信号口留在模块本体上不进插排。",
    "pinoutVerified": false,
    "mechanicsVerified": true,
    "pinoutNote": "参考 Adafruit 官方 6 针 GND,VCC,SCL,SDA,OE,V+；国产板可能为 VCC,GND 或其他顺序，且 6P 控制卡槽为暂定规格，必须实物照片确认",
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
          "1": "GND",
          "2": "VCC",
          "3": "SCL",
          "4": "SDA",
          "5": "OE",
          "6": "V+"
        }
      }
    ]
  }
};

if (typeof module !== "undefined" && module.exports) { module.exports = CARRIER_PACKS; }
