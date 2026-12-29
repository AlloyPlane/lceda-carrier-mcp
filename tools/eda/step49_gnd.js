const PCB = '45b4ad5bc6afc47c';
const tabId = await eda.dmt_EditorControl.openDocument(PCB);
await eda.dmt_EditorControl.waitForDocumentReady(tabId, 15000);
await eda.dmt_EditorControl.activateDocument(tabId);

const J1N = {"1": "GND", "2": "5V", "3": "IO14", "4": "IO13", "5": "IO12", "6": "IO11", "7": "IO10", "8": "IO9", "9": "IO46", "10": "IO3", "11": "IO8", "12": "IO18", "13": "IO17", "14": "IO16", "15": "IO15", "16": "IO7", "17": "IO6", "18": "IO5", "19": "IO4", "20": "RST", "21": "3V3", "22": "3V3"};
const J2N = {"1": "GND", "2": "GND", "3": "IO19", "4": "IO20", "5": "IO21", "6": "IO47", "7": "IO48", "8": "IO45", "9": "IO0", "10": "IO35", "11": "IO36", "12": "IO37", "13": "IO38", "14": "IO39", "15": "IO40", "16": "IO41", "17": "IO42", "18": "IO2", "19": "IO1", "20": "RX", "21": "TX", "22": "GND"};

const strs = await eda.pcb_PrimitiveString.getAll();
const del = [];
for (const s of strs) {
  const y = s.getState_Y();
  if ((y > -535 && y < -450) || (y > -1670 && y < -1590)) del.push(s.getState_PrimitiveId());
}
if (del.length) await eda.pcb_PrimitiveString.delete(del);
await new Promise((r) => setTimeout(r, 1200));

const comps = await eda.pcb_PrimitiveComponent.getAll();
const byDes = {};
for (const c of comps) byDes[c.getState_Designator()] = c.getState_PrimitiveId();
async function padMap(des) {
  const ps = await eda.pcb_PrimitiveComponent.getAllPinsByPrimitiveId(byDes[des]);
  const m = {};
  for (const p of ps) m[Number(p.getState_PadNumber())] = p.getState_X();
  return m;
}
const created = [];
async function put(x, y, text) {
  const r = await eda.pcb_PrimitiveString.create(3, x, y, text, 'default', 48, 6, 5, 90, false, 0, false, false);
  created.push(r && r.getState_PrimitiveId ? r.getState_PrimitiveId() : String(r));
}
const x1 = await padMap('J1');
for (const k of Object.keys(J1N)) {
  const n = Number(k);
  if (x1[n]) await put(x1[n], -492, J1N[k]);
}
const x2 = await padMap('J2');
for (const k of Object.keys(J2N)) {
  const n = Number(k);
  if (x2[n]) await put(x2[n], -1635, J2N[k]);
}

await eda.pcb_Document.save();
await new Promise((r) => setTimeout(r, 2000));
await eda.dmt_EditorControl.activateDocument(tabId);
await eda.dmt_EditorControl.zoomToAllPrimitives(tabId);
await new Promise((r) => setTimeout(r, 4000));
const blob = await eda.dmt_EditorControl.getCurrentRenderedAreaImage(tabId);
const buf = await blob.arrayBuffer();
const bytes = new Uint8Array(buf);
let bin = ''; const chunk = 0x8000;
for (let i = 0; i < bytes.length; i += chunk) { bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk)); }
return { deleted: del.length, created: created.length, size: blob.size, b64: btoa(bin) };
