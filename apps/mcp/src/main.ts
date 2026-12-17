#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createMcpServer, httpClient } from './server';

const url = process.env.POPOCHE_URL ?? 'http://localhost:8787';
const token = process.env.POPOCHE_TOKEN;
if (!token) {
  console.error('POPOCHE_TOKEN manquant : créez un jeton dans Réglages › Accès API.');
  process.exit(1);
}
const server = createMcpServer(httpClient(url, token));
await server.connect(new StdioServerTransport());
