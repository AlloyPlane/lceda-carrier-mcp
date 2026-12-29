const PCB = '45b4ad5bc6afc47c';
const tabId = await eda.dmt_EditorControl.openDocument(PCB);
await eda.dmt_EditorControl.waitForDocumentReady(tabId, 15000);
const ps = await eda.pcb_PrimitiveComponent.getAllPinsByPrimitiveId('76165e213020ed5f');
const names = new Set();
let o = ps[0];
while (o && o !== Object.prototype) { Object.getOwnPropertyNames(o).forEach((n) => names.add(n)); o = Object.getPrototypeOf(o); }
const p0 = {};
for (const n of names) {
  if (n.startsWith('getState_') && /Number|Pad|Pin|Text|X$|Y$/.test(n)) {
    try { const v = ps[0][n](); if (typeof v !== 'object' || v === null) p0[n] = v; } catch (e) {}
  }
}
const rows = ps.map((p) => { const r = {}; for (const n of Object.keys(p0)) { try { const v = p[n](); r[n.replace('getState_', '')] = v; } catch (e) {} } return r; });
return { allMethods: [...names].filter((n) => n.startsWith('getState_')), p0keys: Object.keys(p0), rows, samplePinToString: String(ps[0]).slice(0, 200) };
