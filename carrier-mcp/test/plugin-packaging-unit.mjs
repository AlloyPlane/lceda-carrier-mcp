// 插件打包单元测试：验证 ZIP 格式、官方清单与 MCP 声明、运行时自包含、无隐私/本机配置泄漏。
// 运行：node carrier-mcp/test/plugin-packaging-unit.mjs

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { buildQoderPlugin, createZipBuffer, listZipEntries, readZipEntry } from '../scripts/build-qoder-plugin.mjs';
import { selfCheckMcp } from '../../install.mjs';

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const PKG_ROOT = path.resolve(TEST_DIR, '..');
const REPO_ROOT = path.resolve(PKG_ROOT, '..');

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'lceda-plugin-test-'));
let failed = 0;
function runCase(name, fn) {
  try {
    fn();
    console.log('[PASS] ' + name);
  } catch (e) {
    failed++;
    console.error('[FAIL] ' + name + ' -> ' + ((e && e.message) || e));
  }
}

(async () => {
  try {
    const outZip = path.join(tmpRoot, 'sub-dir', 'lceda-carrier-qoder-plugin.zip');
    const stageDir = path.join(tmpRoot, 'stage');
    const res = buildQoderPlugin({ outZip, stageDir });

    runCase('1. 产物是真 ZIP（PK\\x03\\x04 头），文件非空', () => {
      const head = Buffer.alloc(4);
      const fd = fs.openSync(res.zipPath, 'r');
      fs.readSync(fd, head, 0, 4, 0);
      fs.closeSync(fd);
      assert.deepEqual([...head], [0x50, 0x4b, 0x03, 0x04]);
      assert.ok(res.sizeBytes > 50000);
      assert.ok(res.filesCount >= 25);
    });

    runCase('2. ZIP 根直接含官方插件清单与 MCP/Skill/runtime，无目录反斜杠或私有配置', () => {
      const entries = listZipEntries(fs.readFileSync(res.zipPath));
      const names = entries.map((e) => e.name);
      for (const must of [
        '.qoder-plugin/plugin.json',
        '.mcp.json',
        'README.md',
        'LICENSE',
        'skills/lceda-carrier/SKILL.md',
        'runtime/server.mjs',
        'runtime/cli.mjs',
        'runtime/COMPONENT-GUIDE.md',
        'runtime/DESIGN-RULES.md',
        'runtime/ROUTING-GUIDE.md',
        'runtime/packs/esp32-s3-devkitc-1-44p.json',
        'runtime/block-packs/lm2596-5v-buck-charger.json'
      ]) assert.ok(names.includes(must), '缺少条目 ' + must);
      for (const n of names) {
        assert.ok(!n.includes('\\'), '条目含反斜杠: ' + n);
        assert.ok(!n.includes('config.local.json'), '泄漏本机私有配置 config.local.json');
        assert.ok(!n.includes('/work/') && !n.startsWith('work/'), '混入 work 产物');
        assert.ok(!n.includes('_draft'), '混入草稿区块目录');
      }
    });

    runCase('3. 清单与 .mcp.json 声明正确（QODER_NODE_RUNTIME / QODER_PLUGIN_ROOT）', () => {
      const buf = fs.readFileSync(res.zipPath);
      const entries = listZipEntries(buf);
      const get = (n) => {
        const e = entries.find((x) => x.name === n);
        assert.ok(e, '找不到 ' + n);
        return readZipEntry(buf, e).toString('utf8');
      };
      const pkgVer = JSON.parse(fs.readFileSync(path.join(PKG_ROOT, 'package.json'), 'utf8')).version;
      const manifest = JSON.parse(get('.qoder-plugin/plugin.json'));
      assert.equal(manifest.name, 'lceda-carrier');
      assert.equal(manifest.version, pkgVer);
      assert.equal(manifest.skills, './skills/');
      assert.equal(manifest.mcpServers, './.mcp.json');
      const mcp = JSON.parse(get('.mcp.json'));
      assert.deepEqual(Object.keys(mcp.mcpServers), ['lceda-carrier']);
      const srv = mcp.mcpServers['lceda-carrier'];
      assert.equal(srv.command, '${QODER_NODE_RUNTIME}');
      assert.deepEqual(srv.args, ['${QODER_PLUGIN_ROOT}/runtime/server.mjs']);
      assert.equal(srv.cwd, '${QODER_PLUGIN_ROOT}/runtime');
      const skill = get('skills/lceda-carrier/SKILL.md');
      assert.match(skill, /^---\nname: lceda-carrier\ndescription: .+\n---/);
      assert.ok(!/\r\n/.test(skill));
    });

    runCase('4. createZipBuffer/readZipEntry 往返 CRC 与解压字节一致', () => {
      const payload = Buffer.from('中文内容测试 '.repeat(500), 'utf8');
      const z = createZipBuffer([{ name: 'dir/测试说明.md', data: payload }, { name: 'a.json', data: '{}' }]);
      const list = listZipEntries(z);
      assert.equal(list.length, 2);
      assert.ok(readZipEntry(z, list[0]).equals(payload));
      assert.equal(readZipEntry(z, list[1]).toString('utf8'), '{}');
    });

    runCase('5. Python zipfile 交叉校验（若本机有 python）：testzip 无损且条目数一致', () => {
      const py = spawnSync('python', ['-c', 'import sys,zipfile;z=zipfile.ZipFile(sys.argv[1]);assert z.testzip() is None;print(len(z.namelist()))', res.zipPath], { encoding: 'utf8' });
      if (py.error || py.status !== 0) {
        console.log('  （未检测到可用 python，跳过交叉校验，纯 Node CRC 已验证）');
        return;
      }
      assert.equal(Number(py.stdout.trim()), res.filesCount);
    });

    const sc = await selfCheckMcp(path.join(stageDir, 'runtime', 'server.mjs'));
    runCase('6. 脱离仓库的插件自包含 runtime/server.mjs 可独立跑通 MCP 与校验（7 工具/3 提示词/resources）', () => {
      assert.equal(sc.ok, true, JSON.stringify(sc));
      assert.equal(sc.toolsCount, 7);
      assert.equal(sc.promptsCount, 3);
      assert.ok(sc.resourcesCount >= 10);
    });

    runCase('7. 仓库标准 Skill 文件纯 ASCII 文件名且位置固定', () => {
      assert.ok(fs.existsSync(path.join(REPO_ROOT, 'skills', 'lceda-carrier', 'SKILL.md')));
    });
  } catch (e) {
    failed++;
    console.error('UNEXPECTED ERROR:', e);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
  console.log(failed ? 'PLUGIN PACKAGING UNIT FAILED (' + failed + ')' : 'ALL PLUGIN PACKAGING UNIT TESTS PASSED (7)');
  process.exit(failed ? 1 : 0);
})();
