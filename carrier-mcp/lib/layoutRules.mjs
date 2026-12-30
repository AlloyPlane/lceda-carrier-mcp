import { pinCountOfInstance } from './packs.mjs';

const EDGES = ['top', 'bottom', 'left', 'right']; // @内部
const EDGE_VEC = { top: [0, -1], bottom: [0, 1], left: [-1, 0], right: [1, 0] }; // @内部
const EDGE_CN = { top: '上方', bottom: '下方', left: '左侧', right: '右侧' }; // @内部
const DEFAULT_CLEARANCE = { 'usb-a': 15, 'usb-c': 12, 'terminal': 12, 'dc-jack': 15, 'pin-header': 10, 'module-socket': 15 }; // @内部
const KIND_CN = { 'usb-a': 'USB-A 母座', 'usb-c': 'USB-C 母座', 'terminal': '接线端子', 'dc-jack': 'DC 电源座', 'pin-header': '排针/插针', 'module-socket': '模块插座' }; // @内部
const SETBACK_KINDS = new Set(['usb-a', 'usb-c', 'dc-jack']); // @内部
const DECAP_MAX_GAP_MM = 8; // @内部 去耦/小滤波陶瓷电容到所服务芯片的建议盒边最大间距（mm）
const ELECTROLYTIC_MIN_GAP_MM = 5; // @内部 怕热铝电解电容到发热芯片的最小盒边间距（mm）
const GND_MIN_CURRENT_A = 1.5; // @内部 GND 网络触发线宽提醒的电流门槛（A）
const TRACE_MIN_CURRENT_A = 1; // @内部 非地电源网络触发线宽提醒的电流门槛（A）
const MAX_TRACE_WIDTH_ITEMS = 5; // @内部 POWER_TRACE_WIDTH 每次校验最多输出条数，防止刷屏
// FR-4 板材 1oz 铜厚（铜箔约 35µm）外层走线保守参考档位：[电流上限 A, 建议最小线宽 mm]
const TRACE_WIDTH_STEPS = [[1, 0.6], [1.5, 1.0], [2, 1.2], [2.5, 1.5], [3, 2.0]]; // @内部

function cleanNum(v) { // @内部
  return Math.abs(v) < 1e-9 ? 0 : Math.round(v * 1e6) / 1e6;
}

function rotVec(dx, dy, deg) { // @内部
  const th = (Number(deg) || 0) * Math.PI / 180;
  const c = Math.cos(th), s = Math.sin(th);
  return [dx * c + dy * s, -dx * s + dy * c];
}

function snapDir(dx, dy, deg) { // @内部
  const [rx, ry] = rotVec(dx, dy, deg);
  if (Math.abs(rx) >= Math.abs(ry)) return rx >= 0 ? 'right' : 'left';
  return ry >= 0 ? 'bottom' : 'top';
}

function sizeOfInst(inst) { // @内部
  const s = inst && inst.sizeMm;
  if (Array.isArray(s) && s.length >= 2 && Number.isFinite(Number(s[0])) && Number.isFinite(Number(s[1])) && Number(s[0]) > 0 && Number(s[1]) > 0) {
    return [Number(s[0]), Number(s[1])];
  }
  return [pinCountOfInstance(inst || {}) * ((inst && inst.pinPitchMm) || 2.54) + 4, 6];
}

function boxOfCenter(cx, cy, w, h, deg) { // @内部
  const th = (Number(deg) || 0) * Math.PI / 180;
  const c = Math.cos(th), s = Math.sin(th);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const sx of [-w / 2, w / 2]) {
    for (const sy of [-h / 2, h / 2]) {
      const px = cx + sx * c + sy * s;
      const py = cy - sx * s + sy * c;
      x0 = Math.min(x0, px); y0 = Math.min(y0, py);
      x1 = Math.max(x1, px); y1 = Math.max(y1, py);
    }
  }
  return { x0: cleanNum(x0), y0: cleanNum(y0), x1: cleanNum(x1), y1: cleanNum(y1) };
}

function overlapDims(a, b) { // @内部
  return { iw: Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0), ih: Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) };
}

