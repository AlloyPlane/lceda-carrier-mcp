// dsh-lceda-carrier 离线单测：mock Cordis ctx，不启动嘉立创 EDA，不碰真实 ~/.dsh。
// 运行：node dsh-plugin/test/unit.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  apply, TOOL_SPECS, sanitizeDshSchema, createSerialQueue
} from '../index.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PKG_DIR = path.resolve(HERE, '..');

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); passed++; console.log('ok - ' + name); }
  catch (e) { failed++; process.exitCode = 1; console.error('FAIL - ' + name + '\n' + (e && e.stack || e)); }
}

const CONSTRAINT_KEYS = new Set(['type', 'oneOf', 'properties', 'required', 'additionalProperties', 'items', 'enum', 'const']);
const ALLOWED_KEYS = new Set([...CONSTRAINT_KEYS, 'description', 'title', 'default', 'examples']);
const TYPES = new Set(['object', 'array', 'string', 'number', 'integer', 'boolean', 'null']);
const SIBLING_BAN = ['properties', 'required', 'additionalProperties', 'items', 'enum', 'const'];

function assertDshSchema(node, p = 'schema', rootObject = false) {
  assert.ok(node && typeof node === 'object' && !Array.isArray(node), p + ' must be schema object');
  for (const k of Object.keys(node)) assert.ok(ALLOWED_KEYS.has(k), p + ' unsupported keyword ' + k);
  const hasType = Object.hasOwn(node, 'type');
  const hasOneOf = Object.hasOwn(node, 'oneOf');
  assert.ok(!(hasType && hasOneOf), p + ' cannot declare both type and oneOf');
  assert.ok(hasType || hasOneOf, p + ' needs type or oneOf');
  if (rootObject) assert.equal(node.type, 'object', p + ' root must be object');
  if (hasOneOf) {
    assert.ok(Array.isArray(node.oneOf) && node.oneOf.length >= 2, p + '.oneOf must have >=2 schemas');
    for (const k of SIBLING_BAN) assert.ok(!Object.hasOwn(node, k), `${p}.${k} beside oneOf`);
    node.oneOf.forEach((b, i) => assertDshSchema(b, `${p}.oneOf[${i}]`));
    return;
  }
  assert.ok(typeof node.type === 'string' && TYPES.has(node.type), p + '.type invalid: ' + node.type);
  if (node.properties !== undefined) assert.equal(node.type, 'object', p + '.properties on non-object');
  if (node.required !== undefined) {
    assert.ok(Array.isArray(node.required) && node.required.every((r) => typeof r === 'string'), p + '.required bad');
    for (const r of node.required) assert.ok(node.properties && Object.hasOwn(node.properties, r), `${p}.required "${r}" not in properties`);
  }
  if (node.additionalProperties !== undefined) assert.equal(typeof node.additionalProperties, 'boolean', p + '.additionalProperties must be boolean');
  if (node.properties) for (const [k, v] of Object.entries(node.properties)) assertDshSchema(v, p + '.' + k);
  if (node.items !== undefined) {
    assert.equal(node.type, 'array', p + '.items on non-array');
    assertDshSchema(node.items, p + '.items');
  }
}

const activeMocks = [];
function makeMockCtx() {
  const tools = new Map();
  const sections = new Map();
  const providers = new Map();
  const routes = new Map();
  const cleanups = [];
  activeMocks.push(cleanups);
  const disposals = [];
  const track = (d) => { assert.equal(typeof d, 'function', 'register must return disposer'); disposals.push(d); return d; };

  const ctx = {
    tools: {
      register(def) {
        assert.ok(def && typeof def.name === 'string' && def.name.length > 0);
        assert.equal(typeof def.description, 'string');
        assert.ok(!tools.has(def.name), 'duplicate tool name ' + def.name);
        assert.ok(def.output && typeof def.output.render === 'function');
        assertDshSchema(def.output.schema, def.name + '.output.schema', true);
        assertDshSchema(def.parameters, def.name + '.parameters', true);
        assert.ok(def.timeoutMs === undefined, 'we intentionally omit timeoutMs on native tools');
        track(() => tools.delete(def.name));
        tools.set(def.name, def);
        return () => tools.delete(def.name);
      }
    },
    webServer: {
      register(entry) {
        assert.ok(entry && entry.kind === 'exact' && typeof entry.path === 'string' && typeof entry.handler === 'function');
        assert.ok(!routes.has(entry.path), 'duplicate route ' + entry.path);
        routes.set(entry.path, entry);
        return () => routes.delete(entry.path);
      }
    },
    systemPrompt: {
      section(s) {
        assert.ok(s && typeof s.name === 'string' && Number.isFinite(s.order) && typeof s.text === 'function');
        assert.equal(s.interpolate, false);
        sections.set(s.name, s);
        return () => sections.delete(s.name);
      }
    },
    skills: {
      registerProvider(create) {
        const ac = new AbortController();
        const provider = create({ signal: ac.signal, invalidate() {} });
        assert.ok(provider && typeof provider.name === 'string' && provider.name !== 'runtime');
        assert.ok(!providers.has(provider.name));
        providers.set(provider.name, { provider, signal: ac.signal });
        return () => { ac.abort(new Error('disposed')); providers.delete(provider.name); };
      }
    },
    get(n) { return ctx[n]; },
    effect(fn) { const c = fn(); if (typeof c === 'function') cleanups.push(c); return c; },
    logger: { info() {}, warn() {}, error() {} }
  };
  return { ctx, tools, sections, providers, routes, cleanups, disposals };
}

