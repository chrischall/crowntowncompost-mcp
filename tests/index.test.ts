import { describe, it, expect, afterAll } from 'vitest';
import { createTestHarness } from './helpers.js';
import { client } from '../src/client.js';
import { toolRegistrars } from '../src/tools/index.js';

let harness: Awaited<ReturnType<typeof createTestHarness>>;
afterAll(async () => { if (harness) await harness.close(); });

describe('full tool surface', () => {
  it('registers the complete tool roster', async () => {
    harness = await createTestHarness((s) => {
      for (const register of toolRegistrars(client)) register(s);
    });
    const names = (await harness.listTools()).map((t) => t.name).sort();
    expect(names).toEqual([
      'crowntown_contact_support',
      'crowntown_get_account',
      'crowntown_get_dashboard',
      'crowntown_get_pickup_schedule',
      'crowntown_healthcheck',
      'crowntown_list_invoices',
      'crowntown_list_service_history',
      'crowntown_list_upcoming_services',
      'crowntown_report_missed_pickup',
      'crowntown_skip_service',
      'crowntown_update_account',
    ]);
  });

  // `harness.listTools()` returns names only, so read the full metadata off the
  // raw MCP client to assert annotations + the confirmation gate.
  const fullTools = async () => (await harness.client.listTools()).tools;

  it('marks every mutating tool as non-readOnly and gives it the confirm-token gate (and no bare confirm flag)', async () => {
    const tools = await fullTools();
    const writes = ['crowntown_skip_service', 'crowntown_update_account', 'crowntown_report_missed_pickup', 'crowntown_contact_support'];
    for (const name of writes) {
      const t = tools.find((x) => x.name === name)!;
      expect(t.annotations?.readOnlyHint, name).toBe(false);
      const props = Object.keys((t.inputSchema as { properties?: Record<string, unknown> }).properties ?? {});
      expect(props, name).toContain('confirmToken');
      expect(props, name).not.toContain('confirm');
      expect(t.description, name).toMatch(/confirmToken/);
    }
  });

  it('marks every read tool readOnly', async () => {
    const tools = await fullTools();
    const reads = ['crowntown_healthcheck', 'crowntown_get_dashboard', 'crowntown_get_account', 'crowntown_get_pickup_schedule', 'crowntown_list_service_history', 'crowntown_list_upcoming_services', 'crowntown_list_invoices'];
    for (const name of reads) {
      expect(tools.find((x) => x.name === name)!.annotations?.readOnlyHint, name).toBe(true);
    }
  });
});
