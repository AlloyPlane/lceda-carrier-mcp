const out = {};
const keys = ['HDR-TH_22P-P2.54-V-F', 'KH-2.54PH180-1X22P', '2.54PH180', 'HDR-TH_22P-P2.54-V-F-1', 'SSW-122'];
for (const k of keys) {
	try {
		const items = await eda.lib_Footprint.search(k, undefined, undefined, 12, 1);
		out[k] = (items || []).map((i) => ({ name: i.name, uuid: i.uuid, lib: i.libraryUuid, type: i.type }));
	} catch (e) { out[k] = 'ERR:' + e.message; }
}
return out;