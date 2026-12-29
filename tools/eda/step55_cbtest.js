const cands = [
  ['syslib', '0819f05c4eef4c71ace90d822a990e87'],
  ['projdir', 'C:\\Users\\Public\\Documents\\LCEDA-Pro\\projects'], // @内部 按需改成你自己电脑的 LCEDA-Pro projects 路径
  ['libfolder', 'C:\\Users\\Public\\Documents\\LCEDA-Pro\\libraries\\新建文件夹'], // @内部 按需改成你自己的库目录
  ['libfolder_rel', '新建文件夹'],
];
const res = [];
for (const [tag, u] of cands) {
  try {
    const r = await eda.lib_Cbb.create(u, 'TEST_CBB_PROBE_' + tag, undefined, 'probe');
    res.push({ tag, ok: true, r: JSON.stringify(r).slice(0, 400) });
  } catch (e) {
    res.push({ tag, ok: false, err: String(e && e.message ? e.message : e).slice(0, 400) });
  }
}
return res;
