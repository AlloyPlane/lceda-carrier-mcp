const PCB = '45b4ad5bc6afc47c';
const tabId = await eda.dmt_EditorControl.openDocument(PCB);
await eda.dmt_EditorControl.waitForDocumentReady(tabId, 15000);
await eda.dmt_EditorControl.activateDocument(tabId);

const J1N = {"1": "G", "2": "5V", "3": "IO14", "4": "IO13", "5": "IO12", "6": "IO11", "7": "IO10", "8": "IO9", "9": "IO46", "10": "IO3", "11": "IO8", "12": "IO18", "13": "IO17", "14": "IO16", "15": "IO15", "16": "IO7", "17": "IO6", "18": "IO5", "19": "IO4", "20": "RST", "21": "3V3", "22": "3V3"};
const J2N = {"1": "G", "2": "G", "3": "IO19", "4": "IO20", "5": "IO21", "6": "IO47", "7": "IO48", "8": "IO45", "9": "IO0", "10": "IO35", "11": "IO36", "12": "IO37", "13": "IO38", "14": "IO39", "15": "IO40", "16": "IO41", "17": "IO42", "18": "IO2", "19": "IO1", "20": "RX", "21": "TX", "22": "G"};
const MPU = ["VCC", "GND", "SCL", "SDA", "XDA", "XCL", "AD0", "INT"];
const PCA = ["GND", "VCC", "SCL", "SDA", "OE", "V+"];
const BTS = ["RPWM", "LPWM", "R_EN", "L_EN", "R_IS", "L_IS", "VCC", "GND"];

const strs = await eda.pcb_PrimitiveString.getAll();
const del = [];
const keptInfo = [];
for (const s of strs) {
  const t = String(s.getState_Text());
  const x = s.getState_X(), y = s.getState_Y(), fs = s.getState_FontSize();
  const id = s.getState_PrimitiveId();
  let kill = false;
  if (y > -500 && y < -440 && fs <= 40) kill = true;
  if (y > -1680 && y < -1620 && fs <= 40) kill = true;
  if (y > -2600 && y < -2560 && fs <= 40) kill = true;
  if (y > -4130 && y < -4110 && fs <= 45) kill = true;
  if (/^[1-8]$/.test(t) && x > 2800 && x < 3500 && ((y > -2230 && y < -2190) || (y > -3140 && y < -3100))) kill = true;
  if (kill) del.push(id);
}
if (del.length) await eda.pcb_PrimitiveString.delete(del);
await new Promise((r) => setTimeout(r, 1500));

const comps = await eda.pcb_PrimitiveComponent.getAll();
const byDes = {};
for (const c of comps) byDes[c.getState_Designator()] = c.getState_PrimitiveId();
async function padMap(des) {
  const ps = await eda.pcb_PrimitiveComponent.getAllPinsByPrimitiveId(byDes[des]);
  const m = {};
  for (const p of ps) m[Number(p.getState_PadNumber())] = { x: p.getState_X(), y: p.getState_Y() };
  return m;
}
const created = [];
async function put(x, y, text, font, fs, lw, rot) {
  const r = await eda.pcb_PrimitiveString.create(3, x, y, text, font, fs, lw, 5, rot, false, 0, false, false);
  created.push(r && r.getState_PrimitiveId ? r.getState_PrimitiveId() : String(r));
}

const p1 = await padMap('J1');
for (const k of Object.keys(J1N)) {
  const n = Number(k);
  if (p1[n]) await put(p1[n].x, -725, J1N[k], 'default', 50, 7, 90);
}
const p2 = await padMap('J2');
for (const k of Object.keys(J2N)) {
  const n = Number(k);
  if (p2[n]) await put(p2[n].x, -1375, J2N[k], 'default', 50, 7, 90);
}

const p3 = await padMap('J3');
for (let i = 1; i <= 8; i++) {
  if (p3[i]) await put(p3[i].x, -2825, i + '.' + MPU[i - 1], 'default', 48, 7, 90);
}
await put(600, -2980, '网查针序 待照片核', '宋体', 46, 4, 0);

const p4 = await padMap('J4');
for (let i = 1; i <= 6; i++) {
  if (p4[i]) await put(p4[i].x, -2825, i + '.' + PCA[i - 1], 'default', 48, 7, 90);
}
await put(1800, -2980, '参考Adafruit 待照片核', '宋体', 46, 4, 0);

const p5 = await padMap('J5');
for (let i = 1; i <= 8; i++) {
  if (!p5[i]) continue;
  const top = p5[i].y > -2665;
  await put(p5[i].x, top ? -2225 : -3105, BTS[i - 1], 'default', 44, 6, 0);
}
await put(3200, -3215, '按封装脚号标名 待照片核', '宋体', 46, 4, 0);

for (const des of ['J6', 'J7', 'J8']) {
  const p = await padMap(des);
  for (const k of Object.keys(p)) await put(p[k].x, -4125, String(k), 'default', 42, 6, 0);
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