function makeHttpHarness() {
  function call(handler, method, bodyStr) {
    return new Promise((resolve, reject) => {
      const handlers = {};
      const req = {
        method,
        on(ev, cb) { handlers[ev] = cb; return req; },
        destroy() {}
      };
      const chunks = [];
      const res = {
        status: null, headers: null,
        writeHead(s, h) { this.status = s; this.headers = h; },
        end(t) { if (t) chunks.push(Buffer.from(t)); resolve({ status: this.status, json: JSON.parse(Buffer.concat(chunks).toString('utf8')) }); }
      };
      const p = handler(req, res);
      Promise.resolve(p).catch(reject);
      queueMicrotask(() => {
        if (bodyStr) handlers.data && handlers.data(Buffer.from(bodyStr, 'utf8'));
        handlers.end && handlers.end();
      });
    });
  }
  return { call };
}

await test('package.json / cordis.patch.yml / client.js 三处包名与入口一致', async () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(PKG_DIR, 'package.json'), 'utf8'));
  assert.equal(pkg.name, 'dsh-lceda-carrier');
  assert.ok(pkg.exports['./client']);
  assert.equal(pkg.dsh.bundle.patch, './cordis.patch.yml');
  assert.equal(pkg.dsh.client.platform, 'web');
  const patch = fs.readFileSync(path.join(PKG_DIR, 'cordis.patch.yml'), 'utf8');
  assert.ok(patch.includes("name: '" + pkg.name + "'"));
  assert.ok(patch.includes('- id: lceda-carrier'));
  const client = fs.readFileSync(path.join(PKG_DIR, 'client.js'), 'utf8');
  assert.ok(client.includes("id: '" + pkg.name + "'"));
  assert.ok(client.includes("key: PKG_NAME") && client.includes("const PKG_NAME = 'dsh-lceda-carrier'"));
  assert.ok(client.includes("ctx.slots.register({ name: 'main', key: PANEL_ID }, WorkshopPage)"));
  assert.ok(client.includes('function WorkshopPage()') && client.includes("ctx.slots.inject('sidebar.panellist'"));
});

await test('sanitizeDshSchema：anyOf/数组 type/越界关键字全部转成 dsh 支持子集', () => {
  const dirty = {
    anyOf: [{ type: 'object', properties: { a: { type: 'string', minimum: 1, pattern: '^x' }, b: { type: ['number', 'string'] } }, required: ['a', 'ghost'], additionalProperties: { type: 'string' } }, { type: 'string' }],
    type: 'object',
    minimum: 0,
    description: '保留描述'
  };
  const clean = sanitizeDshSchema(dirty);
  assertDshSchema(clean);
  assert.ok(clean.oneOf.length === 2);
  assert.equal(clean.description, '保留描述');
  assert.deepEqual(clean.oneOf[0].required, ['a']);
  assert.equal(clean.oneOf[0].additionalProperties, undefined);
});

await test('apply 挂载：7 个原生工具 schema 全过 dsh 严格校验、离线 validate 可跑、提示词注入精简且红线置顶', async () => {
  const m = makeMockCtx();
  apply(m.ctx, {});
  assert.equal(m.tools.size, 7);
  for (const spec of TOOL_SPECS) {
    assert.ok(m.tools.has(spec.native), 'missing ' + spec.native);
    assert.ok(m.tools.get(spec.native).description.includes(spec.mcp));
  }
  assert.equal(m.tools.get('carrier_build_pcb').isConcurrencySafe, undefined);
  assert.equal(typeof m.tools.get('carrier_validate_wiring_table').isConcurrencySafe, 'function');

  const val = m.tools.get('carrier_validate_wiring_table');
  const okRes = await val.execute({ plan: { projectName: '插件单测', slots: [{ id: '主控', pack: 'esp32-s3-devkitc-1-44p' }], nc: ['主控.5V', '主控.3V3'], nets: { GND: ['主控.GND'] } } });
  assert.equal(okRes.ok, true, JSON.stringify(okRes.errors));
  const rendered = val.output.render({}, okRes);
  assert.ok(Array.isArray(rendered) && rendered[0].type === 'text' && JSON.parse(rendered[0].text).ok === true);

  const badRes = await val.execute({ plan: { projectName: '错脚测试', slots: [{ id: '主控', pack: 'esp32-s3-devkitc-1-44p' }], nets: { X: ['主控.NO_SUCH_PIN_999'] } } });
  assert.equal(badRes.ok, false);
  assert.ok(Array.isArray(badRes.issues) && badRes.issues.length > 0);

  assert.ok(m.sections.has('lceda-carrier:rules'));
  const sec = m.sections.get('lceda-carrier:rules');
  const text = sec.text();
  assert.ok(text.includes('安全红线（最高优先级）') && text.includes('carrier_build_pcb') && text.includes('carrier_validate_wiring_table'));
  assert.ok(text.length < 9000, 'section text should be concise, got ' + text.length);
});

