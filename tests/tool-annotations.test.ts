import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { annotationProblems, checkManifestRoster, listRegisteredTools, type ListedTool } from '@chrischall/mcp-utils/test';
import { client } from '../src/client.js';
import { toolRegistrars } from '../src/tools/index.js';

const root = join(import.meta.dirname, '..');
const readJson = (p: string) => JSON.parse(readFileSync(join(root, p), 'utf8'));

let tools: ListedTool[];
beforeAll(async () => {
  tools = await listRegisteredTools(toolRegistrars(client));
});

describe('tool annotations', () => {
  it('meets the fleet annotation rules (explicit hints; every write chooses destructiveHint)', () => {
    expect(annotationProblems(tools)).toEqual([]);
  });

  it('marks the tools that reach Crown Town staff destructive, and the self-reversible ones not', () => {
    // report_missed_pickup notifies staff and contact_support sends a message:
    // neither can be called back. skip_service is undone by action "unskip";
    // update_account by re-saving the prior values the preview shows.
    const destructive = Object.fromEntries(
      tools.filter((t) => t.annotations?.readOnlyHint !== true).map((t) => [t.name, t.annotations?.destructiveHint]),
    );
    expect(destructive).toEqual({
      crowntown_contact_support: true,
      crowntown_report_missed_pickup: true,
      crowntown_skip_service: false,
      crowntown_update_account: false,
    });
  });
});

describe('manifest.json stays in sync with the served surface', () => {
  it('lists exactly the served tools', () => {
    expect(checkManifestRoster({ root, registered: tools })).toEqual([]);
  });

  it('passes every env var server.json documents through mcp_config.env', () => {
    const manifest = readJson('manifest.json');
    const serverJson = readJson('server.json');
    const documented = (serverJson.packages[0].environmentVariables as { name: string }[]).map((v) => v.name).sort();
    expect(Object.keys(manifest.server.mcp_config.env).sort()).toEqual(documented);
    // ...and each one is wired to a user_config entry that exists.
    for (const [name, value] of Object.entries(manifest.server.mcp_config.env as Record<string, string>)) {
      const ref = /^\$\{user_config\.([^}]+)\}$/.exec(value)?.[1];
      expect(ref, name).toBeDefined();
      expect(manifest.user_config[ref!], name).toBeDefined();
    }
  });
});
