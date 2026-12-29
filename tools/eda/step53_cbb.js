const out = {};
for (const m of ['create', 'get', 'openProjectInEditor', 'copy', 'modify']) {
  out['cbb_' + m] = eda.lib_Cbb[m].toString().slice(0, 350);
}
out.createProject = eda.dmt_Project.createProject.toString().slice(0, 400);
out.createBoard = eda.dmt_Board.createBoard.toString().slice(0, 300);
let sysLib = null, err1 = null;
try { sysLib = await eda.lib_LibrariesList.getSystemLibraryUuid(); } catch (e) { err1 = e.message; }
out.sysLib = sysLib; out.err1 = err1;
let cls = null, err2 = null;
try { cls = await eda.lib_Classification.getAllClassificationTree(sysLib); } catch (e) { err2 = e.message; }
out.cls = JSON.stringify(cls).slice(0, 600); out.err2 = err2;
let projInfo = null;
try { projInfo = await eda.dmt_Project.getCurrentProjectInfo(); } catch (e) {}
out.curProj = JSON.stringify(projInfo).slice(0, 600);
return out;
