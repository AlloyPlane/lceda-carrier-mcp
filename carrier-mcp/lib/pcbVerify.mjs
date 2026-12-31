import { repairViaBridges } from './viaBridge.mjs';

export const MIL = 39.37007874015748; // @接口

export function distPtSeg(px, py, x1, y1, x2, y2) { // @接口
  const dx = x2 - x1, dy = y2 - y1, l2 = dx * dx + dy * dy;
  let t = l2 > 0 ? ((px - x1) * dx + (py - y1) * dy) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function cross(ax, ay, bx, by) { return ax * by - ay * bx; } // @内部

function nodeXY(n) { // @内部
  const x = n.shape === 'rect' ? n.cx : (n.x1 + n.x2) / 2;
  const y = n.shape === 'rect' ? n.cy : (n.y1 + n.y2) / 2;
  return { x: +Number(x).toFixed(3), y: +Number(y).toFixed(3) };
}

function groupXY(g) { // @内部
  if (g.pads.length && g.pads[0]) {
    const pn = g.nodes.find((n) => n.kind === 'P');
    if (pn) return nodeXY(pn);
  }
  return nodeXY(g.nodes[0]);
}

export function distSegSeg(ax1, ay1, ax2, ay2, bx1, by1, bx2, by2) { // @接口
  const o1 = cross(ax2 - ax1, ay2 - ay1, bx1 - ax1, by1 - ay1);
  const o2 = cross(ax2 - ax1, ay2 - ay1, bx2 - ax1, by2 - ay1);
  const o3 = cross(bx2 - bx1, by2 - by1, ax1 - bx1, ay1 - by1);
  const o4 = cross(bx2 - bx1, by2 - by1, ax2 - bx1, ay2 - by1);
  if (((o1 > 0 && o2 < 0) || (o1 < 0 && o2 > 0)) && ((o3 > 0 && o4 < 0) || (o3 < 0 && o4 > 0))) return 0;
  if (distPtSeg(ax1, ay1, bx1, by1, bx2, by2) < 1e-9 || distPtSeg(ax2, ay2, bx1, by1, bx2, by2) < 1e-9 ||
      distPtSeg(bx1, by1, ax1, ay1, ax2, ay2) < 1e-9 || distPtSeg(bx2, by2, ax1, ay1, ax2, ay2) < 1e-9) return 0;
  return Math.min(
    distPtSeg(ax1, ay1, bx1, by1, bx2, by2), distPtSeg(ax2, ay2, bx1, by1, bx2, by2),
    distPtSeg(bx1, by1, ax1, ay1, ax2, ay2), distPtSeg(bx2, by2, ax1, ay1, ax2, ay2)
  );
}

export function segRectDist(x1, y1, x2, y2, cx, cy, w, h) { // @内部
  const rx0 = cx - w / 2, rx1 = cx + w / 2, ry0 = cy - h / 2, ry1 = cy + h / 2;
  const inside = (x, y) => x >= rx0 && x <= rx1 && y >= ry0 && y <= ry1;
  if (inside(x1, y1) || inside(x2, y2)) return 0;
  const edges = [[rx0, ry0, rx1, ry0], [rx1, ry0, rx1, ry1], [rx1, ry1, rx0, ry1], [rx0, ry1, rx0, ry0]];
  let best = Infinity;
  for (const [ax1, ay1, ax2, ay2] of edges) {
    const d = distSegSeg(x1, y1, x2, y2, ax1, ay1, ax2, ay2);
    if (d < best) best = d;
  }
  return best;
}

export function padShapeMm(p = {}) { // @接口
  const raw = p.pad !== undefined ? p.pad : p.padRaw;
  const pr = typeof raw === 'string' ? safeJsonParse(raw) : raw;
  let shape = null;
  if (Array.isArray(pr)) {
    if (pr[0] === 'RECT') shape = { kind: 'rect', w: pr[1] / MIL, h: pr[2] / MIL };
    else if (pr[0] === 'ELLIPSE') {
      const w = pr[1] < 20 ? pr[1] : pr[1] / MIL;
      const h = pr[2] < 20 ? pr[2] : pr[2] / MIL;
      if (Math.abs(w - h) < 0.05) shape = { kind: 'circle', r: w / 2 };
      else shape = { kind: 'rect', w, h };
    }
  }
  if (!shape) {
    if (p.shape === 'rect' || (!p.r && (p.w || p.h))) shape = { kind: 'rect', w: p.w || p.h || 1.64, h: p.h || p.w || 1.64 };
    else shape = { kind: 'circle', r: p.r || (p.w ? p.w / 2 : 0.82) };
  }
  const rot = Number(p.rot || 0) % 180;
  if (rot !== 0 && shape.kind === 'rect') return { kind: 'rect', w: shape.h, h: shape.w };
  return shape;
}

function safeJsonParse(s) {
  try { return JSON.parse(s); } catch { return null; }
}

// Protel2 网表格式：器件块 [...]，网络块 ( NETNAME \n DES-PIN MODEL-PIN Passive \n ... )；未入块的脚即 NC/未连接。
export function parseProtel2Netlist(text) { // @接口
  const pinToNet = {};
  const nets = [];
  if (typeof text !== 'string' || !text) return { ok: false, netCount: 0, pinCount: 0, nets, pinToNet };
  const re = /\(\s*([^\s(){}[\]]+)\s+([\s\S]*?)\)/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    const name = m[1].trim().toUpperCase();
    if (!name) continue;
    const lines = m[2].trim().split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    if (!lines.length) continue;
    const pins = [];
    let allValid = true;
    for (const ln of lines) {
      const tok = ln.split(/\s+/)[0];
      if (/[()[\]]/.test(tok)) { allValid = false; break; }
      const dash = tok.lastIndexOf('-');
      if (dash <= 0 || dash >= tok.length - 1) { allValid = false; break; }
      const des = tok.slice(0, dash), num = tok.slice(dash + 1);
      pins.push({ designator: des, pinNumber: num, key: des + ':' + num });
    }
    if (!allValid || !pins.length) continue;
    for (const p of pins) pinToNet[p.key] = name;
    nets.push({ name, pins: pins.map((p) => p.designator + '.' + p.pinNumber) });
  }
  const pinCount = Object.keys(pinToNet).length;
  return { ok: pinCount > 0, netCount: nets.length, pinCount, nets, pinToNet };
}

