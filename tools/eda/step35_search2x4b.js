const sys = '0819f05c4eef4c71ace90d822a990e87';
const out = {};
const dkeys = ['2EDGKRH', 'KF2EDGKRH', 'EDGKRH-5.08-2X4', '2X4P', '2EDGVTM-5.08-8'];
for (const k of dkeys) {
	try {
		const r = await eda.lib_Device.search(k, sys, undefined, undefined, 10, 1);
		out['dev:' + k] = (r || []).map((i) => ({ name: i.name, uuid: i.uuid, lcsc: i.supplierId, fp: i.footprintName || null }));
	} catch (e) { out['dev:' + k] = 'ERR:' + e.message; }
}
const fkeys = ['2EDGKRH', 'KF2EDGKRH', '2X4P-P5.08', '5.08-2X4'];
for (const k of fkeys) {
	try {
		const r = await eda.lib_Footprint.search(k, undefined, undefined, 10, 1);
		out['fp:' + k] = (r || []).map((i) => ({ name: i.name, uuid: i.uuid }));
	} catch (e) { out['fp:' + k] = 'ERR:' + e.message; }
}
return out;
