const out = {};
out.src = String(eda.pcb_Document.importChanges).slice(0, 1500);
const pcbUuid = 'c0bb915e37b4feba';
const schUuid = '64ab8fadacfe46cb';
const tabId = await eda.dmt_EditorControl.openDocument(pcbUuid);
await eda.dmt_EditorControl.waitForDocumentReady(tabId, 20000);
await eda.dmt_EditorControl.activateDocument(tabId);
await new Promise((r) => setTimeout(r, 1500));
let imp = null, ierr = null;
try { imp = await eda.pcb_Document.importChanges(schUuid); } catch (e) { ierr = e.message; }
await new Promise((r) => setTimeout(r, 2000));
out.imp = imp; out.ierr = ierr;
const comps = await eda.pcb_PrimitiveComponent.getAll();
out.nComps = comps ? comps.length : null;
out.comps = (comps || []).map((c) => ({ id: c.getState_PrimitiveId(), des: c.getState_Designator(), x: c.getState_X(), y: c.getState_Y(), layer: c.getState_Layer() }));
if (comps && comps.length) {
  const ps = await eda.pcb_PrimitiveComponent.getAllPinsByPrimitiveId(comps[0].getState_PrimitiveId());
  const ms = []; let o = ps[0];
  while (o && o !== Object.prototype) { ms.push(...Object.getOwnPropertyNames(o)); o = Object.getPrototypeOf(o); }
  out.padMethods = [...new Set(ms)].filter((k) => k.startsWith('getState'));
  out.pads0 = ps.slice(0, 6).map((p) => ({ num: p.getState_PadNumber(), net: typeof p.getState_Net === 'function' ? p.getState_Net() : null, x: p.getState_X(), y: p.getState_Y() }));
}
return out;