function padKeyOf(p) {
  const des = p.designator !== undefined ? p.designator : p.des;
  const num = p.pinNumber !== undefined ? p.pinNumber : (p.num !== undefined ? p.num : p.padNumber);
  return { des: String(des), num: String(num), key: String(des) + ':' + String(num) };
}

export function compareNetlists(protelTextOrParsed, pcbPads = []) { // @接口
  const parsed = typeof protelTextOrParsed === 'string'
    ? parseProtel2Netlist(protelTextOrParsed)
    : protelTextOrParsed;
  const pinToNet = (parsed && parsed.pinToNet) || {};
  const mismatches = [], missingInSch = [];
  const pcbSeen = new Set();
  let checked = 0;
  for (const p of (pcbPads || [])) {
    const { des, num, key } = padKeyOf(p);
    if (des === 'undefined') continue;
    pcbSeen.add(key);
    const sn = pinToNet[key];
    const pn = String(p.net || '').trim().toUpperCase();
    if (sn === undefined) {
      if (pn) missingInSch.push({ code: 'NETLIST_MISSING_IN_SCH', designator: des, pinNumber: num, pcbNet: pn, schNet: '', hint: 'PCB 焊盘有网络 ' + pn + ' 但原理图该脚无网络：核对封装脚号映射或用 importChanges 从原理图同步网络，勿在 PCB 手工乱改网络名掩盖问题' });
      continue;
    }
    checked++;
    if (sn !== pn) mismatches.push({ code: 'NETLIST_PIN_MISMATCH', designator: des, pinNumber: num, schNet: sn, pcbNet: pn || '(NC)', hint: '该脚原理图网络为 ' + sn + '，PCB 焊盘网络为 ' + (pn || '(NC)') + '：检查接线表与焊盘网络绑定，或执行原理图更新 PCB（importChanges）' });
  }
  const extraInSch = [];
  for (const [key, net] of Object.entries(pinToNet)) {
    if (!pcbSeen.has(key)) {
      const idx = key.lastIndexOf(':');
      extraInSch.push({ code: 'NETLIST_EXTRA_IN_SCH', designator: key.slice(0, idx), pinNumber: key.slice(idx + 1), schNet: net, hint: '原理图存在 ' + key.replace(':', '.') + '（网络 ' + net + '）但 PCB 找不到该位号脚号：确认器件已放置到 PCB 或已执行 importChanges' });
    }
  }
  return {
    ok: Boolean(parsed && parsed.ok) && mismatches.length === 0 && missingInSch.length === 0 && extraInSch.length === 0,
    netlistParsed: Boolean(parsed && parsed.ok),
    checked,
    mismatches,
    missingInSch,
    extraInSch
  };
}

// 焊盘跨层导通规则：插件孔壁镀铜（layer=12 或 met=true）连接 L1/L2；SMD 贴片焊盘只在自己所在层；非金属化孔不参与铜皮导电。
function padLayers(p) { // @内部
  if (p.throughHole === true) return [1, 2];
  if (p.met === false && !p.net) return [];
  if (Array.isArray(p.layers) && p.layers.length) return p.layers;
  if (p.plated === true || p.met === true || Number(p.layer) === 12) return [1, 2];
  return [Number(p.layer) === 2 ? 2 : 1];
}

function buildCopperNodes(input) { // @内部
  const nodes = [];
  for (const t of (input.tracks || [])) {
    if (t.layer !== 1 && t.layer !== 2) continue;
    nodes.push({ kind: 'T', shape: 'seg', net: String(t.net || '').toUpperCase(), layers: [t.layer], x1: t.x1, y1: t.y1, x2: t.x2, y2: t.y2, r: (t.w || 0.3) / 2, label: 'T' + t.layer + '(' + t.x1 + ',' + t.y1 + ')' });
  }
  for (const v of (input.vias || [])) {
    const r = (v.d || v.diameter || 0.61) / 2;
    nodes.push({ kind: 'V', shape: 'seg', net: String(v.net || '').toUpperCase(), layers: [1, 2], x1: v.x, y1: v.y, x2: v.x, y2: v.y, r, label: 'V(' + v.x + ',' + v.y + ')' });
  }
  const pads = [];
  for (const p of (input.pads || [])) {
    const layers = padLayers(p);
    if (!layers.length) continue;
    const { des, num, key } = padKeyOf(p);
    const shape = padShapeMm(p);
    const net = String(p.net || '').toUpperCase();
    const node = shape.kind === 'rect'
      ? { kind: 'P', shape: 'rect', net, layers, cx: p.x, cy: p.y, w: shape.w, h: shape.h, label: des + '.' + num, padKey: key }
      : { kind: 'P', shape: 'seg', net, layers, x1: p.x, y1: p.y, x2: p.x, y2: p.y, r: shape.r, label: des + '.' + num, padKey: key };
    nodes.push(node);
    pads.push(node);
  }
  return { nodes, pads };
}

