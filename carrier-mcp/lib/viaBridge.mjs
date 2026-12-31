const MIL = 39.37007874015748;

function distPtSeg(px, py, x1, y1, x2, y2) { // @内部
  const dx = x2 - x1, dy = y2 - y1, l2 = dx * dx + dy * dy;
  let t = l2 > 0 ? ((px - x1) * dx + (py - y1) * dy) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

// 计算过孔搭接子段：子段严格落在已有同层同网络铜线内部（孔心前后各 spanMm），不引入新铜皮外扩。
export function computeViaBridgeSegments(opts = {}) { // @接口
  const spanMm = opts.spanMm !== undefined ? Number(opts.spanMm) : 1.5;
  const minSegMm = opts.minSegMm !== undefined ? Number(opts.minSegMm) : 0.5;
  const viaNearMm = opts.viaNearMm !== undefined ? Number(opts.viaNearMm) : 0.05;
  const netSet = Array.isArray(opts.nets) && opts.nets.length
    ? new Set(opts.nets.map((n) => String(n).trim().toUpperCase()))
    : null;
  const lines = (opts.tracks || []).filter((t) =>
    (t.layer === 1 || t.layer === 2) && t.w > 0 &&
    (!netSet || netSet.has(String(t.net || '').toUpperCase()))
  );
  const vias = (opts.vias || []).filter((v) => !netSet || netSet.has(String(v.net || '').toUpperCase()));
  const bridges = [];
  const bridgedLineKeys = new Set();

  for (const v of vias) {
    const vNet = String(v.net || '').toUpperCase();
    for (const t of lines) {
      if (String(t.net || '').toUpperCase() !== vNet) continue;
      const d = distPtSeg(v.x, v.y, t.x1, t.y1, t.x2, t.y2);
      const endNear = Math.hypot(t.x1 - v.x, t.y1 - v.y) < viaNearMm || Math.hypot(t.x2 - v.x, t.y2 - v.y) < viaNearMm;
      if (!(d < viaNearMm || endNear)) continue;

      // 同一条铜线（同一层）只补一次，避免多个过孔在同一条线上反复叠补
      const lineKey = t.id !== undefined
        ? String(t.id)
        : [t.layer, t.net, t.x1, t.y1, t.x2, t.y2].join('|');
      if (bridgedLineKeys.has(lineKey)) continue;

      const len = Math.hypot(t.x2 - t.x1, t.y2 - t.y1);
      if (len < 0.1) continue;
      const ux = (t.x2 - t.x1) / len, uy = (t.y2 - t.y1) / len;
      let s0 = (v.x - t.x1) * ux + (v.y - t.y1) * uy;
      s0 = Math.max(0, Math.min(len, s0));
      const a = Math.max(0, s0 - spanMm), b = Math.min(len, s0 + spanMm);
      if (b - a < minSegMm) continue;

      const x1 = +(t.x1 + ux * a).toFixed(4), y1 = +(t.y1 + uy * a).toFixed(4);
      const x2 = +(t.x1 + ux * b).toFixed(4), y2 = +(t.y1 + uy * b).toFixed(4);
      const seg = {
        net: t.net,
        layer: t.layer,
        wMm: t.w,
        wMil: Math.max(12, Math.round(t.w * MIL)),
        x1, y1, x2, y2
      };
      if (!bridges.some((u) => u.net === seg.net && u.layer === seg.layer && Math.hypot(u.x1 - seg.x1, u.y1 - seg.y1) < 0.02 && Math.hypot(u.x2 - seg.x2, u.y2 - seg.y2) < 0.02)) {
        bridgedLineKeys.add(lineKey);
        bridges.push(seg);
      }
    }
  }
  return bridges;
}

// 在 EDA 内一次性读完所有走线与过孔后再补子段，避免边建边触发自动分割/合并导致引用错乱。
export const VIA_BRIDGE_REPAIR_BODY = [ // @接口
  'const A = __CLI__.args || {};',
  'const MIL = 39.37007874015748;',
  'const sleep = (ms) => new Promise((r) => setTimeout(r, ms));',
  'const spanMm = A.spanMm !== undefined ? Number(A.spanMm) : 1.5;',
  'const minSegMm = A.minSegMm !== undefined ? Number(A.minSegMm) : 0.5;',
  'const viaNearMm = A.viaNearMm !== undefined ? Number(A.viaNearMm) : 0.05;',
  'const netSet = Array.isArray(A.nets) && A.nets.length ? new Set(A.nets.map((n) => String(n).trim().toUpperCase())) : null;',
  'if (A.pcbUuid) {',
  '  const tabId = await eda.dmt_EditorControl.openDocument(A.pcbUuid);',
  '  await eda.dmt_EditorControl.waitForDocumentReady(A.pcbUuid, 30000);',
  '  await eda.dmt_EditorControl.activateDocument(tabId || A.pcbUuid);',
  '  await sleep(1000);',
  '}',
  'function distPtSeg(px, py, x1, y1, x2, y2) {',
  '  const dx = x2 - x1, dy = y2 - y1, l2 = dx * dx + dy * dy;',
  '  let t = l2 > 0 ? ((px - x1) * dx + (py - y1) * dy) / l2 : 0;',
  '  t = Math.max(0, Math.min(1, t));',
  '  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));',
  '}',
  'const lines = [];',
  'for (const l of (await eda.pcb_PrimitiveLine.getAll())) {',
  '  const layer = l.getState_Layer();',
  '  if (layer !== 1 && layer !== 2) continue;',
  '  const net = l.getState_Net() || "";',
  '  if (netSet && !netSet.has(String(net).toUpperCase())) continue;',
  '  lines.push({ id: l.getState_PrimitiveId(), net: net, layer: layer, x1: l.getState_StartX() / MIL, y1: -l.getState_StartY() / MIL, x2: l.getState_EndX() / MIL, y2: -l.getState_EndY() / MIL, w: l.getState_LineWidth() / MIL });',
  '}',
  'const vias = [];',
  'for (const v of (await eda.pcb_PrimitiveVia.getAll())) {',
  '  const net = v.getState_Net() || "";',
  '  if (netSet && !netSet.has(String(net).toUpperCase())) continue;',
  '  vias.push({ net: net, x: v.getState_X() / MIL, y: -v.getState_Y() / MIL, d: v.getState_Diameter() / MIL });',
  '}',
  'const uniq = [], usedLines = new Set();',
  'for (const v of vias) {',
  '  const vn = String(v.net || "").toUpperCase();',
  '  for (const t of lines) {',
  '    if (String(t.net || "").toUpperCase() !== vn) continue;',
  '    const d = distPtSeg(v.x, v.y, t.x1, t.y1, t.x2, t.y2);',
  '    const endNear = Math.hypot(t.x1 - v.x, t.y1 - v.y) < viaNearMm || Math.hypot(t.x2 - v.x, t.y2 - v.y) < viaNearMm;',
  '    if (!(d < viaNearMm || endNear)) continue;',
  '    const lk = String(t.id);',
  '    if (usedLines.has(lk)) continue;',
  '    const len = Math.hypot(t.x2 - t.x1, t.y2 - t.y1);',
  '    if (len < 0.1) continue;',
  '    const ux = (t.x2 - t.x1) / len, uy = (t.y2 - t.y1) / len;',
  '    let s0 = (v.x - t.x1) * ux + (v.y - t.y1) * uy;',
  '    s0 = Math.max(0, Math.min(len, s0));',
  '    const a = Math.max(0, s0 - spanMm), b = Math.min(len, s0 + spanMm);',
  '    if (b - a < minSegMm) continue;',
  '    const s = { net: t.net, layer: t.layer, wMil: Math.max(12, Math.round(t.w * MIL)), x1: +(t.x1 + ux * a).toFixed(4), y1: +(t.y1 + uy * a).toFixed(4), x2: +(t.x1 + ux * b).toFixed(4), y2: +(t.y1 + uy * b).toFixed(4) };',
  '    if (!uniq.some((u) => u.net === s.net && u.layer === s.layer && Math.hypot(u.x1 - s.x1, u.y1 - s.y1) < 0.02 && Math.hypot(u.x2 - s.x2, u.y2 - s.y2) < 0.02)) {',
  '      usedLines.add(lk); uniq.push(s);',
  '    }',
  '  }',
  '}',
  'let ok = 0; const errs = [];',
  'for (const s of uniq) {',
  '  try { await eda.pcb_PrimitiveLine.create(s.net, s.layer, s.x1 * MIL, -s.y1 * MIL, s.x2 * MIL, -s.y2 * MIL, s.wMil, false); ok++; }',
  '  catch (e) { errs.push(String(e && e.message || e)); }',
  '}',
  'await sleep(1200);',
  'if (A.save !== false) { try { await eda.pcb_Document.save(); await sleep(800); } catch (e) {} }',
  'await eda.pcb_Drc.check(true, false, true);',
  'const d = await eda.pcb_Drc.getDrcResult();',
  'const tNet = {};',
  'for (const l of (await eda.pcb_PrimitiveLine.getAll())) tNet[l.getState_PrimitiveId()] = l.getState_Net() || "";',
  'const violAll = d.violations || [];',
  'let noConn = 0;',
  'for (const v of violAll) if (/no connection/i.test(String(v.errorType || ""))) noConn++;',
  'const viol = violAll.slice(0, 50).map((v) => ({ ruleName: v.ruleName, errorType: v.errorType, net: tNet[v.obj1] || "", x: v.position ? +(v.position.x / MIL).toFixed(3) : null, y: v.position ? +(-v.position.y / MIL).toFixed(3) : null, layerIds: v.layerIds }));',
  'return { bridgesCount: uniq.length, createdCount: ok, errs: errs.slice(0, 5), drcState: d.state, drcTotal: d.totalCount, noConnectionCount: noConn, drcViolations: viol };'
].join('\n');

export async function repairViaBridges(bridge, sessionId, opts = {}) { // @接口
  return bridge.invoke({
    sessionId,
    scriptBody: VIA_BRIDGE_REPAIR_BODY,
    args: {
      pcbUuid: opts.pcbUuid || null,
      spanMm: opts.spanMm,
      minSegMm: opts.minSegMm,
      viaNearMm: opts.viaNearMm,
      nets: opts.nets || null,
      save: opts.save !== false
    },
    timeoutMs: opts.timeoutMs || 240000
  });
}
