const out = {};
const keys = ['', '排针', '排母', '端子', 'HDR', '2.54', '连接器', '接插件', 'header', 'terminal'];
for (const k of keys) {
	try {
		const items = await eda.lib_PanelLibrary.search(k, undefined, undefined, 8, 1);
		out[k] = (items || []).map((i) => ({ name: i.name, uuid: i.uuid, lib: i.libraryUuid }));
		if (k === '' && items && items[0]) out['_sampleKeys'] = Object.keys(items[0]);
	} catch (e) { out[k] = 'ERR:' + e.message; }
}
return out;