const queries = ['HDR-F_2.54_2x22P', 'HDR-F_2.54_1x6P', 'HDR-F_2.54_2x4P', 'HDR-F_2.54_1x10P', 'HDR-F_2.54_1x22P', 'HDR-F_2.54_2x20P'];
const out = {};
for (const q of queries) {
	try {
		const items = await eda.lib_Device.search(q, undefined, undefined, undefined, 6, 1);
		out[q] = (items || []).map((i) => ({ name: i.name, uuid: i.uuid, lcsc: i.supplierId, footprint: i.footprintName || i.footprint || null }));
	} catch (e) { out[q] = 'ERR:' + e.message; }
}
return out;