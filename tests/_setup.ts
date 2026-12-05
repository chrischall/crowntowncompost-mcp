// Suite-wide guard: no test may touch the developer's real session cache.
//
// The session cache resolves its path from MCP_DATA_DIR/HOME, so any test with
// CROWNTOWN_USERNAME + CROWNTOWN_PASSWORD set would read and write
// ~/.crowntowncompost-mcp/session.json. So: the cache is OFF by default, its
// path is pinned into a temp dir (a test that turns the cache ON still cannot
// reach $HOME), and a tripwire FAILS the suite if the real home was touched —
// asserting the outcome, because a client reading an INJECTED env bypasses the
// first two.
import { installHomeLeakGuard, isolateStateDir } from '@chrischall/mcp-utils/test';

const { realHome } = isolateStateDir({
  prefix: 'ctc-test-cache-',
  env: {
    CROWNTOWN_SESSION_CACHE: 'false',
    CROWNTOWN_SESSION_FILE: (dir) => `${dir}/session.json`,
  },
});
installHomeLeakGuard({ home: realHome, stateDirs: ['.crowntowncompost-mcp'], removeCreated: true });
