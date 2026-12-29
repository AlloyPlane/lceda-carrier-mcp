const PCB = '45b4ad5bc6afc47c';
const tabId = await eda.dmt_EditorControl.openDocument(PCB);
await eda.dmt_EditorControl.waitForDocumentReady(tabId, 15000);
await eda.dmt_EditorControl.activateDocument(tabId);
const strs = await eda.pcb_PrimitiveString.getAll();
const del = [];
for (const s of strs) {
  const t = String(s.getState_Text());
  if (t.indexOf('待照片核') >= 0 && s.getState_FontSize() < 60) del.push(s.getState_PrimitiveId());
}
if (del.length) await eda.pcb_PrimitiveString.delete(del);
await new Promise((r) => setTimeout(r, 1000));
const notes = [[600, -2990, "\u7f51\u67e5\u9488\u5e8f \u5f85\u7167\u7247\u6838"], [1800, -2990, "\u53c2\u8003Adafruit \u5f85\u7167\u7247\u6838"], [3200, -3215, "\u6309\u5c01\u88c5\u811a\u53f7\u6807\u540d \u5f85\u7167\u7247\u6838"]];
for (const n of notes) {
  await eda.pcb_PrimitiveString.create(3, n[0], n[1], n[2], '宋体', 62, 3, 5, 0, false, 0, false, false);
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
return { deleted: del.length, size: blob.size, b64: btoa(bin) };
