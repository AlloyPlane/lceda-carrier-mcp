// PCB 布线与电源完整性手册读取模块：读取 carrier-mcp/ROUTING-GUIDE.md 并切分为 MCP resources。
// 路径通过 import.meta.url 推导，不依赖 process.cwd()，切换工作目录后仍可正常读取。

import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const GUIDE_FILE_PATH = fileURLToPath(new URL('../ROUTING-GUIDE.md', import.meta.url));

export const FULL_ROUTING_GUIDE_URI = 'lceda-carrier://guide/pcb-routing'; // @接口

// 9 个固定英文短 slug，按 ROUTING-GUIDE.md 中二级标题（## ）出现顺序一一对应；超出部分用 sec-N 兜底。
const SECTION_SLUGS = [ // @内部
  'return-path',
  'power-pdn-via',
  'power-branch-jumper',
  'header-trace-geometry',
  'routing-lanes-aesthetics',
  'mounting-hole-copper',
  'vendor-datasheet-ref',
  'lceda-eda-api-pitfalls',
  'checklist-numbers-sources'
];

const SECTION_DESCRIPTIONS = { // @内部
  'return-path': '电流走闭合环路、去路回路近短、地平面跨分割与缝合电容、共阻抗干扰与星型单点接地、BTS7960/舵机回流远离小信号',
  'power-pdn-via': 'PDN 电源分配网络与目标阻抗直觉、IPC-2221 公式（外层 k=0.048/内层 k=0.024）、3.6A 用 80mil 核算、Saturn PCB Toolkit、过孔载流',
  'power-branch-jumper': '多路 5V（5V_ZERO/5V_K230/5V_ESP/5V_SERVO）正极不互并只共 GND、3V3 与 ZERO_3V3 分开、纯铜皮几何并查集、PCA9685 VCC↔V+ 跳帽拔除提醒',
  'header-trace-geometry': '2.54mm 排针 1.65mm 焊盘与 0.89mm 间隙、80mil 垂直进出或绕端头、矩形焊盘按真实边算净距（不用外接圆）、圆端帽与焊盘内 0.7mm 起笔',
  'routing-lanes-aesthetics': '0°/45°/90° 少段数少过孔、小网格 A* 楼梯碎线成因、八方向直线可见图与障碍物相切车道线、候选去重约 0.5mm（禁 2.2mm）、看渲染图防绕板外圈',
  'mounting-hole-copper': 'M3 3.2mm NPTH（metallization=false 无网络）、孔心距相邻板边 5.0mm、铜皮距孔心 ≥4mm、线心距孔心 ≥4.0+w/2、重铺铜与孤岛铜皮',
  'vendor-datasheet-ref': 'datasheet Layout Guidelines 与评估板 Gerber 一手参考、乐鑫 ESP32-S3 Hardware Design Guidelines（去耦/40MHz 晶振/天线净空）、立创开源硬件平台借鉴',
  'lceda-eda-api-pitfalls': '嘉立创 EDA 网络名自动大写、PrimitiveLine.create 裁剪合并须先删旧线实时查 ID、过孔心点接触 No Connection 与共线搭接子段、官方 DRC 接口',
  'checklist-numbers-sources': '数字速查总表、四重核对验收法（Protel2 网表逐脚大写/纯铜皮并查集/DRC passed 0/丝印坐标配对脚号与插线注意）、人工核对清单与资料索引'
};

