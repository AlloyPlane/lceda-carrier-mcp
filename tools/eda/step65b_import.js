const out = {};
const pcbUuid = 'c0bb915e37b4feba';
const schUuid = '64ab8fadacfe46cb';
const tabId = await eda.dmt_EditorControl.openDocument(pcbUuid);
await eda.dmt_EditorControl.waitForDocumentReady(tabId, 20000);
await eda.dmt_EditorControl.activateDocument(tabId);
await new Promise((r) => setTimeout(r, 1000));
out.imp1 = await eda.pcb_Document.importChanges(schUuid, true);
await new Promise((r) => setTimeout(r, 2500));
let comps = await eda.pcb_PrimitiveComponent.getAll();
if (!comps || !comps.length) {
  out.imp2 = await eda.pcb_Document.importChanges(undefined, true);
  await new Promise((r) => setTimeout(r, 2500));
  comps = await eda.pcb_PrimitiveComponent.getAll();
}
out.nComps = comps ? comps.length : null;
out.comps = (comps || []).map((c) => ({ id: c.getState_PrimitiveId(), des: c.getState_Designator(), x: c.getState_X(), y: c.getState_Y() }));
if (comps && comps.length) {
  for (const c of comps) {
    const ps = await eda.pcb_PrimitiveComponent.getAllPinsByPrimitiveId(c.getState_PrimitiveId());
    const byPad = {};
    for (const p of ps) { const pn = String(p.getState_PadNumber()); if (pn === '1' || pn === '2' || pn === '3') byPad[pn] = { net: p.getState_Net ? p.getState_Net() : null, x: p.getState_X(), y: p.getState_Y() }; }
    out[c.getState_Designator() + '_pads'] = byPad;
  }
  const ps0 = await eda.pcb_PrimitiveComponent.getAllPinsByPrimitiveId(comps[0].getState_PrimitiveId());
  const ms = []; let o = ps0[0];
  while (o && o !== Object.prototype) { ms.push(...Object.getOwnPropertyNames(o)); o = Object.getPrototypeOf(o); }
  out.netMethods = [...new Set(ms)].filter((k) => /net/i.test(k));
}
return out;
