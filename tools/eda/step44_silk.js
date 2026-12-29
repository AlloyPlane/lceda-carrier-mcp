
const PCB = '45b4ad5bc6afc47c';
const tabId = await eda.dmt_EditorControl.openDocument(PCB);
await eda.dmt_EditorControl.waitForDocumentReady(tabId, 15000);
await eda.dmt_EditorControl.activateDocument(tabId);

const J1 = ["3V3", "3V3", "RST", "IO4", "IO5", "IO6", "IO7", "IO15", "IO16", "IO17", "IO18", "IO8", "IO3", "IO46", "IO9", "IO10", "IO11", "IO12", "IO13", "IO14", "5V", "G"];
const J3 = ["G", "TX", "RX", "IO1", "IO2", "IO42", "IO41", "IO40", "IO39", "IO38", "IO37", "IO36", "IO35", "IO0", "IO45", "IO48", "IO47", "IO21", "IO20", "IO19", "G", "G"];
const comps = await eda.pcb_PrimitiveComponent.getAll();
const byDes = {};
for (const c of comps) byDes[c.getState_Designator()] = c.getState_PrimitiveId();

async function padMap(des) {
  const ps = await eda.pcb_PrimitiveComponent.getAllPinsByPrimitiveId(byDes[des]);
  return ps.map((p) => ({ num: String(p.getState_PadNumber()), x: p.getState_X(), y: p.getState_Y() }));
}
const created = [];
const mapping = { J1: [], J2: [], numbered: [] };
async function txt(s, x, y, size, lw, font, rot) {
  const r = await eda.pcb_PrimitiveString.create(3, x, y, s, font || 'default', size, lw, 5, rot || 0, false, 0, false, false);
  created.push(r && r.getState_PrimitiveId ? r.getState_PrimitiveId() : String(r));
}

// J1 / J2: official pin names, antenna to the right (+x), pin1 at right end
const p1 = (await padMap('J1')).sort((a, b) => a.x - b.x);
const p2 = (await padMap('J2')).sort((a, b) => a.x - b.x);
const minX1 = p1[0].x;
for (let i = 0; i < p1.length; i++) {
  const seq = J1.length - i; // leftmost = 22, rightmost = 1
  const name = J1[seq - 1];
  await txt(name, p1[i].x, -470, 32, 5, 'default', 0);
  mapping.J1.push({ padNumber: p1[i].num, x: p1[i].x, seqOnModule: seq, name });
}
for (let i = 0; i < p2.length; i++) {
  const seq = J3.length - i;
  const name = J3[seq - 1];
  await txt(name, p2[i].x, -1650, 32, 5, 'default', 0);
  mapping.J2.push({ padNumber: p2[i].num, x: p2[i].x, seqOnModule: seq, name });
}
await txt("天线朝右", 3250, -1350, 50, 7, '宋体', 0);
await txt("USB口朝左，1脚在右", 3250, -1470, 50, 7, '宋体', 0);

// other slots: pin numbers from actual pad numbers
const numPlan = [
  ['J3', (p) => ({ x: p.x, y: -2580 })],
  ['J4', (p) => ({ x: p.x, y: -2580 })],
  ['J6', (p) => ({ x: p.x, y: -4120 })],
  ['J7', (p) => ({ x: p.x, y: -4120 })],
  ['J8', (p) => ({ x: p.x, y: -4120 })]
];
for (const [des, f] of numPlan) {
  const ps = await padMap(des);
  for (const p of ps) {
    const pos = f(p);
    await txt(p.num, pos.x, pos.y, 32, 5, 'default', 0);
    mapping.numbered.push({ des, padNumber: p.num, x: pos.x, y: pos.y });
  }
}
// J5 KVCH 2x4: top row above, bottom row below
const ps5 = await padMap('J5');
for (const p of ps5) {
  const top = p.y > -2665;
  await txt(p.num, p.x, top ? p.y + 110 : p.y - 110, 36, 6, 'default', 0);
  mapping.numbered.push({ des: 'J5', padNumber: p.num, x: p.x, y: top ? p.y + 110 : p.y - 110 });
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
return { count: created.length, mapping, size: blob.size, b64: btoa(bin) };
