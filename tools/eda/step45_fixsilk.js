
const PCB = '45b4ad5bc6afc47c';
const tabId = await eda.dmt_EditorControl.openDocument(PCB);
await eda.dmt_EditorControl.waitForDocumentReady(tabId, 15000);
await eda.dmt_EditorControl.activateDocument(tabId);

const strs = await eda.pcb_PrimitiveString.getAll();
const del = [];
for (const s of strs) {
  const t = s.getState_Text(), x = s.getState_X(), y = s.getState_Y(), id = s.getState_PrimitiveId();
  const isJ5Num = /^[1-8]$/.test(t) && x > 2800 && x < 3500 && y < -2200 && y > -3100;
  const isNote = t.indexOf('天线') >= 0 || t.indexOf('USB') >= 0;
  if (isJ5Num || isNote) del.push(id);
}
if (del.length) await eda.pcb_PrimitiveString.delete(del);
await new Promise((r) => setTimeout(r, 1500));

const comps = await eda.pcb_PrimitiveComponent.getAll();
let j5id = null;
for (const c of comps) if (c.getState_Designator() === 'J5') j5id = c.getState_PrimitiveId();
const ps5 = await eda.pcb_PrimitiveComponent.getAllPinsByPrimitiveId(j5id);
const created = [];
for (const p of ps5) {
  const top = p.getState_Y() > -2665;
  const py = top ? -2210 : -3120;
  const r = await eda.pcb_PrimitiveString.create(3, p.getState_X(), py, String(p.getState_PadNumber()), 'default', 40, 6, 5, 0, false, 0, false, false);
  created.push(r && r.getState_PrimitiveId ? r.getState_PrimitiveId() : String(r));
}
for (const [text, y] of [['天线朝右', -1330], ['USB在左 1脚在右', -1500]]) {
  const r = await eda.pcb_PrimitiveString.create(3, 3400, y, text, '宋体', 70, 4, 5, 0, false, 0, false, false);
  created.push(r && r.getState_PrimitiveId ? r.getState_PrimitiveId() : String(r));
}
await eda.pcb_Document.save();
await new Promise((r) => setTimeout(r, 1500));
await eda.dmt_EditorControl.activateDocument(tabId);
await eda.dmt_EditorControl.zoomToAllPrimitives(tabId);
await new Promise((r) => setTimeout(r, 2500));
const blob = await eda.dmt_EditorControl.getCurrentRenderedAreaImage(tabId);
const buf = await blob.arrayBuffer();
const bytes = new Uint8Array(buf);
let bin = ''; const chunk = 0x8000;
for (let i = 0; i < bytes.length; i += chunk) { bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk)); }
return { deleted: del.length, created: created.length, size: blob.size, b64: btoa(bin) };