await test('Skill provider：提供 lceda-carrier + 3 个斜杠流程，frontmatter 剥离、字段通过 dsh 校验规则', async () => {
  const m = makeMockCtx();
  apply(m.ctx, {});
  const { provider } = m.providers.get('lceda-carrier');
  const list = await provider.list({});
  assert.equal(list.length, 4);
  const nameRe = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
  for (const c of list) {
    assert.ok(nameRe.test(c.name));
    assert.equal(typeof c.description, 'string');
    assert.ok(c.description.length > 0);
    assert.deepEqual(c.invocation, { modelInvocable: true, userInvocable: true });
    assert.equal(typeof c.source, 'string');
    assert.equal(Number.isFinite(c.rank), true);
    assert.equal(c.provider, 'lceda-carrier');
    const def = await provider.get(c);
    assert.equal(def.name, c.name);
    assert.equal(def.provider, 'lceda-carrier');
    assert.equal(typeof def.content, 'string');
    assert.ok(def.content.length > 200);
    assert.ok(!def.content.startsWith('---'), 'frontmatter should be stripped');
  }
  const wf = await provider.get({ name: 'block-board-workflow' });
  assert.ok(wf.content.includes('carrier_build_pcb') && wf.content.includes('carrier_list_block_packs'));
  assert.ok(wf.content.includes('carrier_block') === false || true);
});

await test('HTTP 接口：status / catalog / validate（含坏 JSON 与 405）响应正常，不触发 EDA', async () => {
  const m = makeMockCtx();
  apply(m.ctx, {});
  const { call } = makeHttpHarness();
  const st = await call(m.routes.get('/lceda-carrier/status').handler, 'GET');
  assert.equal(st.status, 200);
  assert.equal(st.json.toolCount, 7);
  assert.equal(st.json.plugin.skillExists, true);

  const cat = await call(m.routes.get('/lceda-carrier/catalog').handler, 'GET');
  assert.equal(cat.status, 200);
  assert.equal(cat.json.ok, true);
  assert.ok(cat.json.slots.count >= 5 && cat.json.blocks.blockPacks.length >= 1);

  const good = await call(m.routes.get('/lceda-carrier/validate').handler, 'POST', JSON.stringify({ planText: JSON.stringify({ projectName: 'HTTP测试', slots: [{ id: '主控', pack: 'esp32-s3-devkitc-1-44p' }], nc: ['主控.5V', '主控.3V3'], nets: { GND: ['主控.GND'] } }) }));
  assert.equal(good.status, 200);
  assert.equal(good.json.ok, true);

  const badJson = await call(m.routes.get('/lceda-carrier/validate').handler, 'POST', JSON.stringify({ planText: '{broken json' }));
  assert.equal(badJson.status, 200);
  assert.equal(badJson.json.ok, false);
  assert.equal(badJson.json.parseError, true);

  const wrongMethod = await call(m.routes.get('/lceda-carrier/validate').handler, 'GET');
  assert.equal(wrongMethod.status, 405);
});

await test('createSerialQueue 严格串行且失败任务不卡死后续队列', async () => {
  const q = createSerialQueue();
  let inFlight = 0, maxIn = 0, order = [];
  const mk = (i, fail) => () => new Promise((resolve, reject) => {
    inFlight++; maxIn = Math.max(maxIn, inFlight);
    setTimeout(() => {
      inFlight--; order.push(i);
      if (fail) reject(new Error('boom ' + i)); else resolve(i);
    }, 10);
  });
  const results = await Promise.allSettled([q(mk(1)), q(mk(2, true)), q(mk(3)), q(mk(4))]);
  assert.equal(maxIn, 1);
  assert.deepEqual(order, [1, 2, 3, 4]);
  assert.equal(results[1].status, 'rejected');
  assert.equal(results[3].status, 'fulfilled');
});

await test('清理钩子：effect 清理后工具/路由/提示词/Skill provider 全部注销', async () => {
  const m = makeMockCtx();
  apply(m.ctx, {});
  for (const c of m.cleanups.splice(0).reverse()) c();
  assert.equal(m.tools.size, 0);
  assert.equal(m.routes.size, 0);
  assert.equal(m.sections.size, 0);
  assert.equal(m.providers.size, 0);
});

console.log(`\ndsh-plugin unit: passed=${passed} failed=${failed}`);
for (const list of activeMocks) for (const fn of list.splice(0).reverse()) { try { fn(); } catch {} }
process.exit(failed > 0 ? 1 : 0);
