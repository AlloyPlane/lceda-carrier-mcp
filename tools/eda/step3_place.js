const PCB = '45b4ad5bc6afc47c';
await eda.dmt_EditorControl.openDocument(PCB);
await new Promise((r) => setTimeout(r, 2500));
const sysLib = await eda.lib_LibrariesList.getSystemLibraryUuid();

const defs = [
	{ des: 'J1', uuid: '3ae5d170bbd24200bf1290ebc00f0e77', x: 800, y: -600, label: 'ESP32-S3 J1' },
	{ des: 'J2', uuid: '3ae5d170bbd24200bf1290ebc00f0e77', x: 800, y: -1500, label: 'ESP32-S3 J3' },
	{ des: 'J3', uuid: '09ccf5acea794893af16623d8faa25ad', x: 600, y: -2700, label: 'MPU6050' },
	{ des: 'J4', uuid: '0ffff4cae9cf4612b8df05e9f087ca50', x: 1800, y: -2700, label: 'PCA9685' },
	{ des: 'J5', uuid: 'ea44c844763647ad8e43af25616e4934', x: 3200, y: -2700, label: 'BTS7960' },
	{ des: 'J6', uuid: '68daa908f82941a7ba026666341d7b2d', x: 600, y: -4000, label: 'AUDIO-A' },
	{ des: 'J7', uuid: '68daa908f82941a7ba026666341d7b2d', x: 2000, y: -4000, label: 'AUDIO-B' },
	{ des: 'J8', uuid: '68daa908f82941a7ba026666341d7b2d', x: 3400, y: -4000, label: 'AUDIO-AEC' }
];

const placed = [];
for (const d of defs) {
	const comp = await eda.pcb_PrimitiveComponent.create({ libraryUuid: sysLib, uuid: d.uuid }, 1, d.x, d.y, 0, false);
	const id = comp.getState_PrimitiveId();
	await eda.pcb_PrimitiveComponent.modify(id, { designator: d.des });
	placed.push({ des: d.des, id, label: d.label, footprint: comp.getState_Footprint(), x: comp.getState_X(), y: comp.getState_Y(), rot: comp.getState_Rotation() });
}
await new Promise((r) => setTimeout(r, 6000));

const out = [];
for (const p of placed) {
	const pins = await eda.pcb_PrimitiveComponent.getAllPinsByPrimitiveId(p.id);
	const pads = pins.map((pin) => {
		let n = null;
		try { n = pin.getState_PadNumber(); } catch (e) {}
		if (n == null) { try { n = pin.getState_Number(); } catch (e) {} }
		if (n == null) { try { n = pin.getState_Name(); } catch (e) {} }
		return { n, x: pin.getState_X(), y: pin.getState_Y() };
	});
	const xs = pads.map((a) => a.x), ys = pads.map((a) => a.y);
	const bbox = { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) };
	out.push(Object.assign({}, p, { pinCount: pads.length, pads, bbox }));
}
return { sysLib, components: out };