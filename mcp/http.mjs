#!/usr/bin/env node
import http from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { createServer } from './server.mjs';

const MAX_BODY = 140 * 1024, MAX_ACTIVE = 2, MAX_PER_MINUTE = 30;
const reply = (res, status, message) => { if (!res.headersSent) res.writeHead(status, { 'content-type':'application/json', 'cache-control':'no-store' }); res.end(JSON.stringify({ error:message })); };
export function createHttpHandler({ token, allowedOrigins = [] } = {}) {
  if (typeof token !== 'string' || token.length < 32 || Buffer.byteLength(token) > 1024) throw new Error('OPENSHARK_MCP_TOKEN must contain at least 32 characters.');
  const secret = Buffer.from(token), origins = new Set(allowedOrigins); let active = 0, times = [];
  return async (req, res) => {
    res.setHeader('cache-control', 'no-store'); res.setHeader('x-content-type-options', 'nosniff');
    const auth = req.headers.authorization || '', supplied = Buffer.from(auth.startsWith('Bearer ') ? auth.slice(7) : '');
    if (supplied.length !== secret.length || !timingSafeEqual(supplied, secret)) return reply(res, 401, 'Unauthorized');
    if (req.headers.origin && !origins.has(req.headers.origin)) return reply(res, 403, 'Origin not allowed');
    if (req.url !== '/mcp') return reply(res, 404, 'Not found');
    if (req.method !== 'POST') return reply(res, 405, 'Only POST is supported');
    if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] || '')) return reply(res, 415, 'Expected application/json');
    const now = Date.now(); times = times.filter(t => t > now - 60000);
    if (times.length >= MAX_PER_MINUTE || active >= MAX_ACTIVE) return reply(res, 429, 'Server busy; try again later');
    times.push(now); active++;
    let server, transport;
    try {
      const chunks = []; let size = 0;
      for await (const chunk of req) { size += chunk.length; if (size > MAX_BODY) return reply(res, 413, 'Request too large'); chunks.push(chunk); }
      let body; try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { return reply(res, 400, 'Invalid JSON'); }
      server = await createServer({ hosted:true });
      transport = new StreamableHTTPServerTransport({ sessionIdGenerator:undefined, enableJsonResponse:true });
      await server.connect(transport);
      await transport.handleRequest(req, res, body);
    } catch { if (!res.headersSent) reply(res, 500, 'Request failed'); else res.end(); }
    finally { await transport?.close().catch(() => {}); await server?.close().catch(() => {}); active--; }
  };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const host = process.env.OPENSHARK_MCP_HOST || '127.0.0.1', port = Number(process.env.OPENSHARK_MCP_PORT || 8787);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid port.');
    const origins = (process.env.OPENSHARK_MCP_ORIGINS || '').split(',').map(x => x.trim()).filter(Boolean);
    const server = http.createServer(createHttpHandler({ token:process.env.OPENSHARK_MCP_TOKEN, allowedOrigins:origins }));
    server.requestTimeout = 30000; server.headersTimeout = 10000;
    server.listen(port, host, () => process.stderr.write(`OpenShark MCP listening on ${host}:${port}\n`));
  } catch (e) { process.stderr.write('OpenShark MCP HTTP could not start: ' + e.message + '\n'); process.exitCode = 1; }
}
