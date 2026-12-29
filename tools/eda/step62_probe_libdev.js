const out = {};
const ms = []; let o = eda.lib_Device;
while (o && o !== Object.prototype) { ms.push(...Object.getOwnPropertyNames(o)); o = Object.getPrototypeOf(o); }
out.methods = [...new Set(ms)].filter((k) => { try { return typeof eda.lib_Device[k] === 'function'; } catch (e) { return false; } });
out.searchLen = eda.lib_Device.search.length;
const sysLib = '0819f05c4eef4c71ace90d822a990e87';
try { const r = await eda.lib_Device.search('22P', sysLib); out.r1type = Object.prototype.toString.call(r); out.r1keys = r && typeof r === 'object' ? Object.keys(r).slice(0, 20) : null; out.r1sample = JSON.stringify(r).slice(0, 800); } catch (e) { out.e1 = e.message; }
try { const r2 = await eda.lib_Device.search('', sysLib); out.r2n = Array.isArray(r2) ? r2.length : null; out.r2sample = JSON.stringify(r2).slice(0, 600); } catch (e) { out.e2 = e.message; }
return out;
