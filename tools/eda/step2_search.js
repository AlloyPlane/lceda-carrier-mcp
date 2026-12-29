const sysLib = await eda.lib_LibrariesList.getSystemLibraryUuid();
const queries = ['排母 2.54 2x22', '排母 2.54 1x8', '排母 2.54 1x6', '排母 2.54 2x4', 'HDR-F-2.54_2x22P', 'HDR-F-2.54_1x8P'];
const out = { systemLibrary: sysLib, results: {} };
for (const q of queries) {
	try {
		const items = await eda.lib_Device.search(q);
		out.results[q] = (items || []).slice(0, 4).map((i) => ({
			name: i.name, uuid: i.uuid, lcsc: i.supplierId, libraryUuid: i.libraryUuid,
			footprint: i.footprintName || i.footprint || null
		}));
	} catch (e) {
		out.results[q] = 'ERR:' + e.message;
	}
}
return out;