const out = {};
const pcbUuid = 'c0bb915e37b4feba';
const tabId = await eda.dmt_EditorControl.openDocument(pcbUuid);
await eda.dmt_EditorControl.waitForDocumentReady(tabId, 20000);
await eda.dmt_EditorControl.activateDocument(tabId);
await new Promise((r) => setTimeout(r, 1000));
const comps = await eda.pcb_PrimitiveComponent.getAll();
const c1 = comps.find((c) => c.getState_Designator() === 'J1');
const c2 = comps.find((c) => c.getState_Designator() === 'J2');
await eda.pcb_PrimitiveComponent.modify(c1.getState_PrimitiveId(), { x: 1300, y: -700 });
await eda.pcb_PrimitiveComponent.modify(c2.getState_PrimitiveId(), { x: 1500, y: -1800 });
await new Promise((r) => setTimeout(r, 1000));
// remove existing outline on layer 11 if any
try {
  const pl = await eda.pcb_PrimitivePolyline.getAll();
  for (const p of pl || []) { if (p.getState_Layer && p.getState_Layer() === 11) await eda.pcb_PrimitivePolyline.delete(p.getState_PrimitiveId()); }
} catch (e) { out.polyGetErr = e.message; }
const poly = eda.pcb_MathPolygon.createPolygon([-100, -200, 'L', 2800, -200, 2800, -2300, -100, -2300, -100, -200]);
await eda.pcb_PrimitivePolyline.create('', 11, poly, 10, false);
await eda.pcb_Document.save();
await new Promise((r) => setTimeout(r, 1500));
await eda.dmt_EditorControl.activateDocument(tabId);
let res = null, rerr = null;
try { res = await eda.pcb_Document.autoRouting(); } catch (e) { rerr = e.message; }
out.ar = res; out.arErr = rerr;
await new Promise((r) => setTimeout(r, 1500));
try {
  const lines = await eda.pcb_PrimitiveLine.getAll();
  out.lineCount = lines ? lines.length : null;
  out.copperLines = (lines || []).filter((l) => { try { const la = l.getState_Layer(); return la !== 3 && la !== 11 && la !== 12; } catch (e) { return false; } }).length;
} catch (e) { out.lineErr = e.message; }
try { const vs = await eda.pcb_PrimitiveVia.getAll(); out.viaCount = vs ? vs.length : null; } catch (e) {}
await eda.pcb_Document.save();
await new Promise((r) => setTimeout(r, 1500));
await eda.dmt_EditorControl.activateDocument(tabId);
await eda.dmt_EditorControl.zoomToRegion(-250, 2950, -2450, -50, tabId);
await new Promise((r) => setTimeout(r, 2000));
const blob = await eda.dmt_EditorControl.getCurrentRenderedAreaImage(tabId);
const bytes = new Uint8Array(await blob.arrayBuffer());
let bin = ''; const chunk = 0x8000;
for (let i = 0; i < bytes.length; i += chunk) { bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk)); }
out.b64 = btoa(bin);
return out;
