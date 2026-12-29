const libs = await eda.lib_LibrariesList.getAllLibrariesList();
const pers = await eda.lib_LibrariesList.getPersonalLibraryUuid();
const teams = await eda.dmt_Team.getAllTeamsInfo();
let cbb = null, cbbErr = null;
try { cbb = await eda.lib_Cbb.search('', pers, undefined, 5, 1); } catch (e) { cbbErr = e.message; }
return { libs: JSON.stringify(libs).slice(0, 1500), pers, teams: JSON.stringify(teams).slice(0, 800), cbb: JSON.stringify(cbb).slice(0, 1200), cbbErr };