function corridorOf(box, edge, L) { // @内部
  if (edge === 'top') return { x0: box.x0, y0: box.y0 - L, x1: box.x1, y1: box.y0 };
  if (edge === 'bottom') return { x0: box.x0, y0: box.y1, x1: box.x1, y1: box.y1 + L };
  if (edge === 'left') return { x0: box.x0 - L, y0: box.y0, x1: box.x0, y1: box.y1 };
  return { x0: box.x1, y0: box.y0, x1: box.x1 + L, y1: box.y1 };
}

// 两个矩形外接盒（AABB，轴对齐包围盒）边到边的最短距离，单位 mm；重叠时为 0。
function boxGapMm(a, b) { // @内部
  const dx = Math.max(0, a.x0 - b.x1, b.x0 - a.x1);
  const dy = Math.max(0, a.y0 - b.y1, b.y0 - a.y1);
  return Math.hypot(dx, dy);
}

function pinCountOf(item) { // @内部
  const n = Number(item && item.inst && item.inst.pinCount);
  return Number.isFinite(n) && n > 0 ? n : pinCountOfInstance((item && item.inst) || {});
}

function descOf(item) { // @内部
  return String((item && item.inst && item.inst.partDesc) || '');
}

// 小去耦/滤波陶瓷电容：C 开头或描述含电容/陶瓷，且是小容量陶瓷/贴片规格，排除大铝电解。
function isSmallDecap(item) { // @内部
  const sub = String(item.subKey || '');
  const desc = descOf(item);
  const isCap = /^C/i.test(sub) || desc.includes('电容') || desc.includes('陶瓷');
  if (!isCap) return false;
  const s = item.inst.sizeMm;
  const maxSide = Array.isArray(s) && s.length >= 2 ? Math.max(Number(s[0]) || 0, Number(s[1]) || 0) : Infinity;
  const kwSmall = /陶瓷|100nF|0\.1uF|0\.01uF|10uF/i.test(desc);
  return kwSmall || (maxSide > 0 && maxSide <= 8 && !desc.includes('电解'));
}

// 怕热铝电解电容：按描述含“电解”识别。
function isElectrolyticCap(item) { // @内部
  const desc = descOf(item);
  return desc.includes('电解') && (/^C/i.test(String(item.subKey || '')) || desc.includes('电容') || desc.includes('电解'));
}

// 功率/发热芯片：U 开头且脚数 >=3，或描述含稳压/降压/芯片。
function isPowerChip(item) { // @内部
  const sub = String(item.subKey || '');
  const desc = descOf(item);
  return (/^U/i.test(sub) && pinCountOf(item) >= 3) || desc.includes('芯片') || desc.includes('稳压') || desc.includes('降压');
}

function isGndText(s) { // @内部
  return /GND|地线|^0V$/i.test(String(s || ''));
}

function isPowerNetText(s) { // @内部
  return /5V|12V|VCC|VIN|VOUT|GND|VBAT|3V3|3\.3|DC_|VBUS|PWR|VDD/i.test(String(s || ''));
}

function isSignalOnlyNetText(s) { // @内部
  return /^(IO|GPIO|SDA|SCL|TX|RX|TXD|RXD|PWM|CS|MISO|MOSI|SCK|CLK|INT|EN|RST|ADC|DAC)\d*$/i.test(String(s || '').trim());
}

function findPackPorts(pack) { // @内部
  if (!pack || typeof pack !== 'object') return [];
  if (Array.isArray(pack.blockPorts) && pack.blockPorts.length) return pack.blockPorts;
  if (Array.isArray(pack.ports)) return pack.ports;
  return [];
}

