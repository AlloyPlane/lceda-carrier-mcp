const PCB = '45b4ad5bc6afc47c';
const tabId = await eda.dmt_EditorControl.openDocument(PCB);
await eda.dmt_EditorControl.waitForDocumentReady(tabId, 15000);
await eda.dmt_EditorControl.activateDocument(tabId);
const out = {};
try {
  const strs = await eda.pcb_PrimitiveString.getAll();
  out.strings = strs.map((s) => {
    const o = {};
    for (const k of Object.keys(s)) { if (k.startsWith('getState_')) { try { o[k] = s[k](); } catch (e) {} } }
    return { id: s.getState_PrimitiveId(), x: s.getState_X(), y: s.getState_Y(), keys: Object.keys(s).filter(k => k.startsWith('getState_')), sample: o };
  });
} catch (e) { out.strErr = e.message; }
const comps = await eda.pcb_PrimitiveComponent.getAll();
out.comps = [];
for (const c of comps) {
  const id = c.getState_PrimitiveId();
  const ps = await eda.pcb_PrimitiveComponent.getAllPinsByPrimitiveId(id);
  out.comps.push({
    id, des: c.getState_Designator(), x: c.getState_X(), y: c.getState_Y(),
    fp: (c.getState_Footprint() || {}).name,
    pins: ps.map((p) => ({ x: p.getState_X(), y: p.getState_Y(), num: (p.getState_PinNumber ? p.getState_PinNumber() : (p.getState_Number ? p.getState_Number() : null)) }))
  });
}
return out;
