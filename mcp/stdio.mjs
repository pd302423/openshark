#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createServer } from './server.mjs';
try { await (await createServer()).connect(new StdioServerTransport()); }
catch { process.stderr.write('OpenShark MCP could not start. Check its installation and configuration.\n'); process.exitCode = 1; }
