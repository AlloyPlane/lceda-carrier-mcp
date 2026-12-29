const sys = '0819f05c4eef4c71ace90d822a990e87';
const out = {};
const dkeys = ['PTB5.08', 'PTB', 'LAIL', 'PTB5.08-8P', 'PTB5.08-4P'];
for (const k of dkeys) {
	try {
		const r = await eda.lib_Device.search(k, sys, undefined, undefined, 10, 1);
		out['dev:' + k] = (r || []).map((i) => ({ name: i.name, uuid: i.uuid, lcsc: i.supplierId, fp: i.footprintName || null }));
	} catch (e) { out['dev:' + k] = 'ERR:' + e.message; }
}
for (const k of ['PTB5.08', 'PTB']) {
	try {
		const r = await eda.lib_Footprint.search(k, undefined, undefined, 10, 1);
		out['fp:' + k] = (r || []).map((i) => ({ name: i.name, uuid: i.uuid }));
	} catch (e) { out['fp:' + k] = 'ERR:' + e.message; }
}
try {
	const r = await eda.lib_Cbb.search('PTB', undefined, undefined, 10, 1);
	out.cbb = (r || []).map((i) => ({ name: i.name, uuid: i.uuid }));
} catch (e) { out.cbb = 'ERR:' + e.message; }
return out;