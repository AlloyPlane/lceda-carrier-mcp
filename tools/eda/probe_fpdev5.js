const sysLib = '0819f05c4eef4c71ace90d822a990e87';
const found = { 8: [], 6: [] };
for (let page = 1; page <= 6; page++) {
  const r = await eda.lib_Device.search('排母', sysLib, undefined, undefined, 200, page) || [];
  for (const d of r) {
    const fp = d.footprintName || '', lcsc = d.supplierId || '';
    if (/^C99/.test(lcsc)) continue;
    const m8 = fp.match(/^HDR-TH_8P-P2\.54-V-F(-R1-C8.*)?$/);
    const m6 = fp.match(/^HDR-TH_6P-P2\.54-V-F(-R1-C6.*)?$/);
    if (m8 && found[8].length < 6) found[8].push({ name: d.name, lcsc, fp, uuid: d.uuid });
    if (m6 && found[6].length < 6) found[6].push({ name: d.name, lcsc, fp, uuid: d.uuid });
  }
}
return found;