export const CORE_ROUTING_RULES = [ // @接口
  '电流走闭环：5V 去路与其 GND 回路要近、短，回路面积越小干扰越小；电机/舵机（BTS7960、舵机 V+）大电流回流不穿过音频/麦克风/串口小信号地，不跨地平面分割。',
  '多路 5V（如 5V_ZERO、5V_K230、5V_ESP、5V_SERVO）各自独立进板、正极板内绝不互并只共 GND；3V3 与 ZERO_3V3 等不同源 3.3V 分开；核对用不看网络名的纯铜皮几何并查集。',
  '模块跳帽会隐形短接分路：独立供电时 PCA9685 的 VCC↔V+ 跳帽会把两路电短接，交付报告必须醒目提醒上电前拔除。',
  '线宽按 IPC-2221 与温升核算（1oz 外层 k=0.048、内层 k=0.024，精确用 Saturn PCB Toolkit）：3.6A 用外层 80mil（2.03mm）余量充足，内层同宽仅约 2A 不可硬扛。',
  '2.54 排针焊盘宽 1.65mm、针间铜隙 0.89mm，80mil 粗线禁穿针间，须垂直排针方向进出或绕排端；矩形焊盘按真实矩形边算净距（外接圆多算约 0.34mm），圆端帽擦邻线可从焊盘内沿出线方向退约 0.7mm 起笔且起点留在铜内。',
  '走线只用 0°/45°/90°、少段数少过孔；用八方向直线可见图+障碍物相切车道线避免 A* 楼梯碎线，候选去重间距约 0.5mm（别用 2.2mm 滤掉排针走廊），上图前看渲染图防绕板外圈。',
  'M3 安装孔用 3.2mm NPTH（非金属化、metallization=false、无网络），孔心距相邻板边 5.0mm，铜皮距孔心 ≥4mm（走线中心线距孔心 ≥4.0+w/2 mm）。',
  '嘉立创 EDA 接口坑：网络名比对统一大写；PrimitiveLine.create 会裁剪合并旧线，重铺某网先实时查并删净旧线；过孔心点接触报 No Connection（DRC 标记常落在线中点），所有过孔建完后补严格落在原线与过孔盘内的共线搭接子段清零。',
  '四重核对验收缺一不可：① Protel2 网表 vs PCB 逐脚网络名（统一大写）；② 纯铜皮几何并查集查短路岛与断路；③ 官方 DRC（pcb_Drc.check(true,false,true) 分组明细 / pcb_Drc.getDrcResult()）到 passed 0；④ 丝印按坐标与焊盘配对核对脚号（防 0 号 40P 上下排印反、丝印 5V 实空接）并核对插线注意事项。',
  '自动出板通过不等于布线验收完成，也不等于实物实测通过；多路供电、未实测模块与跳帽风险必须在汇报中单独醒目说明。'
];

let cachedModel = null; // 缓存切分结果，避免每次 resources/read 重复读盘 // @内部

function buildModel() { // @内部
  if (cachedModel) return cachedModel;
  const raw = fs.readFileSync(GUIDE_FILE_PATH, 'utf8');
  const headingRe = /^## [^\r\n]+/gm;
  const matches = [];
  let m;
  while ((m = headingRe.exec(raw)) !== null) {
    matches.push({ start: m.index, heading: m[0].replace(/^##\s+/, '').trim() });
  }

  const usedSlugs = new Set();
  const chapters = matches.map((item, idx) => {
    let slug = SECTION_SLUGS[idx] || ('sec-' + (idx + 1));
    if (usedSlugs.has(slug)) {
      let n = 2;
      while (usedSlugs.has(slug + '-' + n)) n++;
      slug = slug + '-' + n;
    }
    usedSlugs.add(slug);
    const end = idx + 1 < matches.length ? matches[idx + 1].start : raw.length;
    const text = raw.slice(item.start, end).trim() + '\n';
    const uri = FULL_ROUTING_GUIDE_URI + '/' + encodeURIComponent(slug);
    return {
      slug,
      uri,
      name: item.heading,
      description: SECTION_DESCRIPTIONS[slug] || ('PCB 布线与电源完整性手册分章：' + item.heading),
      text
    };
  });

  const tocLine = '> 分章 URI 目录（用 resources/read 按需读取）：' +
    chapters.map((c) => c.name + ' → ' + c.uri).join('；') + '\n\n';

  cachedModel = {
    chapters,
    byUri: new Map(chapters.map((c) => [c.uri, c])),
    fullText: tocLine + raw.trim() + '\n'
  };
  return cachedModel;
}

export function listRoutingResources() { // @接口
  const model = buildModel();
  const list = [{
    uri: FULL_ROUTING_GUIDE_URI,
    name: 'PCB 布线与电源完整性实战手册（完整版）',
    description: '融合 SI/PI 经典与原厂 Layout Guidelines 的布线手册：回流路径、PDN 线宽过孔、多路电源分路与跳帽、2.54 排针粗线几何、车道图美观、M3 安装孔、嘉立创 EDA 接口坑与四重核对验收。注意：整本约 50KB，日常优先读分章 URI 或用 CLI search-docs 检索片段，避免一次整读',
    mimeType: 'text/markdown'
  }];
  for (const ch of model.chapters) {
    list.push({ uri: ch.uri, name: ch.name, description: ch.description, mimeType: 'text/markdown' });
  }
  return list;
}

export function readRoutingResource(uri) { // @接口
  if (typeof uri !== 'string' || !uri) return null;
  const model = buildModel();
  if (uri === FULL_ROUTING_GUIDE_URI) {
    return { uri: FULL_ROUTING_GUIDE_URI, mimeType: 'text/markdown', text: model.fullText };
  }
  const ch = model.byUri.get(uri);
  if (!ch) return null;
  return { uri: ch.uri, mimeType: 'text/markdown', text: ch.text };
}
