const out = {};
const keys = ['22P', '1X22P', 'HDR-F_2.54_1x22', '2.54 22P', '22P 2.54'];
for (const k of keys) {
	try {
		const items = await eda.lib_Device.search(k, undefined, undefined, 12, 1);
		out[k] = (items || []).map((i) => ({ name: i.name, uuid: i.uuid, lcsc: i.supplierId, fp: i.footprintName || i.footprint || null }));
	} catch (e) { out[k] = 'ERR:' + e.message; }
}
return out;