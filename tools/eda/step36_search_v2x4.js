const sys = '0819f05c4eef4c71ace90d822a990e87';
const out = {};
const dkeys = ['2EDGVTC', 'KF2EDGVTC', 'KVCH', '2EDGKVCH', '2EDGKVC', 'EDGVC-5.08-2X4', 'KF2EDGKRHM-5.08'];
for (const k of dkeys) {
	try {
		const r = await eda.lib_Device.search(k, sys, undefined, undefined, 10, 1);
		out['dev:' + k] = (r || []).map((i) => ({ name: i.name, uuid: i.uuid, lcsc: i.supplierId, fp: i.footprintName || null }));
	} catch (e) { out['dev:' + k] = 'ERR:' + e.message; }
}
return out;