// 根据解析后引脚上的 signalName / pinMap 找到对应的区块端口声明（含 maxCurrentA、type、direction 等）。
function portForPin(entry, pin) { // @内部
  if (!entry || !entry.pack) return null;
  const insts = Array.isArray(entry.pack.instances) ? entry.pack.instances : [];
  const inst = insts.find((x) => x && x.subKey === pin.subKey);
  if (!inst) return null;
  let portName = inst.pinMap && typeof inst.pinMap === 'object' ? inst.pinMap[String(pin.pinNumber)] : null;
  if (portName === null || portName === undefined || portName === '') portName = pin.signalName;
  if (portName === null || portName === undefined || portName === '') return null;
  const ports = findPackPorts(entry.pack);
  let port = ports.find((p) => p && typeof p === 'object' && p.name === portName);
  if (!port && Array.isArray(inst.ports)) port = inst.ports.find((p) => p && p.name === portName);
  return port ? { slotId: entry.plan.id, port } : null;
}

// 从引脚引用字符串（如 "块1.CIN_HF.1"、"S1.5V"、"S1.J1.2"）还原成 { slotId, subKey, pinNumber }。
function parsePinRefString(refRaw, slotResolved) { // @内部
  const ref = String(refRaw || '');
  const dot = ref.indexOf('.');
  if (dot <= 0) return [];
  const slotId = ref.slice(0, dot);
  const rest = ref.slice(dot + 1);
  const entry = slotResolved.find((e) => e.plan && e.plan.id === slotId);
  if (!entry || !entry.pack || !Array.isArray(entry.pack.instances)) return [];
  const insts = entry.pack.instances;
  const m2 = rest.match(/^([^.]+)\.(\d+)$/);
  if (m2) {
    const inst = insts.find((x) => x.subKey === m2[1]);
    return inst ? [{ slotId, subKey: inst.subKey, pinNumber: String(Number(m2[2])), signalName: inst.pinMap ? inst.pinMap[m2[2]] : null }] : [];
  }
  const m1 = rest.match(/^(\d+)$/);
  if (m1 && insts.length === 1) {
    const inst = insts[0];
    return [{ slotId, subKey: inst.subKey, pinNumber: String(Number(m1[1])), signalName: inst.pinMap ? inst.pinMap[m1[1]] : null }];
  }
  const out = [];
  const wanted = entry.pack.pinAliases && entry.pack.pinAliases[rest] ? entry.pack.pinAliases[rest] : rest;
  for (const inst of insts) {
    for (const [num, sig] of Object.entries(inst.pinMap || {})) {
      if (sig !== null && sig !== undefined && String(sig) === wanted) {
        out.push({ slotId, subKey: inst.subKey, pinNumber: String(num), signalName: sig });
      }
    }
  }
  return out;
}

