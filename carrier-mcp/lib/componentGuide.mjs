// 元器件基础知识库读取模块：读取 carrier-mcp/COMPONENT-GUIDE.md 并切分为 MCP resources。
// 路径通过 import.meta.url 推导，不依赖 process.cwd()，切换工作目录后仍可正常读取。

import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const GUIDE_FILE_PATH = fileURLToPath(new URL('../COMPONENT-GUIDE.md', import.meta.url));

export const FULL_COMPONENT_GUIDE_URI = 'lceda-carrier://guide/component-basics'; // @接口

// 9 个固定英文短 slug，按 COMPONENT-GUIDE.md 中二级标题出现顺序一一对应；超出部分用 sec-N 兜底。
const SECTION_SLUGS = [
  'resistors',
  'capacitors',
  'packages',
  'diodes-led',
  'transistors-mos',
  'inductors',
  'power-supply',
  'signal-buses',
  'crystal-mistakes'
];

const SECTION_DESCRIPTIONS = {
  resistors: '电阻三位码/四位码/R 小数点读法、封装功率、发热核算、上下拉电阻与 IO 串联限流保护',
  capacitors: '电容 pF 数字码与 µF/nF 换算、1.5~2 倍耐压余量、X7R 直流偏压掉容、铝电解与陶瓷极性、去耦与浪涌',
  packages: '0402/0603/0805/1206 英制公制对照、SOT-223/SOT-23/TO-220/SOP-8 尺寸量级、散热与封装脚序核对',
  'diodes-led': '整流与肖特基二极管区别、阴极环带识别、LED 限流电阻公式 R=(V−Vf)/I 与蓝白灯压降坑',
  'transistors-mos': 'NPN 低边开关与基极限流电阻、MOS 管栅极阈值误区与逻辑电平选型、感性负载续流二极管方向',
  inductors: '电感 µH 丝印码（与电阻区分）、饱和电流 Isat 与温升电流、Buck 电感 1.2 倍余量、磁珠与共模电感',
  'power-supply': 'LDO 与 Buck 对比及发热公式、去耦电容距离、铜皮散热、保险丝 PPTC、防反接与大电流粗线',
  'signal-buses': '3.3V/5V 电平匹配与转换、I2C 开漏上拉到对应 VCC 与地址冲突、SPI 四线三态、UART 交叉与共地',
  'crystal-mistakes': '晶振贴近 XTAL 与负载电容、常见烧板接线 Top 清单（含 USB 倒灌）、layoutChecks/electricalChecks 对应关系'
};

export const CORE_COMPONENT_RULES = [ // @接口
  '电阻与电容三位码单位不同：电阻 103=10×10³Ω=10kΩ（单位欧姆），电容 104=10×10⁴pF=0.1µF=100nF（单位皮法），别把 pF 当 Ω 算。',
  '极性别接反：铝电解电容长腿为正极、壳体白色竖条侧为负极（接反会发热鼓包甚至炸开）；二极管有环带/色环一端是负极（阴极），正向电流从正极流向负极。',
  'LED 必须串限流电阻，按 R=(V电源−Vf)/I 计算（Vf 是 LED 正向压降），并核算电阻功率 P=I²R 不超过封装功率。',
  '电容耐压留 1.5~2 倍余量：5V 电路选 ≥10V 耐压（别用 6.3V 贴边），12V 电路保守选 ≥25V，电解电容接反必伤。',
  '电机、继电器线圈等感性负载（断电会产生反向高压尖峰的线圈类负载）必须在线圈两端反向并联续流二极管：正常通电不导通（二极管负极朝电源正端），断电时给尖峰一条回路。',
  'I2C（SDA 数据、SCL 时钟两根线总线）的 SDA、SCL 都要有上拉电阻，且拉到对应逻辑电平 VCC（3.3V 器件上拉到 3.3V 不是 5V）；多模块并联检查重复上拉导致等效电阻过小，多从机避免默认地址冲突。',
  '3.3V 与 5V 电平不能直接硬连（非 5V 容忍引脚会被 5V 过压烧坏）；UART（串口）必须 TX 接对方 RX、RX 接对方 TX 交叉连接，且两边 GND 必须共地。',
  '去耦电容（吸收电源高频毛刺的小水库）每个芯片电源支路放 0.1µF 陶瓷电容并紧贴电源脚（约 3~5mm 内），配适当大电容顶瞬时电流。',
  'LDO（低压差线性稳压器）靠把多余电压变热稳压，发热按 P=(Vin−Vout)×I 估算；压差大、电流大（如 12V→5V/2A）优先用 Buck 开关降压电源，别用 LDO 硬烧。',
  '电感丝印 101=100µH、220=22µH、4R7=4.7µH（单位是微亨 µH 不是欧姆）；选 Buck 电感要同时看电感量与饱和电流 Isat（磁芯吃饱失去电感的临界点），Isat 大于峰值电流并留 ≥1.2 倍余量。'
];

let cachedModel = null; // 缓存切分结果，避免每次 resources/read 重复读盘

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
    const uri = FULL_COMPONENT_GUIDE_URI + '/' + encodeURIComponent(slug);
    return {
      slug,
      uri,
      name: item.heading,
      description: SECTION_DESCRIPTIONS[slug] || ('元器件基础与接线常识手册分章：' + item.heading),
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

export function listComponentResources() { // @接口
  const model = buildModel();
  const list = [{
    uri: FULL_COMPONENT_GUIDE_URI,
    name: '元器件基础与接线常识手册（完整版）',
    description: '面向零基础的白话元器件选型、极性、封装功率、电源与通信接线常识完整手册（含机器检查对照表）。注意：整本约 36KB，日常优先读下方分章 URI 或用 CLI search-docs 检索片段，避免一次整读占满上下文',
    mimeType: 'text/markdown'
  }];
  for (const ch of model.chapters) {
    list.push({ uri: ch.uri, name: ch.name, description: ch.description, mimeType: 'text/markdown' });
  }
  return list;
}

export function readComponentResource(uri) { // @接口
  if (typeof uri !== 'string' || !uri) return null;
  const model = buildModel();
  if (uri === FULL_COMPONENT_GUIDE_URI) {
    return { uri: FULL_COMPONENT_GUIDE_URI, mimeType: 'text/markdown', text: model.fullText };
  }
  const ch = model.byUri.get(uri);
  if (!ch) return null;
  return { uri: ch.uri, mimeType: 'text/markdown', text: ch.text };
}