function pairAllowed(a, b, groups) { // @内部
  if (!Array.isArray(groups)) return false;
  return groups.some((g) => Array.isArray(g) && g.map((x) => String(x).toUpperCase()).includes(a) && g.map((x) => String(x).toUpperCase()).includes(b));
}

function buildCopperIslands(input) { // @内部
  const { nodes, pads } = buildCopperNodes(input);
  const pinToNet = input.pinToNet || null;
  const effNetOf = (n) => {
    if (!pinToNet) return n.net || '';
    return Object.prototype.hasOwnProperty.call(pinToNet, n.padKey) ? pinToNet[n.padKey] : '';
  };
  const eps = input.tolMm !== undefined ? input.tolMm : 0.005;
  const N = nodes.length;
  for (let i = 0; i < N; i++) nodes[i].idx = i;
  const par = Array.from({ length: N }, (_, i) => i);
  const find = (i) => par[i] === i ? i : (par[i] = find(par[i]));
  const uni = (a, b) => { const ra = find(a), rb = find(b); if (ra !== rb) par[rb] = ra; };

  const touch = (A, B) => { // @内部
    if (!A.layers.some((l) => B.layers.includes(l))) return false;
    if (A.shape === 'seg' && B.shape === 'seg') {
      return distSegSeg(A.x1, A.y1, A.x2, A.y2, B.x1, B.y1, B.x2, B.y2) <= A.r + B.r + eps;
    }
    if (A.shape === 'seg' && B.shape === 'rect') {
      return segRectDist(A.x1, A.y1, A.x2, A.y2, B.cx, B.cy, B.w, B.h) <= A.r + eps;
    }
    if (A.shape === 'rect' && B.shape === 'seg') {
      return segRectDist(B.x1, B.y1, B.x2, B.y2, A.cx, A.cy, A.w, A.h) <= B.r + eps;
    }
    const dx = Math.max(0, Math.abs(A.cx - B.cx) - (A.w + B.w) / 2);
    const dy = Math.max(0, Math.abs(A.cy - B.cy) - (A.h + B.h) / 2);
    return Math.hypot(dx, dy) <= eps;
  };
  for (let i = 0; i < N; i++) for (let j = i + 1; j < N; j++) if (touch(nodes[i], nodes[j])) uni(i, j);

  const groups = new Map();
  for (let i = 0; i < N; i++) {
    const r = find(i);
    if (!groups.has(r)) groups.set(r, { root: r, nodes: [], pads: [], nets: new Set() });
    const g = groups.get(r);
    g.nodes.push(nodes[i]);
    if (nodes[i].kind === 'P') {
      g.pads.push(nodes[i].label);
      const en = effNetOf(nodes[i]);
      if (en) g.nets.add(en);
    }
  }
  return { groups, pads, find: (i) => find(i), effNetOf };
}

export function checkCopperGeometry(input = {}) { // @接口
  const { groups, pads, find, effNetOf } = buildCopperIslands(input);
  const shorts = [];
  for (const g of groups.values()) {
    const nets = [...g.nets];
    if (nets.length < 2) continue;
    let hasUnallowedPair = false;
    for (let i = 0; i < nets.length && !hasUnallowedPair; i++) {
      for (let j = i + 1; j < nets.length; j++) {
        if (!pairAllowed(nets[i], nets[j], input.allowedSharedNetGroups)) { hasUnallowedPair = true; break; }
      }
    }
    if (hasUnallowedPair) shorts.push({ code: 'COPPER_SHORT', ...groupXY(g), nets, pads: g.pads.slice(0, 50), message: '不同原理图网络的焊盘落进同一几何铜皮岛（短路）：' + nets.join(' / '), hint: '删除造成跨网搭接的多余走线/过孔或拉开间距后重布涉及网络；不要依赖改网络名消除报错' });
  }

  const netRoots = new Map();
  const netPadLabels = new Map();
  const netFirstPos = new Map();
  for (const p of pads) {
    const en = effNetOf(p);
    if (!en) continue;
    if (!netRoots.has(en)) { netRoots.set(en, new Set()); netPadLabels.set(en, []); netFirstPos.set(en, nodeXY(p)); }
    netRoots.get(en).add(find(p.idx));
    netPadLabels.get(en).push(p.label);
  }
  const opens = [];
  for (const [net, roots] of netRoots.entries()) {
    if (roots.size > 1) opens.push({ code: 'COPPER_OPEN', ...netFirstPos.get(net), net, islandCount: roots.size, padCount: netPadLabels.get(net).length, pads: netPadLabels.get(net).slice(0, 50), hint: '网络 ' + net + ' 被拆成 ' + roots.size + ' 个互不导通的铜岛：检查过孔是否点接触断连（可开 autoBridgeVias）、换层处是否漏打过孔或走廊被堵需改道' });
  }
  opens.sort((a, b) => a.net.localeCompare(b.net));
  return { ok: shorts.length === 0 && opens.length === 0, shorts, opens, islandCount: groups.size };
}

