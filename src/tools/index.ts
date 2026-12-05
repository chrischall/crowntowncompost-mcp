import type { McpServer } from '@modelcontextprotocol/server';
import type { CrownTownClient } from '../client.js';
import { registerHealthcheckTools } from './healthcheck.js';
import { registerAccountTools } from './account.js';
import { registerServiceTools } from './service.js';
import { registerBillingTools } from './billing.js';
import { registerSupportTools } from './support.js';

/**
 * Every tool registrar, bound to one client. The server (`src/index.ts`) and
 * the contract tests both consume this list, so a registrar cannot be served
 * without being tested, or tested without being served.
 */
export function toolRegistrars(client: CrownTownClient): Array<(server: McpServer) => void> {
  return [
    (s) => registerHealthcheckTools(s, client),
    (s) => registerAccountTools(s, client),
    (s) => registerServiceTools(s, client),
    (s) => registerBillingTools(s, client),
    (s) => registerSupportTools(s, client),
  ];
}
