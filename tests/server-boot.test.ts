import { join } from 'node:path';
import { defineServerBootSuite } from '@chrischall/mcp-utils/test';

// End-to-end boot guard: the npm bin (with node_modules) and the .mcpb bundle
// (copied alone, WITHOUT node_modules) both answer initialize + tools/list with
// no credentials configured (the deferred-config-error contract).
defineServerBootSuite({
  root: join(import.meta.dirname, '..'),
  minTools: 10, // a floor, never the exact count; the roster lives in tool-annotations.test.ts
  mustInclude: ['crowntown_healthcheck'],
  blankEnv: ['CROWNTOWN_USERNAME', 'CROWNTOWN_PASSWORD', 'CROWNTOWN_SESSION_COOKIE'],
});
