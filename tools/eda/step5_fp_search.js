const out = {};
const keys = ['HDR-TH_22P-P2.54', '22P P2.54', '1x22P', 'P2.54-V-F', 'HDR-F_2.54_1x22P', '排母', '排针', '端子'];
for (const k of keys) {
	try {
		const items = await eda.lib_Footprint.search(k, undefined, undefined, 8, 1);
		out[k] = (items || []).map((i) => ({ name: i.name, uuid: i.uuid, lib: i.libraryUuid }));
		if (items && items[0]) out['_sampleKeys_' + k] = Object.keys(items[0]);
	} catch (e) { out[k] = 'ERR:' + e.message; }
}
return out;