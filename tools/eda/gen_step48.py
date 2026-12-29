import json
mapping = json.load(open('s3_silk_mapping.json', encoding='utf-8'))
J1 = {int(m['padNumber']): m['name'] for m in mapping['J1']}
J2 = {int(m['padNumber']): m['name'] for m in mapping['J2']}

js = f"""const PCB = '45b4ad5bc6afc47c';
const tabId = await eda.dmt_EditorControl.openDocument(PCB);
await eda.dmt_EditorControl.waitForDocumentReady(tabId, 15000);
await eda.dmt_EditorControl.activateDocument(tabId);

const J1N = {json.dumps(J1, ensure_ascii=True)};
const J2N = {json.dumps(J2, ensure_ascii=True)};

const strs = await eda.pcb_PrimitiveString.getAll();
const del = [];
for (const s of strs) {{
  const y = s.getState_Y(), fs = s.getState_FontSize();
  if (fs === 50 && ((y > -765 && y < -685) || (y > -1415 && y < -1335))) del.push(s.getState_PrimitiveId());
}}
if (del.length) await eda.pcb_PrimitiveString.delete(del);
await new Promise((r) => setTimeout(r, 1000));

const comps = await eda.pcb_PrimitiveComponent.getAll();
const byDes = {{}};
for (const c of comps) byDes[c.getState_Designator()] = c.getState_PrimitiveId();
async function padMap(des) {{
  const ps = await eda.pcb_PrimitiveComponent.getAllPinsByPrimitiveId(byDes[des]);
  const m = {{}};
  for (const p of ps) m[Number(p.getState_PadNumber())] = {{ x: p.getState_X(), y: p.getState_Y() }};
  return m;
}}
const created = [];
async function put(x, y, text, fs, lw, rot) {{
  const r = await eda.pcb_PrimitiveString.create(3, x, y, text, 'default', fs, lw, 5, rot, false, 0, false, false);
  created.push(r && r.getState_PrimitiveId ? r.getState_PrimitiveId() : String(r));
}}
const p1 = await padMap('J1');
for (const k of Object.keys(J1N)) {{
  const n = Number(k);
  if (p1[n]) await put(p1[n].x, -492, J1N[k], 46, 6, 90);
}}
const p2 = await padMap('J2');
for (const k of Object.keys(J2N)) {{
  const n = Number(k);
  if (p2[n]) await put(p2[n].x, -1635, J2N[k], 46, 6, 90);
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
return {{ deleted: del.length, created: created.length, size: blob.size, b64: btoa(bin) }};
"""
open('step48_outward.js', 'w', encoding='utf-8').write(js)
print('ok')
