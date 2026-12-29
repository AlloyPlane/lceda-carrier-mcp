const paths = await eda.sys_FileSystem.getProjectsPaths();
const info = await eda.dmt_Project.getCurrentProjectInfo();
const out = { paths, infoKeys: Object.keys(info), name: info.name, uuid: info.uuid };
for (const k of ['path', 'folder', 'dir', 'projectPath', 'localPath']) { if (info[k] != null) out['info_' + k] = info[k]; }
try {
	const base = paths[0];
	const listing = await eda.sys_FileSystem.listFilesOfFileSystem(base.endsWith('/') ? base : base + '/');
	out.listing = (listing || []).map ? (listing || []).map((f) => f.name || f) : listing;
} catch (e) { out.listErr = e.message; }
return out;