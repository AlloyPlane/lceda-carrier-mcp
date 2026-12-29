const queries = ['22P 排母', 'HDR-F-2.54_1x22P', '1x22P', '2x4P 排母', 'HDR-F-2.54_2x4P', 'HDR-F_2.54_2x4', '2x4 2.54 排母', 'HDR-F_2.54_1x20P'];
const out = {};
for (const q of queries) {
	try {
		const items = await eda.lib_Device.search(q, undefined, undefined, undefined, 5, 1);
		out[q] = (items || []).map((i) => ({ name: i.name, uuid: i.uuid, lcsc: i.supplierId, footprint: i.footprintName || i.footprint || null }));
	} catch (e) { out[q] = 'ERR:' + e.message; }
}
return out;