export function analyzePowerRailSafety(input = {}) { // @接口
  const powerPrefix = input.powerPrefix !== undefined ? input.powerPrefix : '5V_';
  const { groups } = buildCopperIslands(input);
  const powerRailShorts = [];
  if (powerPrefix) {
    for (const g of groups.values()) {
      const pNets = [...g.nets].filter((n) => n.startsWith(powerPrefix));
      if (pNets.length >= 2) {
        powerRailShorts.push({ code: 'POWER_RAIL_SHORT', ...groupXY(g), nets: pNets, pads: g.pads.slice(0, 50), severity: 'critical', message: '多个不同 ' + powerPrefix + ' 电源支路被铜皮并进同一个导通岛：' + pNets.join('、') + '，严禁直接共铜', hint: '安全红线：立即拆除使这些 5V_ 支路相连的走线/过孔（各支路正极只允许共 GND），改从各自独立电源端子单独走线' });
      }
    }
  }
  const domainWarnings = [];
  if (Array.isArray(input.powerDomains) && input.powerDomains.length) {
    domainWarnings.push('分离供电域提醒（来自规划声明）：' + input.powerDomains.map((d) => Array.isArray(d) ? d.join('+') : String(d)).join(' | ') + '；请人工确认跳帽/供电选择配置正确，未把应分离的电源域短接。');
  }
  return { powerRailShorts, domainWarnings, warnings: [...powerRailShorts.map((s) => s.message), ...domainWarnings] };
}

export function checkM3Clearance(input = {}) { // @接口
  const tracks = input.tracks || [];
  const vias = input.vias || [];
  const m3 = input.m3 || [];
  const minClearMm = input.minClearMm !== undefined ? Number(input.minClearMm) : 4.0;
  const violations = [];
  m3.forEach((h, hi) => {
    const hx = Array.isArray(h) ? Number(h[0]) : Number(h.x);
    const hy = Array.isArray(h) ? Number(h[1]) : Number(h.y);
    for (const t of tracks) {
      const w = t.w || t.wMm || 0.3;
      const d = distPtSeg(hx, hy, t.x1, t.y1, t.x2, t.y2);
      const req = minClearMm + w / 2;
      if (d < req - 1e-4) violations.push({ code: 'M3_CLEARANCE', type: 'track', x: hx, y: hy, net: t.net || '', layer: t.layer, holeIndex: hi, holeX: hx, holeY: hy, distanceMm: +d.toFixed(3), requiredMm: +req.toFixed(3), message: '走线距 M3 孔心 ' + d.toFixed(2) + 'mm，小于要求 ' + req.toFixed(2) + 'mm', hint: '将该网络走线向外侧改道，使线边缘距孔心 ≥' + minClearMm + 'mm（线中心距孔心 ≥4+w/2 mm）' });
    }
    for (const v of vias) {
      const r = (v.d || v.diameter || 0.61) / 2;
      const d = Math.hypot(v.x - hx, v.y - hy);
      const req = minClearMm + r;
      if (d < req - 1e-4) violations.push({ code: 'M3_CLEARANCE', type: 'via', x: v.x, y: v.y, net: v.net || '', holeIndex: hi, holeX: hx, holeY: hy, distanceMm: +d.toFixed(3), requiredMm: +req.toFixed(3), message: '过孔距 M3 孔心 ' + d.toFixed(2) + 'mm，小于要求 ' + req.toFixed(2) + 'mm', hint: '把该过孔移离 M3 孔位或改在离安装孔更远的位置换层' });
    }
  });
  return { ok: violations.length === 0, minClearMm, violations };
}

