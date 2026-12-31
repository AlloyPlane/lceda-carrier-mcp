#!/usr/bin/env node
// lceda-carrier-mcp: zero-dependency MCP stdio server (JSON-RPC 2.0).
// Supports both newline-delimited JSON and Content-Length framed messages.

import { TOOLS } from './lib/tools.mjs';
import { listComponentResources, readComponentResource } from './lib/componentGuide.mjs';
import { listRoutingResources, readRoutingResource } from './lib/routingGuide.mjs'; // @接口

const PROTOCOL_VERSION_FALLBACK = '2024-11-05';
const toolMap = new Map(TOOLS.map((t) => [t.name, t]));

import { SERVER_INSTRUCTIONS, PROMPTS } from "./lib/prompts.mjs";

const promptMap = new Map(PROMPTS.map((p) => [p.name, p]));

function writeMessage(obj, framed) {
  const body = JSON.stringify(obj);
  if (framed) {
    const len = Buffer.byteLength(body, 'utf8');
    process.stdout.write('Content-Length: ' + len + '\r\n\r\n' + body);
  } else {
    process.stdout.write(body + '\n');
  }
}

function sendResult(id, result, framed) {
  writeMessage({ jsonrpc: '2.0', id, result }, framed);
}

function sendError(id, code, message, framed) {
  writeMessage({ jsonrpc: '2.0', id, error: { code, message } }, framed);
}

async function handleRequest(msg, framed) {
  if (!msg || typeof msg !== 'object') return;
  // JSON-RPC 响应帧（客户端回给服务端请求的 result/error）：静默接收，不当未知 method 回 -32601
  if (msg.method === undefined && (Object.prototype.hasOwnProperty.call(msg, 'result') || Object.prototype.hasOwnProperty.call(msg, 'error'))) return;
  const method = msg.method;
  const id = msg.id;
  const isNotification = id === undefined || id === null;

  if (method === 'initialize') {
    sendResult(id, {
      protocolVersion: (msg.params && msg.params.protocolVersion) || PROTOCOL_VERSION_FALLBACK,
      capabilities: { tools: { listChanged: false }, prompts: { listChanged: false }, resources: { listChanged: false } },
      serverInfo: { name: 'lceda-carrier-mcp', version: '1.2.0' },
      instructions: SERVER_INSTRUCTIONS
    }, framed);
    return;
  }
  if (method === 'ping') {
    if (!isNotification) sendResult(id, {}, framed);
    return;
  }
  if (typeof method === 'string' && method.startsWith('notifications/')) return;

  if (method === 'resources/list') {
    if (!isNotification) sendResult(id, { resources: [...listComponentResources(), ...listRoutingResources()] }, framed); // @处理
    return;
  }
  if (method === 'resources/read') {
    if (isNotification) return;
    const uri = msg.params && msg.params.uri;
    const res = readComponentResource(uri) || readRoutingResource(uri); // @处理
    if (!res) {
      sendError(id, -32002, 'Resource not found: ' + String(uri) + '，可用 resources/list 查看全部资源 URI', framed);
      return;
    }
    sendResult(id, { contents: [{ uri: res.uri, mimeType: res.mimeType, text: res.text }] }, framed);
    return;
  }
  if (method === 'prompts/list') {
    if (!isNotification) {
      sendResult(id, { prompts: PROMPTS.map((p) => ({ name: p.name, description: p.description, arguments: p.arguments })) }, framed);
    }
    return;
  }
  if (method === 'prompts/get') {
    if (isNotification) return;
    const p = msg.params && promptMap.get(msg.params.name);
    if (!p) { sendError(id, -32602, 'Unknown prompt: ' + (msg.params && msg.params.name), framed); return; }
    const args = (msg.params && msg.params.arguments) || {};
    sendResult(id, {
      description: p.description,
      messages: [{ role: 'user', content: { type: 'text', text: p.build(args) } }]
    }, framed);
    return;
  }

  if (method === 'tools/list') {
    sendResult(id, {
      tools: TOOLS.map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema, ...(t.annotations ? { annotations: t.annotations } : {}) }))
    }, framed);
    return;
  }

  if (method === 'tools/call') {
    const name = msg.params && msg.params.name;
    const tool = toolMap.get(name);
    if (!tool) { sendError(id, -32602, 'Unknown tool: ' + name, framed); return; }
    const args = (msg.params && msg.params.arguments) || {};
    try {
      const out = await tool.handler(args);
      sendResult(id, {
        content: [{ type: 'text', text: typeof out === 'string' ? out : JSON.stringify(out) }]
      }, framed);
    } catch (e) {
      sendResult(id, {
        content: [{ type: 'text', text: JSON.stringify({ ok: false, error: String(e && e.message || e) }) }],
        isError: true
      }, framed);
    }
    return;
  }

  if (!isNotification) sendError(id, -32601, 'Method not found: ' + String(method), framed);
}

let buf = Buffer.alloc(0);
process.stdin.on('data', (chunk) => {
  buf = Buffer.concat([buf, chunk]);
  while (true) {
    // strip leading blank lines
    let start = 0;
    while (start < buf.length && (buf[start] === 10 || buf[start] === 13)) start++;
    if (start > 0) buf = buf.subarray(start);
    if (buf.length === 0) return;

    if (buf.toString('utf8', 0, 15).toLowerCase().startsWith('content-length:')) {
      const he = buf.indexOf('\r\n\r\n');
      if (he < 0) return;
      const header = buf.toString('utf8', 0, he);
      const m = header.match(/content-length:\s*(\d+)/i);
      if (!m) { buf = buf.subarray(he + 4); continue; }
      const len = parseInt(m[1], 10);
      if (buf.length < he + 4 + len) return;
      const bodyStr = buf.toString('utf8', he + 4, he + 4 + len);
      buf = buf.subarray(he + 4 + len);
      try { handleRequest(JSON.parse(bodyStr), true); } catch (e) { process.stderr.write('[lceda-carrier-mcp] parse error: ' + e.message + '\n'); }
    } else {
      const nl = buf.indexOf(10);
      if (nl < 0) return;
      const line = buf.toString('utf8', 0, nl).replace(/\r$/, '');
      buf = buf.subarray(nl + 1);
      if (!line.trim()) continue;
      try { handleRequest(JSON.parse(line), false); } catch (e) { process.stderr.write('[lceda-carrier-mcp] bad line: ' + e.message + '\n'); }
    }
  }
});

process.stdin.on('end', () => { process.exit(0); });
process.stderr.write('[lceda-carrier-mcp] stdio server started, tools=' + TOOLS.length + ', prompts=' + PROMPTS.length + '\n');
