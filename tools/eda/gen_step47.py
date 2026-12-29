import json
notes = [
    (600, -2990, '网查针序 待照片核'),
    (1800, -2990, '参考Adafruit 待照片核'),
    (3200, -3215, '按封装脚号标名 待照片核'),
]
js = f"""const PCB = '45b4ad5bc6afc47c';
const tabId = await eda.dmt_EditorControl.openDocument(PCB);
await eda.dmt_EditorControl.waitForDocumentReady(tabId, 15000);
await eda.dmt_EditorControl.activateDocument(tabId);
const strs = await eda.pcb_PrimitiveString.getAll();
const del = [];
for (const s of strs) {{
  const t = String(s.getState_Text());
  if (t.indexOf('待照片核') >= 0 && s.getState_FontSize() < 60) del.push(s.getState_PrimitiveId());
}}
if (del.length) await eda.pcb_PrimitiveString.delete(del);
await new Promise((r) => setTimeout(r, 1000));
const notes = {json.dumps(notes, ensure_ascii=True)};
for (const n of notes) {{
  await eda.pcb_PrimitiveString.create(3, n[0], n[1], n[2], '宋体', 62, 3, 5, 0, false, 0, false, false);
}}
await eda.pcb_Document.save();
await new Promise((r) => setTimeout(r, 1500));
await eda.dmt_EditorControl.activateDocument(tabId);
await eda.dmt_EditorControl.zoomToAllPrimitives(tabId);
await new Promise((r) => setTimeout(r, 2500));
const blob = await eda.dmt_EditorControl.getCurrentRenderedAreaImage(tabId);
const buf = await blob.arrayBuffer();
const bytes = new Uint8Array(buf);
let bin = ''; const chunk = 0x8000;
for (let i = 0; i < bytes.length; i += chunk) {{ bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk)); }}
return {{ deleted: del.length, size: blob.size, b64: btoa(bin) }};
"""
open('step47_notes.js', 'w', encoding='utf-8').write(js)