// 丝印脚号核对（四重核对第四重）：我们生成的信号名丝印必须落在对应焊盘旁，文字与该焊盘信号一致、不缺、不压铜。
// expect 来自布局 placements 的 padNames：[{ designator, pinNumber, label }]；为 null/undefined 表示本次不做（如单独重布线）。
export function checkSilkLabels(silks = [], pads = [], expect = null, opts = {}) { // @接口
  const skipped = { ok: true, skipped: true, checked: 0, mismatches: [], missing: [], overPads: [] };
  if (expect === null || expect === undefined) return skipped;
  const maxDistMm = Number(opts.maxDistMm || 8);
  const norm = (s) => String(s ?? '').trim().toUpperCase();
  const padKey = (des, num) => String(des).toUpperCase() + '|' + String(num);
  const expectByPad = new Map();
  for (const e of expect) if (e && e.designator && e.pinNumber !== undefined && e.label) expectByPad.set(padKey(e.designator, e.pinNumber), String(e.label));
  if (!expectByPad.size) return skipped;
  const padByIdx = new Map();
  for (const p of pads) if (p && p.des !== undefined) padByIdx.set(padKey(p.des, p.num), p);
  const wantedTexts = new Set([...expectByPad.values()].map(norm));
  const mismatches = [], missing = [], overPads = [];
  const matched = new Map();
  let checked = 0;
  for (const s of silks) {
    if (!s || typeof s.x !== 'number' || typeof s.y !== 'number') continue;
    if (s.layer !== undefined && s.layer !== null && Number(s.layer) !== 3) continue;
    const text = norm(s.text);
    if (!wantedTexts.has(text)) continue;
    checked++;
    let best = null;
    for (const [k, label] of expectByPad) {
      const p = padByIdx.get(k);
      if (!p) continue;
      const d = Math.hypot(p.x - s.x, p.y - s.y);
      if (!best || d < best.d) best = { k, label, d, pad: p };
    }
    if (!best) continue;
    if (norm(best.label) !== text) {
      mismatches.push({ code: 'SILK_LABEL_MISALIGNED', text: String(s.text), pad: best.k.replace('|', '.'), expected: best.label, x: s.x, y: s.y, distanceMm: +best.d.toFixed(3) });
      continue;
    }
    const prev = matched.get(best.k);
    if (!prev || best.d < prev.d) matched.set(best.k, { d: best.d });
    for (const [k, p] of padByIdx) {
      if (k === best.k) continue;
      const shape = padShapeMm(p);
      const halfW = shape.kind === 'rect' ? shape.w / 2 : shape.r, halfH = shape.kind === 'rect' ? shape.h / 2 : shape.r;
      if (Math.abs(s.x - p.x) <= halfW && Math.abs(s.y - p.y) <= halfH) {
        overPads.push({ code: 'SILK_OVER_PAD', text: String(s.text), pad: k.replace('|', '.'), padLabel: expectByPad.get(k) || '', x: s.x, y: s.y });
      }
    }
  }
  for (const [k, label] of expectByPad) {
    const p = padByIdx.get(k);
    if (!p) continue;
    const m = matched.get(k);
    if (!m) missing.push({ code: 'SILK_LABEL_MISSING', pad: k.replace('|', '.'), label, x: p.x, y: p.y });
    else if (m.d > maxDistMm) missing.push({ code: 'SILK_LABEL_FAR', pad: k.replace('|', '.'), label, x: p.x, y: p.y, distanceMm: +m.d.toFixed(3) });
  }
  return { ok: mismatches.length === 0 && missing.length === 0 && overPads.length === 0, skipped: false, checked, mismatches, missing, overPads };
}

