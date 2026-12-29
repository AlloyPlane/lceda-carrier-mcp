const sys = '0819f05c4eef4c71ace90d822a990e87';
const out = {};
const dkeys = ['PTB5.08-8P-GN-01-ZC', '2X4P 5.08', '2x4 5.08', 'KF2EDGVC-5.08-8P', '2EDGVC-5.08-8', '8P 5.08 2R'];
for (const k of dkeys) {
	try {
		const r = await eda.lib_Device.search(k, sys, undefined, undefined, 10, 1);
		out['dev:' + k] = (r || []).map((i) => ({ name: i.name, uuid: i.uuid, lcsc: i.supplierId, fp: i.footprintName || null }));
	} catch (e) { out['dev:' + k] = 'ERR:' + e.message; }
}
const fkeys = ['KF2EDGVC-5.08-8P', '2EDGVC-5.08-8', 'P5.08-V-F-R2', '5.08-V-F-R2-C4', '2X4P-P5.08'];
for (const k of fkeys) {
	try {
		const r = await eda.lib_Footprint.search(k, undefined, undefined, 10, 1);
		out['fp:' + k] = (r || []).map((i) => ({ name: i.name, uuid: i.uuid }));
	} catch (e) { out['fp:' + k] = 'ERR:' + e.message; }
}
return out;