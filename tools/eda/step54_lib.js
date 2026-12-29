const out = {};
for (const m of ['getPersonalLibraryUuid', 'getAllLibrariesList', 'registerExtendLibrary', 'getProjectLibraryUuid']) {
  out[m] = eda.lib_LibrariesList[m].toString().slice(0, 400);
}
out.classCreate = eda.lib_Classification.createPrimary.toString().slice(0, 300);
return out;