// 汇总“每个物理脚属于哪条板级展开网络”以及每条网络连到的端口与电源/地属性。
// 优先使用 wiring.mjs 传入的 opts.resolvedNets；没有时退回到 plan.nets 与实例 pinMap 分组。
function buildNetContext(slotResolved, resolvedNetsOpt, planNets) { // @内部
  const pinNet = new Map();
  const netList = [];
  const makeNet = (name) => {
    const net = { name: String(name || ''), displayName: String(name || ''), pins: [], ports: [], isGnd: false, isPower: false, maxCurrentA: 0 };
    netList.push(net);
    return net;
  };
  const addPin = (net, pin) => {
    if (!pin || !pin.slotId || pin.subKey === undefined || pin.subKey === null || pin.pinNumber === undefined) return;
    const key = String(pin.slotId) + '#' + String(pin.subKey) + '#' + String(pin.pinNumber);
    if (pinNet.has(key)) return;
    const norm = { slotId: String(pin.slotId), subKey: String(pin.subKey), pinNumber: String(pin.pinNumber), signalName: pin.signalName ?? null };
    pinNet.set(key, net);
    net.pins.push(norm);
  };

  let src = resolvedNetsOpt;
  if (src instanceof Map) src = [...src.entries()].map(([name, pins]) => ({ name, pins }));
  if (Array.isArray(src) && src.length) {
    for (const n of src) {
      if (!n || typeof n !== 'object') continue;
      const net = makeNet(n.name);
      for (const rp of Array.isArray(n.pins) ? n.pins : []) addPin(net, rp);
    }
  } else {
    const pairs = Array.isArray(planNets) ? planNets : (planNets && typeof planNets === 'object'
      ? Object.entries(planNets).map(([name, pins]) => ({ name, pins })) : []);
    for (const n of pairs) {
      if (!n || !n.name || !Array.isArray(n.pins)) continue;
      const net = makeNet(n.name);
      for (const r of n.pins) {
        for (const p of parsePinRefString(r, slotResolved)) addPin(net, p);
      }
    }
    // 未被外部网络覆盖但 pinMap 标了端口名的脚，按“槽位内端口名”归成一组（区块虚拟包内部组即端口组）。
    for (const entry of slotResolved) {
      const insts = entry && entry.pack && Array.isArray(entry.pack.instances) ? entry.pack.instances : [];
      for (const inst of insts) {
        for (const [num, sig] of Object.entries(inst.pinMap || {})) {
          if (sig === null || sig === undefined || sig === '') continue;
          const key = String(entry.plan.id) + '#' + String(inst.subKey) + '#' + String(num);
          if (pinNet.has(key)) continue;
          let net = netList.find((x) => x.name === '__portgroup__' + entry.plan.id + '#' + String(sig));
          if (!net) net = makeNet('__portgroup__' + entry.plan.id + '#' + String(sig));
          addPin(net, { slotId: entry.plan.id, subKey: inst.subKey, pinNumber: num, signalName: sig });
        }
      }
    }
  }

  for (const net of netList) {
    const isPortGroup = net.name.startsWith('__portgroup__');
    net.displayName = isPortGroup ? String(net.name.split('#').pop() || net.name) : net.name;
    const seenPort = new Set();
    let hasPowerPort = false;
    for (const pin of net.pins) {
      const entry = slotResolved.find((e) => e.plan && e.plan.id === pin.slotId);
      const found = portForPin(entry, pin);
      if (found) {
        const pk = found.slotId + '|' + String(found.port.name || '');
        if (!seenPort.has(pk)) { seenPort.add(pk); net.ports.push(found); }
      }
      if (pin.signalName && isGndText(pin.signalName)) net.isGnd = true;
    }
    for (const x of net.ports) {
      const p = x.port;
      const cur = Number(p.maxCurrentA);
      if (Number.isFinite(cur) && cur > net.maxCurrentA) net.maxCurrentA = cur;
      if (String(p.type || '').toLowerCase() === 'power') {
        hasPowerPort = true;
        if (p.voltage === 0 || isGndText(p.name)) net.isGnd = true;
      }
    }
    if (isGndText(net.displayName)) net.isGnd = true;
    const sigOnly = isSignalOnlyNetText(net.displayName) && !isPowerNetText(net.displayName);
    net.isPower = !net.isGnd && !sigOnly && (isPowerNetText(net.displayName) || hasPowerPort);
    // 区块内部未引出外部命名的网络名是 NINT_哈希，直接显示太晦涩；改显示所连端口名（如 GND、5V_OUT）方便阅读。
    if (/^NINT_/.test(net.displayName) && net.ports.length) {
      net.displayName = [...new Set(net.ports.map((x) => String(x.port.name || '')).filter(Boolean))].join('/') || net.displayName;
    }
  }
  return { pinNet, netList };
}

// 按 FR-4 1oz 铜厚（铜箔约 35µm）外层保守档位向上取档（>3A 时按 1.0mm/A 斜率外推），返回参考下限线宽 mm。
function suggestTraceWidthMm(currentA) { // @内部
  for (const [maxA, w] of TRACE_WIDTH_STEPS) {
    if (currentA <= maxA + 1e-9) return w;
  }
  const extra = Math.ceil(((currentA - 3) * 1.0) * 10) / 10;
  return Math.round((2.0 + extra) * 10) / 10;
}

