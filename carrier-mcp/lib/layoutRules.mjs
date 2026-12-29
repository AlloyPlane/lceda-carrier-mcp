import { pinCountOfInstance } from './packs.mjs';

const EDGES = ['top', 'bottom', 'left', 'right']; // @内部
const EDGE_VEC = { top: [0, -1], bottom: [0, 1], left: [-1, 0], right: [1, 0] }; // @内部
const EDGE_CN = { top: '上方', bottom: '下方', left: '左侧', right: '右侧' }; // @内部
const DEFAULT_CLEARANCE = { 'usb-a': 15, 'usb-c': 12, 'terminal': 12, 'dc-jack': 15, 'pin-header': 10, 'module-socket': 15 }; // @内部
const KIND_CN = { 'usb-a': 'USB-A 母座', 'usb-c': 'USB-C 母座', 'terminal': '接线端子', 'dc-jack': 'DC 电源座', 'pin-header': '排针/插针', 'module-socket': '模块插座' }; // @内部
const SETBACK_KINDS = new Set(['usb-a', 'usb-c', 'dc-jack']); // @内部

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

export function computeLayoutChecks(plan, slotResolved, layout, opts) { // @接口
  const empty = { warnings: [], layoutChecks: [] };
  try {
    if ((opts && opts.portCheck === false) || !layout || !Array.isArray(layout.placementsOut)) return empty;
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

    const warnings = layoutChecks.map((c) => c.message + '（建议：' + c.hint + '）');
    return { warnings, layoutChecks };
  } catch {
    return empty;
  }
}
