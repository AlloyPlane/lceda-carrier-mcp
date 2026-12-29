const PCB = '45b4ad5bc6afc47c';
const tabId = await eda.dmt_EditorControl.openDocument(PCB);
await eda.dmt_EditorControl.waitForDocumentReady(tabId, 15000);
await eda.dmt_EditorControl.activateDocument(tabId);
const tests = [
  [600, -2825, 'IO46'],
  [900, -2825, '1.VCC'],
  [600, -2825, 'IO46', 'R']
];
const ids = [];
for (const t of tests) {
  const r = await eda.pcb_PrimitiveString.create(3, t[0], t[1], t[2], 'default', 48, 6, 5, t[3] ? 0 : 90, false, 0, false, false);
  ids.push(r.getState_PrimitiveId());
}
await new Promise((r) => setTimeout(r, 2500));
// zoom to region around J3 bottom labels
const bounds = await eda.dmt_EditorControl.zoomToRegion(-200, 2300, -3150, -2350, tabId);
await new Promise((r) => setTimeout(r, 2500));
const blob = await eda.dmt_EditorControl.getCurrentRenderedAreaImage(tabId);
const buf = await blob.arrayBuffer();
const bytes = new Uint8Array(buf);
let bin = ''; const chunk = 0x8000;
for (let i = 0; i < bytes.length; i += chunk) { bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk)); }
return { ids, bounds, b64: btoa(bin) };