export function computeLayoutChecks(plan, slotResolved, layout, opts) { // @接口
  const empty = { warnings: [], layoutChecks: [] };
  try {
    if ((opts && opts.portCheck === false) || (plan && plan.options && plan.options.portCheck === false) || !layout || !Array.isArray(layout.placementsOut)) return empty;
    const o = opts || {};
    const p = plan && typeof plan === 'object' ? plan : {};
    const entries = Array.isArray(slotResolved) ? slotResolved : [];
    const entryBySlotIndex = new Map(entries.map((e) => [e.index, e]));
    const marginMm = Number.isFinite(Number(layout.marginMm)) ? Number(layout.marginMm) : 10;

    const items = [];
    for (const pl of layout.placementsOut) {
      if (!pl || !Array.isArray(pl.targetCenterMm) || pl.targetCenterMm.length < 2) continue;
      const cx = Number(pl.targetCenterMm[0]), cy = Number(pl.targetCenterMm[1]);
      if (!Number.isFinite(cx) || !Number.isFinite(cy)) continue;
      const entry = entryBySlotIndex.get(pl.slotIndex) || entries.find((e) => e.plan && e.plan.id === pl.slotId);
      const insts = (entry && entry.pack && Array.isArray(entry.pack.instances)) ? entry.pack.instances : [];
      const inst = insts.find((x) => x && x.subKey === pl.subKey) || insts[0];
      if (!inst || typeof inst !== 'object') continue;
      const [w, h] = sizeOfInst(inst);
      const deg = Number(pl.rotation) || 0;
      const box = boxOfCenter(cx, cy, w, h, deg);
      const conn = inst.connector && typeof inst.connector === 'object' && !Array.isArray(inst.connector) ? inst.connector : null;
      items.push({ slotId: pl.slotId, subKey: pl.subKey, key: String(pl.slotId) + '#' + String(pl.subKey), inst, conn, box, deg });
    }
    if (!items.length) return empty;

    const layoutChecks = [];
    const addCheck = (code, slotId, subKey, message, hint, extra) => { // @内部
      layoutChecks.push({ code, severity: 'warn', slotId: slotId ?? null, subKey: subKey ?? null, message, hint, ...(extra || {}) });
    };

    // Board outline estimate (local mm)
    let board = null;
    if (p.boardOutlineMm && Number.isFinite(Number(p.boardOutlineMm.widthMm)) && Number(p.boardOutlineMm.widthMm) > 0
      && Number.isFinite(Number(p.boardOutlineMm.heightMm)) && Number(p.boardOutlineMm.heightMm) > 0) {
      board = { x0: 0, y0: 0, x1: Number(p.boardOutlineMm.widthMm), y1: Number(p.boardOutlineMm.heightMm) };
    } else {
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (const it of items) {
        minX = Math.min(minX, it.box.x0); minY = Math.min(minY, it.box.y0);
        maxX = Math.max(maxX, it.box.x1); maxY = Math.max(maxY, it.box.y1);
      }
      board = { x0: minX - marginMm, y0: minY - marginMm, x1: maxX + marginMm, y1: maxY + marginMm };
    }

    // 1) Port front corridor blocked
    for (const it of items) {
      if (!it.conn || !EDGES.includes(it.conn.edge)) continue;
      const kind = typeof it.conn.kind === 'string' && it.conn.kind.trim() ? it.conn.kind.trim() : 'generic';
      const rawL = Number(it.conn.plugClearanceMm);
      const L = Number.isFinite(rawL) && rawL > 0 ? rawL : (DEFAULT_CLEARANCE[kind] || 12);
      const localVec = EDGE_VEC[it.conn.edge];
      const worldEdge = snapDir(localVec[0], localVec[1], it.deg);
      const corridor = corridorOf(it.box, worldEdge, L);
      const kindCn = KIND_CN[kind] || (kind === 'generic' ? '插口' : kind);
      const dirCn = EDGE_CN[worldEdge];
      for (const other of items) {
        if (other === it || other.key === it.key) continue;
        const { iw, ih } = overlapDims(corridor, other.box);
        if (iw > 0 && ih > 0 && (iw * ih > 1 || (iw > 0.5 && ih > 0.5))) {
          const depth = Math.min(L, (worldEdge === 'top' || worldEdge === 'bottom') ? ih : iw);
          const msg = `接口净空被挡：${it.slotId} 的 ${it.subKey}（${kindCn}）朝 ${dirCn} 开口前方需要 ${L}mm 净空，但被 ${other.slotId} 的 ${other.subKey} 挡住（重叠约 ${depth.toFixed(1)}mm 深）。插头/手或螺丝刀可能伸不进去。`;
          const hint = `用 slots[i].originMm（或 blocks 实例 originMm）把该接口往${dirCn}板边方向挪近板框、错开挡路的 ${other.slotId}，或调整 rotation / 包内位置，使开口正前方 ${L}mm 内无其它器件`;
          addCheck('PORT_FRONT_BLOCKED', it.slotId, it.subKey, msg, hint, { otherSlotId: other.slotId, otherSubKey: other.subKey });
        }
      }

      // 2) Port setback from board edge (USB / DC jack only)
      if (SETBACK_KINDS.has(kind)) {
        let d = 0;
        if (worldEdge === 'top') d = it.box.y0 - board.y0;
        else if (worldEdge === 'bottom') d = board.y1 - it.box.y1;
        else if (worldEdge === 'left') d = it.box.x0 - board.x0;
        else d = board.x1 - it.box.x1;
        if (Number.isFinite(d) && d > marginMm + 4) {
          const msg = `插座离板边过远：${it.slotId} 的 ${it.subKey}（${kindCn}）朝 ${EDGE_CN[worldEdge]} 开口，外框距该侧板框约 ${d.toFixed(1)}mm（已超过板边距 ${marginMm}mm + 4mm），可能有别的零件比它更靠近该侧板边或它缩在板内，插头可能插不到底或外壳开孔对不上。`;
          const hint = `用 originMm 把母座移到${EDGE_CN[worldEdge]}板边附近（母座焊盘留在板框内，壳体前嘴可探出板边 0.5~1mm，或核对 protrudeMm），并用 3D 预览核对插拔空间与外壳开孔`;
          addCheck('PORT_EDGE_SETBACK', it.slotId, it.subKey, msg, hint);
        }
      }
    }

    // 3) Instance bounding box overlaps (first 5 pairs)
    let overlapPairs = 0;
    for (let i = 0; i < items.length && overlapPairs < 5; i++) {
      for (let j = i + 1; j < items.length && overlapPairs < 5; j++) {
        const a = items[i], b = items[j];
        if (a.key === b.key) continue;
        const { iw, ih } = overlapDims(a.box, b.box);
        if (iw >= 1 && ih >= 1) {
          overlapPairs++;
          const msg = `元件外框重叠：${a.slotId} 的 ${a.subKey} 与 ${b.slotId} 的 ${b.subKey} 外接盒重叠约 ${iw.toFixed(1)}×${ih.toFixed(1)}mm，焊盘/丝印可能打架。`;
          const hint = `调整对应槽位或区块的 originMm 拉开间距，或检查模块包 sizeMm / 区块内 sizeMm、offsetMm 是否填得过大`;
          addCheck('INSTANCE_BOX_OVERLAP', a.slotId, a.subKey, msg, hint, { otherSlotId: b.slotId, otherSubKey: b.subKey });
        }
      }
    }

    // 4) Layout sprawl (global at most one)
    const slotPlanCount = Array.isArray(p.slots) ? p.slots.length : entries.length;
    const noSlotPlanDrop = slotPlanCount === entries.length;
    if (noSlotPlanDrop && (entries.length >= 2 || items.length >= 4)) {
      const sb = Array.isArray(layout.suggestedBoardMm) ? layout.suggestedBoardMm : [];
      const boardArea = Number(sb[0]) * Number(sb[1]);
      const totalArea = items.reduce((sum, it) => sum + (it.box.x1 - it.box.x0) * (it.box.y1 - it.box.y0), 0);
      const fillLow = items.length >= 4 && Number.isFinite(boardArea) && boardArea > 0 && (totalArea / boardArea) < 0.15;
      const gapX = Number(o.gapXMm), gapY = Number(o.gapYMm);
      if (marginMm > 15 || (Number.isFinite(gapX) && gapX > 25) || (Number.isFinite(gapY) && gapY > 28) || fillLow) {
        const msg = `板面布局偏散：板边距 ${marginMm}mm、槽位间距 gapXMm=${o.gapXMm ?? 14}/gapYMm=${o.gapYMm ?? 16}` + (fillLow && Number.isFinite(boardArea) ? `，器件外框面积仅占预估板面积（${sb[0]}×${sb[1]}mm）的 ${(totalArea / boardArea * 100).toFixed(1)}%` : '') + '。板边距或间距偏大/板面填充率低，板子被撑散、电源回路容易绕远路。';
        const hint = '建议减小 boardMarginMm（常用 8~12mm）/ gapXMm / gapYMm，或用各槽位 originMm 紧凑规划，电源按 输入→芯片→输出 成线排布';
        addCheck('LAYOUT_SPRAWL', null, null, msg, hint);
      }
    }

    // 以下 5~7 项是电路级布局/线宽提醒：同样只进 warnings 与 layoutChecks（severity:'warn'），绝不影响 ok/errors。
    const chipItems = items.filter(isPowerChip);
    // 5) 小去耦电容离它服务的芯片太远（盒边间距 > 8mm）
    const { pinNet, netList } = buildNetContext(entries, o.resolvedNets, p.nets);
    const pinNetsOfItem = (it) => { // @内部
      const set = new Set();
      const nPins = pinCountOf(it);
      for (let k = 1; k <= nPins; k++) {
        const n = pinNet.get(String(it.slotId) + '#' + String(it.subKey) + '#' + k);
        if (n) set.add(n);
      }
      return set;
    };
    const itemPinNets = new Map(items.map((it) => [it, pinNetsOfItem(it)]));
    for (const cap of items.filter(isSmallDecap)) {
      const capNets = itemPinNets.get(cap) || new Set();
      const matched = [];
      if (capNets.size > 0) {
        for (const chip of chipItems) {
          const chipNets = itemPinNets.get(chip) || new Set();
          let sharesPower = false, sharesGnd = false, chipHasGnd = false;
          for (const cn of chipNets) {
            if (cn.isGnd) chipHasGnd = true;
            if (!capNets.has(cn)) continue;
            if (cn.isGnd) sharesGnd = true;
            else if (cn.isPower) sharesPower = true;
          }
          // 电容跨接在芯片某电源/供电脚网络与共地网络之间时，也认定该非 GND 网为供电/滤波节点。
          if (!sharesPower && sharesGnd && (chipHasGnd || chipNets.size > 0)) {
            for (const cn of chipNets) {
              if (!cn.isGnd && capNets.has(cn)) { sharesPower = true; break; }
            }
          }
          if (sharesPower && (sharesGnd || !chipHasGnd)) matched.push(chip);
        }
      } else {
        // 退化兜底：完全没有网络归属信息时，仅当同槽位只有唯一候选芯片才配对，避免多芯片乱配误报。
        const sameSlot = chipItems.filter((c) => c.slotId === cap.slotId);
        if (sameSlot.length === 1) matched.push(sameSlot[0]);
      }
      if (!matched.length) continue;
      let bestChip = matched[0], bestGap = boxGapMm(cap.box, bestChip.box);
      for (const c of matched.slice(1)) {
        const d = boxGapMm(cap.box, c.box);
        if (d < bestGap) { bestGap = d; bestChip = c; }
      }
      if (bestGap > DECAP_MAX_GAP_MM) {
        const chipLabel = bestChip.slotId === cap.slotId ? bestChip.subKey : `${bestChip.slotId}.${bestChip.subKey}`;
        const msg = `去耦电容 ${cap.subKey} 离芯片 ${chipLabel} 盒边约 ${bestGap.toFixed(1)}mm（建议 ≤${DECAP_MAX_GAP_MM}mm）`;
        const hint = '用 partShiftMm 把它挪到芯片电源脚旁 3~5mm 内（保留电流回路短路径），挪完重跑 validate_wiring_table 确认无重叠';
        addCheck('DECOUPLING_CAP_FAR', cap.slotId, cap.subKey, msg, hint, { otherSlotId: bestChip.slotId, otherSubKey: bestChip.subKey });
      }
    }

    // 6) 怕热铝电解电容离发热芯片太近（全板范围盒边间距 < 5mm，等于 5mm 不报）
    for (const cap of items.filter(isElectrolyticCap)) {
      let bestHot = null, bestGap = Infinity;
      for (const hot of chipItems) {
        if (hot === cap) continue;
        const d = boxGapMm(cap.box, hot.box);
        if (d < bestGap) { bestGap = d; bestHot = hot; }
      }
      if (bestHot && bestGap < ELECTROLYTIC_MIN_GAP_MM) {
        const hotLabel = bestHot.slotId === cap.slotId ? bestHot.subKey : `${bestHot.slotId}.${bestHot.subKey}`;
        const msg = `铝电解电容 ${cap.subKey} 离发热芯片 ${hotLabel} 太近：盒边间距约 ${bestGap.toFixed(1)}mm（建议 ≥${ELECTROLYTIC_MIN_GAP_MM}mm，靠近热源长期烘烤易鼓包漏液）`;
        const hint = '用 partShiftMm 或 originMm 把铝电解电容往远离该发热芯片的方向挪开，使盒边间距 ≥5mm（尽量放在冷侧/上风向），挪完重跑 validate_wiring_table';
        addCheck('ELECTROLYTIC_NEAR_HOT', cap.slotId, cap.subKey, msg, hint, { otherSlotId: bestHot.slotId, otherSubKey: bestHot.subKey });
      }
    }

    // 7) 大电流电源/地网络线宽建议（默认按所连端口声明 maxCurrentA 的最大值保守估算，不按支路简单累加以免 GND 虚高）
    const traceWidthOff = (p.options && p.options.traceWidthCheck === false) || o.traceWidthCheck === false;
    if (!traceWidthOff) {
      const nonGndCands = [];
      let gndBest = null;
      for (const net of netList) {
        if (net.maxCurrentA <= 0) continue;
        if (net.isGnd) {
          // GND 只在估算电流 >=1.5A 才报，且整板最多报 1 条（挑电流最大的一条）。
          if (net.maxCurrentA < GND_MIN_CURRENT_A) continue;
          if (!gndBest || net.maxCurrentA > gndBest.currentA) gndBest = { net, currentA: net.maxCurrentA };
        } else if (net.isPower) {
          // 信号网络（IO/SDA/SCL/TX/RX/PWM 等）已在 isPower 里排除；这里要求 >=1A。
          if (net.maxCurrentA < TRACE_MIN_CURRENT_A) continue;
          nonGndCands.push({ net, currentA: net.maxCurrentA });
        }
      }
      if (gndBest) nonGndCands.push(gndBest);
      nonGndCands.sort((a, b) => (b.currentA - a.currentA) || String(a.net.displayName).localeCompare(String(b.net.displayName)));
      const seenNetNames = new Set();
      const traceItems = [];
      for (const cand of nonGndCands) {
        if (seenNetNames.has(cand.net.displayName)) continue;
        seenNetNames.add(cand.net.displayName);
        traceItems.push(cand);
        if (traceItems.length >= MAX_TRACE_WIDTH_ITEMS) break;
      }
      for (const { net, currentA } of traceItems) {
        const width = suggestTraceWidthMm(currentA);
        const wTxt = width.toFixed(1);
        const msg = `网络 ${net.displayName} 预估电流约 ${currentA.toFixed(1)}A，自动布线细线可能偏细，建议最小线宽约 ${wTxt}mm（1oz 铜保守估算）`;
        const hint = `自动布线后在嘉立创EDA里把该网络主干线宽改到 ≥${wTxt}mm 并跑 DRC（设计规则检查，查线距和短路）确认间距没违规；不要一键把所有细线拉得很粗以免间距告警暴增`;
        addCheck('POWER_TRACE_WIDTH', null, null, msg, hint, { net: net.displayName, estimatedCurrentA: Math.round(currentA * 100) / 100, suggestedWidthMm: width });
      }
    }

    const warnings = layoutChecks.map((c) => c.message + '（建议：' + c.hint + '）');
    return { warnings, layoutChecks };
  } catch {
    return empty;
  }
}
