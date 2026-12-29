const PCB = '45b4ad5bc6afc47c';
await eda.dmt_EditorControl.openDocument(PCB);
await new Promise((r) => setTimeout(r, 2000));
const sysLib = '0819f05c4eef4c71ace90d822a990e87';
const fp = 'de6487b8ce214c47ba653e2a55349b60';
await eda.pcb_PrimitiveComponent.delete(['8ee7211529430ccd', '1e07df592c4e98b0']);
await new Promise((r) => setTimeout(r, 2500));
const defs = [{ des: 'J1', x: 800, y: -600 }, { des: 'J2', x: 800, y: -1500 }];
const placed = [];
for (const d of defs) {
	const comp = await eda.pcb_PrimitiveComponent.create({ libraryType: '4', libraryUuid: sysLib, uuid: fp }, 1, d.x, d.y, 0, false);
	const id = comp.getState_PrimitiveId();
	await eda.pcb_PrimitiveComponent.modify(id, { designator: d.des });
	placed.push({ des: d.des, id, footprint: comp.getState_Footprint(), x: comp.getState_X(), y: comp.getState_Y() });
}
await new Promise((r) => setTimeout(r, 5000));
const out = [];
for (const p of placed) {
	const pins = await eda.pcb_PrimitiveComponent.getAllPinsByPrimitiveId(p.id);
	const pads = pins.map((pin) => { let n = null; try { n = pin.getState_PadNumber(); } catch (e) {} return { n, x: pin.getState_X(), y: pin.getState_Y() }; });
	const xs = pads.map((a) => a.x).sort((a, b) => a - b);
	const gaps = []; for (let i = 0; i < xs.length - 1; i++) gaps.push(Math.round((xs[i + 1] - xs[i]) * 100) / 100);
	const ys = pads.map((a) => a.y);
	out.push(Object.assign({}, p, { pinCount: pads.length, pitchMil: gaps[0], allGaps: gaps, bbox: { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) }, pads }));
}
return { components: out };