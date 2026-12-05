#!/usr/bin/env node
import { runMcp } from '@chrischall/mcp-utils';
import { VERSION } from './version.js';
import { client } from './client.js';
import { toolRegistrars } from './tools/index.js';

// The client is a module-level singleton (constructed in client.ts) so the
// deferred-config-error pattern holds: the server boots and answers the host's
// install-time tools/list probe even without CROWNTOWN_USERNAME/PASSWORD — the
// config error only surfaces on the first tool call.
await runMcp({
  name: 'crowntowncompost-mcp',
  version: VERSION,
  banner: `[crowntowncompost-mcp] v${VERSION} — customer access to the Crown Town Compost portal via username/password login. This project was developed and is maintained by AI (Claude). Use at your own discretion.`,
  tools: toolRegistrars(client),
});
