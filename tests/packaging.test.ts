import { describe, it, expect } from 'vitest';
import { join } from 'node:path';
import { checkPackaging, checkReleaseFiles } from '@chrischall/mcp-utils/test';

const root = join(import.meta.dirname, '..');

describe('packaging', () => {
  it('package.json, plugin.json, .mcp.json, server.json and manifest.json meet the publish invariants', () => {
    expect(checkPackaging({ root })).toEqual([]);
  });

  it('every version-bearing file is registered with release-please and agrees with package.json', () => {
    expect(checkReleaseFiles({ root })).toEqual([]);
  });
});
