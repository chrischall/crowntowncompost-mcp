import { defineFleetConfig } from '@chrischall/mcp-utils/test/vitest';

export default defineFleetConfig({
  include: ['tests/**/*.test.ts'],
  // Isolates the session cache into a temp dir and fails the suite if anything
  // reached the real ~/.crowntowncompost-mcp — see tests/_setup.ts.
  setupFiles: ['./tests/_setup.ts'],
});
