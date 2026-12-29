const out = {};
out.zoomSrc = String(eda.dmt_EditorControl.zoomToRegion);
const ms = []; let o = eda.dmt_Project;
while (o && o !== Object.prototype) { ms.push(...Object.getOwnPropertyNames(o)); o = Object.getPrototypeOf(o); }
out.projMethods = [...new Set(ms)].filter((k) => typeof eda.dmt_Project[k] === 'function');
out.sysDir = typeof eda.sys_FileSystem.getDocumentsPath === 'function' ? await eda.sys_FileSystem.getDocumentsPath() : null;
return out;
