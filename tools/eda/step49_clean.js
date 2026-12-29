const PCB = '45b4ad5bc6afc47c';
const tabId = await eda.dmt_EditorControl.openDocument(PCB);
await eda.dmt_EditorControl.waitForDocumentReady(tabId, 15000);
await eda.dmt_EditorControl.activateDocument(tabId);
await eda.pcb_PrimitiveString.delete(['3d52ee37076085f2', '1aeb6bba47f5d9b8', 'ff375ddaa07766e5']);
await eda.pcb_Document.save();
await new Promise((r) => setTimeout(r, 1500));
await eda.dmt_EditorControl.activateDocument(tabId);
await eda.dmt_EditorControl.zoomToRegion(-300, 4300, -2200, 100, tabId);
await new Promise((r) => setTimeout(r, 2500));
const blob = await eda.dmt_EditorControl.getCurrentRenderedAreaImage(tabId);
const buf = await blob.arrayBuffer();
const bytes = new Uint8Array(buf);
let bin = ''; const chunk = 0x8000;
for (let i = 0; i < bytes.length; i += chunk) { bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk)); }
const strs = await eda.pcb_PrimitiveString.getAll();
const left = strs.filter((s) => s.getState_Y() > -2850 && s.getState_Y() < -2800 && s.getState_X() < 1000).map((s) => String(s.getState_Text()));
return { testLeftNearJ3: left, b64: btoa(bin) };
