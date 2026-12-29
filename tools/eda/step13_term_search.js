const out = {};
const keys = ['KF301-8', '15EDGRC-8', 'CONN-TH_8P-P5.08', '8P-P5.08', 'TERMINAL-8P', 'KF301-5.08-8P'];
for (const k of keys) {
	try {
		const items = await eda.lib_Footprint.search(k, undefined, undefined, 8, 1);
		out[k] = (items || []).map((i) => ({ name: i.name, uuid: i.uuid }));
	} catch (e) { out[k] = 'ERR:' + e.message; }
}
return out;