import { mintMeta } from '@chrischall/mcp-utils/mint';

/**
 * `_meta.mint` context-group hints for a Crown Town Compost tool (the shared
 * vocabulary lives in `@chrischall/mcp-utils/mint`).
 *
 * Every tool here is in the `home` group. `subject` is never set: the server
 * signs in to ONE portal account and no tool takes a choice of address or
 * account, so there is nothing a person's subject could be matched against.
 */
export const homeMeta = mintMeta('home');

/** What people call this service. */
export const COMPOST_ALIASES = ['compost', 'compost pickup', 'compost bin', 'food scraps'];