export function buildPcbVerification(snapshot = {}, opts = {}) { // @接口
  const bridgedSegments = opts.bridgedSegments || 0;
  const drcTotal = snapshot.drcTotal !== undefined && snapshot.drcTotal !== null ? Number(snapshot.drcTotal) : (snapshot.drcState ? null : 0);
  const noConnectionCount = snapshot.noConnectionCount !== undefined
    ? snapshot.noConnectionCount
    : (snapshot.drcViolations || []).filter((v) => /no connection/i.test(String(v.errorType || ''))).length;
  const drcOk = opts.runDrc === false ? true : (drcTotal === 0 || (drcTotal === null && String(snapshot.drcState).toLowerCase() === 'passed'));

  let netCmp;
  if (opts.wantNetlist === false || snapshot.netlistSkipped) {
    netCmp = { ok: true, skipped: true, checked: 0, mismatches: [], missingInSch: [], extraInSch: [] };
  } else {
    netCmp = compareNetlists(snapshot.netlistProtel || '', snapshot.pads || []);
    if (!snapshot.netlistProtel) netCmp.ok = false;
  }

  const m3Merged = [...(snapshot.m3 || []), ...(opts.m3Holes || [])];
  const copperInput = {
    tracks: snapshot.tracks || [],
    vias: snapshot.vias || [],
    pads: snapshot.pads || [],
    pinToNet: opts.pinToNet || null,
    allowedSharedNetGroups: opts.allowedSharedNetGroups || null
  };
  const geom = checkCopperGeometry(copperInput);
  const m3 = checkM3Clearance({ tracks: snapshot.tracks || [], vias: snapshot.vias || [], m3: m3Merged, minClearMm: opts.m3MinClearMm || 4.0 });
  const power = analyzePowerRailSafety({ ...copperInput, powerPrefix: opts.powerPrefix !== undefined ? opts.powerPrefix : '5V_', powerDomains: opts.powerDomains || null });

  const drcViolations = (snapshot.drcViolations || []).slice(0, 50).map((v) => {
    const isNoConn = /no connection/i.test(String(v.errorType || v.ruleName || ''));
    return {
      code: isNoConn ? 'DRC_NO_CONNECTION' : 'DRC_VIOLATION',
      ...v,
      hint: isNoConn
        ? '未连接：若位置在过孔/焊盘处且铜线端点贴在孔心，多为点接触断连，可开 autoBridgeVias 或补一小段共线重叠线；否则补连该网络断点'
        : '按嘉立创 DRC 规则类型与坐标 (x,y mm) 局部调整线宽/间距/过孔位置后重跑 auto_route_pcb'
    };
  });

  const warnings = [];
  const issues = [];
  const issueCounts = {};
  const pushIssue = (obj) => { issueCounts[obj.code] = (issueCounts[obj.code] || 0) + 1; if (issues.length < 120) issues.push(obj); };
  if (!drcOk) {
    warnings.push('DRC 未通过：违规 ' + (drcTotal === null ? '未知' : drcTotal) + ' 条，其中 No Connection（未连接）' + noConnectionCount + ' 条');
    if (!drcViolations.length) pushIssue({ code: 'DRC_VIOLATION', severity: 'error', message: 'DRC 未通过（共 ' + drcTotal + ' 条）', hint: '调用 run_eda_js 执行 pcb_Drc.getDrcResult() 获取违规明细坐标' });
  }
  for (const v of drcViolations) pushIssue({ severity: 'error', ...v, message: (v.ruleName || '') + ' / ' + (v.errorType || '') });
  if (!netCmp.ok) {
    warnings.push(!snapshot.netlistProtel && !snapshot.netlistSkipped
      ? '原理图 Protel2 网表读取失败，逐脚网络核对未完成' + (snapshot.netlistErr ? '：' + snapshot.netlistErr : '')
      : '原理图与 PCB 网络核对未通过：不一致 ' + netCmp.mismatches.length + ' 脚，PCB 有网而原理图无网 ' + netCmp.missingInSch.length + ' 脚，原理图脚在 PCB 缺失 ' + netCmp.extraInSch.length + ' 脚');
    if (!snapshot.netlistProtel && !snapshot.netlistSkipped) {
      pushIssue({ code: 'NETLIST_READ_FAILED', severity: 'error', message: '原理图 Protel2 网表读取失败', hint: '确认原理图页 pageUuid 可正常打开（dmt_EditorControl.openDocument(pageUuid) + waitForDocumentReady），检查 netlistErr 字段' });
    }
  }
  for (const m of netCmp.mismatches) pushIssue({ severity: 'error', ...m, message: m.designator + '.' + m.pinNumber + ' 网络不符：原理图 ' + m.schNet + ' vs PCB ' + m.pcbNet });
  for (const m of netCmp.missingInSch) pushIssue({ severity: 'error', ...m, message: m.designator + '.' + m.pinNumber + ' 在 PCB 有网 ' + m.pcbNet + ' 但原理图无网' });
  for (const m of netCmp.extraInSch) pushIssue({ severity: 'error', ...m, message: m.designator + '.' + m.pinNumber + ' 在原理图有网 ' + m.schNet + ' 但 PCB 缺失' });
  if (geom.shorts.length) warnings.push('纯铜皮几何检查发现 ' + geom.shorts.length + ' 处不同网络共铜短路岛');
  for (const s of geom.shorts) pushIssue({ severity: 'critical', ...s });
  if (geom.opens.length) warnings.push('纯铜皮几何检查发现 ' + geom.opens.length + ' 个网络被拆成多个不导通铜岛（断路）');
  for (const o of geom.opens) pushIssue({ severity: 'error', ...o, message: '网络 ' + o.net + ' 几何断路（' + o.islandCount + ' 个铜岛）' });
  if (!m3.ok) warnings.push('M3 安装孔净距违规 ' + m3.violations.length + ' 处（铜皮距孔心需 ≥' + m3.minClearMm + 'mm）');
  for (const v of m3.violations) pushIssue({ severity: 'error', ...v });
  for (const w of power.warnings) warnings.push(w);
  for (const s of power.powerRailShorts) pushIssue({ severity: 'critical', ...s });
  const silk = checkSilkLabels(snapshot.silks || [], snapshot.pads || [], opts.silkExpect === undefined ? null : opts.silkExpect, { maxDistMm: opts.silkMaxDistMm });
  if (!silk.skipped) {
    for (const m of silk.mismatches) pushIssue({ severity: 'error', ...m, message: '丝印 "' + m.text + '" 落在焊盘 ' + m.pad + ' 旁，但该焊盘信号是 ' + m.expected + '（丝印与焊盘错位）', hint: '器件可能在丝印生成后被移动或封装脚号与模块包不一致；重新按位号摆位后重出丝印，并对照实物丝印核对该封装脚号' });
    for (const m of silk.missing) pushIssue({ severity: 'error', ...m, message: '焊盘 ' + m.pad + '（' + m.label + '）旁没有找到对应丝印' + (m.distanceMm !== undefined ? '（最近一处距 ' + m.distanceMm + 'mm）' : ''), hint: '检查 options.silk 是否被关闭或丝印创建失败；重新出板生成丝印后再核对' });
    for (const m of silk.overPads) pushIssue({ severity: 'error', ...m, message: '丝印 "' + m.text + '" 压在焊盘 ' + m.pad + '（' + (m.padLabel || '无信号') + '）的铜皮上，焊接后会被遮住或切掉', hint: '加大 labelOffsetMm 或调整器件摆位，让丝印文字离开焊盘铜面' });
    if (!silk.ok) warnings.push('丝印脚号核对未通过：错位 ' + silk.mismatches.length + ' 处、缺失 ' + silk.missing.length + ' 处、压焊盘 ' + silk.overPads.length + ' 处');
  }

  const ok = Boolean(drcOk && netCmp.ok && geom.ok && m3.ok && power.powerRailShorts.length === 0 && silk.ok);
  return {
    ok,
    drcState: snapshot.drcState !== undefined ? snapshot.drcState : null,
    drcTotal,
    drcOk,
    noConnectionCount,
    drcByType: snapshot.drcByType || {},
    drcViolations,
    netlistChecked: netCmp.checked,
    netlistMismatches: netCmp.mismatches,
    netlistMissingInSch: netCmp.missingInSch,
    netlistExtraInSch: netCmp.extraInSch,
    netlistOk: netCmp.ok,
    geometryShorts: geom.shorts,
    geometryOpens: geom.opens,
    geometryOk: geom.ok,
    m3Violations: m3.violations,
    m3Ok: m3.ok,
    powerRailShorts: power.powerRailShorts,
    powerWarnings: power.domainWarnings,
    silkLabels: silk,
    bridgedSegments,
    issues,
    issueCounts,
    warnings
  };
}

