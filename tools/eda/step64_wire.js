const out = {};
const comps = await eda.sch_PrimitiveComponent.getAll();
const list = [];
for (const c of comps) {
  const des = typeof c.getState_Designator === 'function' ? c.getState_Designator() : null;
  if (!des || String(des).indexOf('U') !== 0) continue;
  const id = c.getState_PrimitiveId();
  const pins = await eda.sch_PrimitiveComponent.getAllPinsByPrimitiveId(id);
  list.push({ id, x: c.getState_X(), y: c.getState_Y(), pins: pins.map((p) => ({ x: p.getState_X(), y: p.getState_Y(), num: p.getState_PinNumber() })) });
}
list.sort((a, b) => a.x - b.x);
out.found = list.length;
await eda.sch_PrimitiveComponent.modify(list[0].id, { designator: 'J1' });
await eda.sch_PrimitiveComponent.modify(list[1].id, { designator: 'J2' });
const netMap = { 1: 'TEST_SIG_A', 2: 'TEST_SIG_B', 3: 'GND' };
out.wires = [];
for (const L of list) {
  for (const p of L.pins) {
    const net = netMap[p.num];
    if (!net) continue;
    const dir = p.x < L.x ? -1 : 1;
    const ex = p.x + dir * 30, ey = p.y;
    const w = await eda.sch_PrimitiveWire.create([[p.x, p.y, ex, ey]], net);
    out.wires.push({ id: L.id, pin: p.num, px: p.x, py: p.y, ok: !!w, wid: w && w.getState_PrimitiveId ? w.getState_PrimitiveId() : null });
  }
}
// GND flags at stub ends of pin 3 for realism
await new Promise((r) => setTimeout(r, 800));
const pinsAfter = await eda.sch_PrimitiveComponent.getAllPinsByPrimitiveId(list[0].id);
out.netsAfter = pinsAfter.filter((p) => ['1', '2', '3'].indexOf(p.getState_PinNumber()) >= 0).map((p) => ({ num: p.getState_PinNumber(), net: p.getState_Net ? p.getState_Net() : 'no getter' }));
await eda.sch_Document.save();
await new Promise((r) => setTimeout(r, 1500));
return out;
