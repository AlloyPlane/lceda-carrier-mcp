const uuid = await eda.dmt_Project.createProject(
	'扩展板全家福',
	'carrier-all-in-one',
	undefined,
	undefined,
	'ESP32-S3+MPU6050+PCA9685+BTS7960+音频模块 统一卡槽插接板 试点',
	undefined,
	EDMT_ProjectFileFormat.EPRJ3
);
if (!uuid) return { error: 'createProject failed' };
await eda.dmt_Project.openProject(uuid);
await new Promise((r) => setTimeout(r, 3000));
const p = await eda.dmt_Project.getCurrentProjectInfo();
return {
	uuid: p.uuid,
	name: p.name,
	board: p.data[0].name,
	schematic: p.data[0].schematic.name,
	page: p.data[0].schematic.page[0].uuid,
	pcb: p.data[0].pcb.uuid,
	halfOffline: eda.sys_Environment.isHalfOfflineMode(),
	version: eda.sys_Environment.getEditorCurrentVersion()
};