// EDA 内采集精简快照：只回传必要字段与 mm 坐标（网络名统一大写），避免触及 invoke 8MB 返回上限。
export const PCB_VERIFY_COLLECT_BODY = [ // @接口
  'const A = __CLI__.args || {};',
  'const MIL = 39.37007874015748;',
  'const sleep = (ms) => new Promise((r) => setTimeout(r, ms));',
  'const r4 = (v) => +(v).toFixed(4);',
  'function safeGet(o, k, dflt) { try { return o && typeof o[k] === "function" ? o[k]() : dflt; } catch (e) { return dflt; } }',
  'function safePad(o) { try { const v = o.getState_Pad(); return v ? JSON.parse(JSON.stringify(v)) : null; } catch (e) { return null; } }',
  'let pcbUuid = A.pcbUuid || null, schUuid = A.schematicUuid || null, pageUuid = A.pageUuid || null;',
  'if (!pcbUuid || !schUuid || !pageUuid) {',
  '  try {',
  '    const bs = (await eda.dmt_Board.getAllBoardsInfo()) || [];',
  '    const b = bs.find((x) => x && x.pcb && (!pcbUuid || x.pcb.uuid === pcbUuid)) || bs.find((x) => x && x.pcb);',
  '    if (b) {',
  '      if (!pcbUuid && b.pcb) pcbUuid = b.pcb.uuid;',
  '      if (!schUuid && b.schematic) schUuid = b.schematic.uuid;',
  '      if (!pageUuid && b.schematic && Array.isArray(b.schematic.page) && b.schematic.page[0]) pageUuid = b.schematic.page[0].uuid;',
  '    }',
  '  } catch (e) {}',
  '}',
  'const targetPageUuid = pageUuid || schUuid;',
  'let netlistProtel = "", netlistErr = "";',
  'if (targetPageUuid && A.wantNetlist !== false) {',
  '  try {',
  '    const tabId = await eda.dmt_EditorControl.openDocument(targetPageUuid);',
  '    await eda.dmt_EditorControl.waitForDocumentReady(targetPageUuid, 30000);',
  '    await eda.dmt_EditorControl.activateDocument(tabId || targetPageUuid);',
  '    await sleep(2000);',
  '    netlistProtel = (await eda.sch_Netlist.getNetlist("Protel2")) || "";',
  '    if (!netlistProtel) netlistErr = "getNetlist(Protel2) 返回空字符串";',
  '  } catch (e) { netlistErr = String(e && e.message || e); }',
  '}',
  'if (pcbUuid) {',
  '  const t = await eda.dmt_EditorControl.openDocument(pcbUuid);',
  '  await eda.dmt_EditorControl.waitForDocumentReady(pcbUuid, 30000);',
  '  await eda.dmt_EditorControl.activateDocument(t || pcbUuid);',
  '  await sleep(1500);',
  '}',
  'const tracks = []; const tNet = {};',
  'for (const l of (await eda.pcb_PrimitiveLine.getAll())) {',
  '  const layer = l.getState_Layer();',
  '  if (layer !== 1 && layer !== 2) continue;',
  '  const net = String(l.getState_Net() || "").toUpperCase();',
  '  tNet[l.getState_PrimitiveId()] = net;',
  '  tracks.push({ net: net, layer: layer, x1: r4(l.getState_StartX() / MIL), y1: r4(-l.getState_StartY() / MIL), x2: r4(l.getState_EndX() / MIL), y2: r4(-l.getState_EndY() / MIL), w: r4(l.getState_LineWidth() / MIL) });',
  '}',
  'const vias = [];',
  'for (const v of (await eda.pcb_PrimitiveVia.getAll())) vias.push({ net: String(v.getState_Net() || "").toUpperCase(), x: r4(v.getState_X() / MIL), y: r4(-v.getState_Y() / MIL), d: r4(v.getState_Diameter() / MIL) });',
  'const pads = [];',
  'for (const c of (await eda.pcb_PrimitiveComponent.getAll())) {',
  '  const des = c.getState_Designator();',
  '  const pins = (await eda.pcb_PrimitiveComponent.getAllPinsByPrimitiveId(c.getState_PrimitiveId())) || [];',
  '  for (const p of pins) {',
  '    pads.push({ des: des, num: String(safeGet(p, "getState_PadNumber", "")), net: String(p.getState_Net() || "").toUpperCase(), x: r4(p.getState_X() / MIL), y: r4(-p.getState_Y() / MIL), layer: safeGet(p, "getState_Layer", 12), met: safeGet(p, "getState_Metallization", undefined), rot: safeGet(p, "getState_Rotation", 0), pad: safePad(p) });',
  '  }',
  '}',
  'const m3 = [];',
  'try {',
  '  for (const p of (await eda.pcb_PrimitivePad.getAll())) {',
  '    if (safeGet(p, "getState_Metallization", true) !== false) continue;',
  '    const x = r4(p.getState_X() / MIL), y = r4(-p.getState_Y() / MIL);',
  '    if (!m3.some((h) => Math.hypot(h.x - x, h.y - y) < 0.5)) m3.push({ x: x, y: y });',
  '  }',
  '} catch (e) {}',
  'const silks = [];',
  'try {',
  '  for (const s of (await eda.pcb_PrimitiveString.getAll())) { const t = safeGet(s, "getState_Text", ""); if (!t) continue; silks.push({ text: String(t), x: r4(s.getState_X() / MIL), y: r4(-s.getState_Y() / MIL), layer: safeGet(s, "getState_Layer", 3) }); }',
  '} catch (e) {}',
  'let drcState = null, drcTotal = null, noConnectionCount = 0; const drcByType = {}, drcViolations = [];',
  'if (A.runDrc !== false) {',
  '  await eda.pcb_Drc.check(true, false, true);',
  '  const dr = await eda.pcb_Drc.getDrcResult();',
  '  const violAll = dr.violations || [];',
  '  drcState = dr.state; drcTotal = (dr.totalCount !== undefined && dr.totalCount !== null) ? dr.totalCount : violAll.length;',
  '  for (const v of violAll) {',
  '    const k = String(v.errorType || v.ruleName || "Unknown"); drcByType[k] = (drcByType[k] || 0) + 1;',
  '    if (/no connection/i.test(k)) noConnectionCount++;',
  '  }',
  '  for (const v of violAll.slice(0, 80)) drcViolations.push({ ruleName: v.ruleName, errorType: v.errorType, net: tNet[v.obj1] || "", x: v.position ? +(v.position.x / MIL).toFixed(3) : null, y: v.position ? +(-v.position.y / MIL).toFixed(3) : null, layerIds: v.layerIds });',
  '}',
  'return { pcbUuid: pcbUuid, schematicUuid: schUuid, pageUuid: pageUuid, netlistProtel: netlistProtel, netlistErr: netlistErr, netlistSkipped: !netlistProtel && !targetPageUuid, drcState: drcState, drcTotal: drcTotal, noConnectionCount: noConnectionCount, drcByType: drcByType, drcViolations: drcViolations, tracks: tracks, vias: vias, pads: pads, m3: m3, silks: silks };'
].join('\n');

