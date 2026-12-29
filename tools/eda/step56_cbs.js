const out = {};
for (const [tag, u] of [['all', undefined], ['sys', '0819f05c4eef4c71ace90d822a990e87']]) {
  try { out[tag] = JSON.stringify(await eda.lib_Cbb.search('TEST_CBB', u, undefined, 20, 1)).slice(0, 2000); }
  catch (e) { out[tag] = 'ERR ' + e.message; }
}
try { out.getWithUndefLib = JSON.stringify(await eda.lib_Cbb.search('TEST_CBB', undefined, undefined, 20, 1)); } catch (e) { out.getWithUndefLib = 'ERR ' + e.message; }
try { out.libsAgain = JSON.stringify(await eda.lib_LibrariesList.getAllLibrariesList()); } catch (e) { out.libsAgain = 'ERR ' + e.message; }
try { out.getCbb = JSON.stringify(await eda.lib_Cbb.get('0819f05c4eef4c71ace90d822a990e87', '0819f05c4eef4c71ace90d822a990e87')).slice(0, 300); } catch (e) { out.getCbb = 'ERR ' + e.message; }
return out;
