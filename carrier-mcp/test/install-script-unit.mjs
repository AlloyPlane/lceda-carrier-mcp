// 一键安装脚本单元测试：只在临时假 home 目录操作，绝不触碰真实 ~/.qoder-cn / ~/.dsh / ~/.claude。
// 运行：node carrier-mcp/test/install-script-unit.mjs

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runInstaller } from '../../install.mjs';

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'lceda-install-test-'));
let failed = 0;
async function runCase(name, fn) {
  try {
    await fn();
    console.log('[PASS] ' + name);
  } catch (e) {
    failed++;
    console.error('[FAIL] ' + name + ' -> ' + ((e && e.stack) || e));
  }
}
const norm = (p) => String(p).replace(/\\/g, '/');
const START_MARK = '# >>> lceda-carrier-mcp (managed by installer) >>>';
const CODEX_MARK = START_MARK;

(async () => {
  try {
    await runCase('1. qoder-cn：合并保留已有 MCP 与顶层设置、自动备份、真实自检出板校验、卸载移除本项', async () => {
      const home = path.join(tmpRoot, 'h1');
      const mcpFile = path.join(home, '.qoder-cn', 'settings.json');
      fs.mkdirSync(path.dirname(mcpFile), { recursive: true });
      fs.writeFileSync(mcpFile, JSON.stringify({ theme: 'dark', mcpServers: { 'other-srv': { command: 'foo', args: [] } } }), 'utf8');

      const r1 = await runInstaller({ clients: ['qoder-cn'], home });
      assert.equal(r1.ok, true);
      assert.deepEqual(r1.selfCheck, { ok: true, toolsCount: 7, promptsCount: 3, resourcesCount: r1.selfCheck.resourcesCount, validateOk: true });
      const doc1 = JSON.parse(fs.readFileSync(mcpFile, 'utf8'));
      assert.equal(doc1.theme, 'dark');
      assert.deepEqual(doc1.mcpServers['other-srv'], { command: 'foo', args: [] });
      assert.ok(norm(doc1.mcpServers['lceda-carrier'].args[0]).endsWith('carrier-mcp/server.mjs'));
      assert.ok(fs.readdirSync(path.dirname(mcpFile)).some((f) => f.startsWith('settings.json.bak-lceda-')));
      assert.ok(fs.existsSync(path.join(home, '.qoder-cn', 'skills', 'lceda-carrier', 'SKILL.md')));

      await runInstaller({ clients: ['qoder-cn'], home, skipCheck: true });
      const doc2 = JSON.parse(fs.readFileSync(mcpFile, 'utf8'));
      assert.deepEqual(Object.keys(doc2.mcpServers).sort(), ['lceda-carrier', 'other-srv']);

      const ru = await runInstaller({ clients: ['qoder-cn'], home, uninstall: true });
      assert.equal(ru.ok, true);
      const docU = JSON.parse(fs.readFileSync(mcpFile, 'utf8'));
      assert.equal(docU.mcpServers['lceda-carrier'], undefined);
      assert.ok(docU.mcpServers['other-srv']);
      assert.ok(!fs.existsSync(path.join(home, '.qoder-cn', 'skills', 'lceda-carrier')));
    });

    await runCase('2. dsh：cordis.patch.yml 安全插入/重复装不翻倍/卸载字节级还原原文，Skill 放官方目录', async () => {
      const home = path.join(tmpRoot, 'h2');
      const dshHome = path.join(home, '.dsh');
      const patchFile = path.join(dshHome, 'cordis.patch.yml');
      const original = '# 用户原有注释\n- insert:\n    - id: existing-plugin\n      name: some-other-pkg\n';
      fs.mkdirSync(dshHome, { recursive: true });
      fs.writeFileSync(patchFile, original, 'utf8');

      const r1 = await runInstaller({ clients: ['dsh'], home, dshHome });
      assert.equal(r1.ok, true);
      const t1 = fs.readFileSync(patchFile, 'utf8');
      assert.ok(t1.includes(original.trim()));
      assert.ok(t1.includes("@deepseek-ai/dsh-mcp-client"));
      assert.ok(t1.includes('serverName: lceda_carrier'));
      assert.equal(t1.split(START_MARK).length - 1, 1);
      assert.ok(fs.existsSync(path.join(dshHome, 'skills', 'lceda-carrier', 'SKILL.md')));

      await runInstaller({ clients: ['dsh'], home, dshHome, skipCheck: true });
      assert.equal(fs.readFileSync(patchFile, 'utf8').split(START_MARK).length - 1, 1);

      await runInstaller({ clients: ['dsh'], home, dshHome, uninstall: true });
      assert.equal(fs.readFileSync(patchFile, 'utf8'), original);
      assert.ok(!fs.existsSync(path.join(dshHome, 'skills', 'lceda-carrier')));
    });

    await runCase('3. dsh：原本没有 cordis.patch.yml 时，装完创建、卸载删除新建文件恢复原状', async () => {
      const home = path.join(tmpRoot, 'h3');
      const dshHome = path.join(home, 'custom-dsh');
      const patchFile = path.join(dshHome, 'cordis.patch.yml');
      await runInstaller({ clients: ['dsh'], home, dshHome, skipCheck: true });
      assert.ok(fs.existsSync(patchFile));
      await runInstaller({ clients: ['dsh'], home, dshHome, uninstall: true });
      assert.ok(!fs.existsSync(patchFile), '卸载后应恢复为文件不存在');
    });

    await runCase('4. dsh：现有 cordis.patch.yml 非顶层数组时不动原文件，另存独立补丁并在卸载清理', async () => {
      const home = path.join(tmpRoot, 'h4');
      const patchFile = path.join(home, '.dsh', 'cordis.patch.yml');
      const nonArray = 'someKey: value\n';
      fs.mkdirSync(path.dirname(patchFile), { recursive: true });
      fs.writeFileSync(patchFile, nonArray, 'utf8');
      const r = await runInstaller({ clients: ['dsh'], home, skipCheck: true });
      assert.equal(r.targets[0].mcp.mode, 'separate-patch');
      assert.equal(fs.readFileSync(patchFile, 'utf8'), nonArray);
      const fb = path.join(home, '.dsh', 'cordis.patch.lceda-carrier.yml');
      assert.ok(fs.existsSync(fb));
      await runInstaller({ clients: ['dsh'], home, uninstall: true });
      assert.ok(!fs.existsSync(fb));
      assert.equal(fs.readFileSync(patchFile, 'utf8'), nonArray);
    });

    await runCase('5. --install-to 持久复制与 --lceda-exe 环境变量；--dry-run 零落盘', async () => {
      const home = path.join(tmpRoot, 'h5');
      const dest = path.join(home, 'persist', 'app');
      const r = await runInstaller({ clients: ['qoder-cn'], home, installTo: dest, lcedaExe: 'D:\\Tools\\lceda-pro.exe', skipCheck: true });
      assert.equal(r.relocated, true);
      const cfg = JSON.parse(fs.readFileSync(path.join(home, '.qoder-cn', 'settings.json'), 'utf8'));
      const e = cfg.mcpServers['lceda-carrier'];
      assert.ok(norm(e.args[0]).startsWith(norm(dest) + '/carrier-mcp/server.mjs'));
      assert.equal(e.env.LCEDA_PRO_EXE, 'D:\\Tools\\lceda-pro.exe');
      assert.ok(fs.existsSync(path.join(dest, 'carrier-mcp', 'COMPONENT-GUIDE.md')));

      const dryHome = path.join(tmpRoot, 'dry-home');
      const rd = await runInstaller({ clients: ['qoder-cn'], home: dryHome, dryRun: true });
      assert.equal(rd.ok, true);
      assert.ok(!fs.existsSync(path.join(dryHome, '.qoder-cn')));
    });

    await runCase('6. 目标 mcp.json 损坏时拒绝覆盖，原文件字节不变', async () => {
      const home = path.join(tmpRoot, 'h6');
      const mcpFile = path.join(home, '.qoder-cn', 'settings.json');
      fs.mkdirSync(path.dirname(mcpFile), { recursive: true });
      const bad = '{ broken json';
      fs.writeFileSync(mcpFile, bad, 'utf8');
      let threw = false;
      try { await runInstaller({ clients: ['qoder-cn'], home, skipCheck: true }); } catch { threw = true; }
      assert.equal(threw, true);
      assert.equal(fs.readFileSync(mcpFile, 'utf8'), bad);
    });

    await runCase('7. codex：TOML 标记块幂等插入、保留其它服务与设置、900s 超时、卸载精确移除、非托管同名段拒绝覆盖', async () => {
      const home = path.join(tmpRoot, 'h7');
      const codexDir = path.join(home, '.codex');
      const tomlFile = path.join(codexDir, 'config.toml');
      fs.mkdirSync(codexDir, { recursive: true });
      const orig = 'model = "deepseek-chat"' + "\n\n[mcp_servers.other]\ncommand = \"foo\"\n";
      fs.writeFileSync(tomlFile, orig, 'utf8');

      const r1 = await runInstaller({ clients: ['codex'], home, skipCheck: true });
      assert.equal(r1.ok, true);
      const t1 = fs.readFileSync(tomlFile, 'utf8');
      assert.ok(t1.includes('model = "deepseek-chat"') && t1.includes('[mcp_servers.other]'));
      assert.ok(t1.includes('[mcp_servers.lceda-carrier]') && t1.includes('tool_timeout_sec = 900'));
      assert.ok(fs.existsSync(path.join(codexDir, 'skills', 'lceda-carrier', 'SKILL.md')));

      await runInstaller({ clients: ['codex'], home, skipCheck: true });
      const t2 = fs.readFileSync(tomlFile, 'utf8');
      assert.equal(t2.split(CODEX_MARK).length - 1, 1, '重复安装不得出现重复段');

      await runInstaller({ clients: ['codex'], home, uninstall: true });
      assert.equal(fs.readFileSync(tomlFile, 'utf8'), orig);
      assert.ok(!fs.existsSync(path.join(codexDir, 'skills', 'lceda-carrier')));

      fs.writeFileSync(tomlFile, '[mcp_servers.lceda-carrier]\ncommand = "custom-node"\n', 'utf8');
      let threw = false;
      try { await runInstaller({ clients: ['codex'], home, skipCheck: true }); } catch { threw = true; }
      assert.equal(threw, true);
      assert.ok(fs.readFileSync(tomlFile, 'utf8').includes('custom-node'));
    });

    await runCase('8. dsh-native：原生 bundle 写入 dependencies/bundles 与 junction，幂等，卸载只移除本插件', async () => {
      const home = path.join(tmpRoot, 'h8');
      const dshHome = path.join(home, '.dsh');
      const profDir = path.join(dshHome, 'profiles', 'desktop');
      fs.mkdirSync(path.join(profDir, 'node_modules'), { recursive: true });
      const pkgFile = path.join(profDir, 'package.json');
      const origPkg = {
        name: 'dsh-profile-desktop', private: true,
        dependencies: { '@local/keep-me': 'link:D:/keep' },
        dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@local/keep-me'] } }
      };
      fs.writeFileSync(pkgFile, JSON.stringify(origPkg, null, 2), 'utf8');

      const r1 = await runInstaller({ clients: ['dsh-native'], home, dshHome, skipCheck: true });
      assert.equal(r1.ok, true);
      const p1 = JSON.parse(fs.readFileSync(pkgFile, 'utf8'));
      assert.equal(p1.dependencies['@local/keep-me'], 'link:D:/keep');
      assert.equal(typeof p1.dependencies['dsh-lceda-carrier'], 'string');
      assert.ok(p1.dsh.profile.bundles.includes('dsh-lceda-carrier'));
      assert.ok(fs.existsSync(path.join(profDir, 'node_modules', 'dsh-lceda-carrier', 'index.mjs')));

      await runInstaller({ clients: ['dsh-native'], home, dshHome, skipCheck: true });
      const p2 = JSON.parse(fs.readFileSync(pkgFile, 'utf8'));
      assert.equal(p2.dsh.profile.bundles.filter((b) => b === 'dsh-lceda-carrier').length, 1);

      const ru = await runInstaller({ clients: ['dsh-native'], home, dshHome, uninstall: true });
      assert.equal(ru.ok, true);
      const pu = JSON.parse(fs.readFileSync(pkgFile, 'utf8'));
      assert.equal(pu.dependencies['dsh-lceda-carrier'], undefined);
      assert.equal(pu.dsh.profile.bundles.includes('dsh-lceda-carrier'), false);
      assert.ok(pu.dependencies['@local/keep-me']);
      assert.ok(!fs.existsSync(path.join(profDir, 'node_modules', 'dsh-lceda-carrier')));
    });
  } catch (e) {
    failed++;
    console.error('UNEXPECTED ERROR:', e);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
  console.log(failed ? 'INSTALL SCRIPT UNIT FAILED (' + failed + ')' : 'ALL INSTALL SCRIPT UNIT TESTS PASSED (8)');
  process.exit(failed ? 1 : 0);
})();