export async function runPcbVerification(bridge, sessionId, opts = {}) { // @接口
  let bridgedSegments = 0, bridgeRes = null;
  const extraWarnings = [];
  if (opts.autoBridgeVias) {
    try {
      bridgeRes = await repairViaBridges(bridge, sessionId, {
        pcbUuid: opts.pcbUuid || null,
        nets: opts.bridgeNets || null,
        spanMm: opts.spanMm,
        minSegMm: opts.minSegMm,
        save: opts.save !== false,
        timeoutMs: opts.bridgeTimeoutMs || opts.timeoutMs || 240000
      });
      bridgedSegments = bridgeRes ? (bridgeRes.createdCount !== undefined ? bridgeRes.createdCount : bridgeRes.bridgesCount || 0) : 0;
      if (bridgeRes && Array.isArray(bridgeRes.errs) && bridgeRes.errs.length) {
        extraWarnings.push('过孔搭接子段有 ' + bridgeRes.errs.length + ' 条创建报错：' + bridgeRes.errs.slice(0, 3).join('；'));
      }
    } catch (e) {
      extraWarnings.push('过孔搭接自动修复执行失败：' + String(e && e.message || e));
    }
  }

  if (opts.verifyPcb === false) {
    const total = bridgeRes ? Number(bridgeRes.drcTotal) : 0;
    return {
      ok: extraWarnings.length === 0 && total === 0,
      drcState: bridgeRes ? bridgeRes.drcState : null,
      drcTotal: bridgeRes ? bridgeRes.drcTotal : null,
      noConnectionCount: bridgeRes ? bridgeRes.noConnectionCount || 0 : 0,
      netlistMismatches: [],
      geometryShorts: [],
      geometryOpens: [],
      m3Violations: [],
      powerRailShorts: [],
      silkLabels: { ok: true, skipped: true, checked: 0, mismatches: [], missing: [], overPads: [] },
      bridgedSegments,
      verifySkipped: true,
      warnings: extraWarnings
    };
  }

  const snap = await bridge.invoke({
    sessionId,
    scriptBody: PCB_VERIFY_COLLECT_BODY,
    args: {
      pcbUuid: opts.pcbUuid || null,
      pageUuid: opts.pageUuid || null,
      schematicUuid: opts.schematicUuid || null,
      runDrc: opts.runDrc !== false,
      wantNetlist: opts.wantNetlist !== false
    },
    timeoutMs: opts.timeoutMs || 300000
  });
  const verification = buildPcbVerification(snap || {}, {
    bridgedSegments,
    runDrc: opts.runDrc,
    wantNetlist: opts.wantNetlist,
    m3Holes: opts.m3Holes || null,
    m3MinClearMm: opts.m3MinClearMm,
    pinToNet: opts.pinToNet || null,
    allowedSharedNetGroups: opts.allowedSharedNetGroups || null,
    powerPrefix: opts.powerPrefix,
    powerDomains: opts.powerDomains || null,
    silkExpect: opts.silkExpect === undefined ? null : opts.silkExpect,
    silkMaxDistMm: opts.silkMaxDistMm
  });
  if (extraWarnings.length) verification.warnings = [...extraWarnings, ...verification.warnings];
  if (extraWarnings.length && opts.autoBridgeVias && bridgedSegments === 0 && bridgeRes === null) verification.ok = false;
  return verification;
}
