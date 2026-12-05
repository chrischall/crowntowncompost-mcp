import { createViewKit } from '@chrischall/mcp-utils';

/**
 * The rungs this server's read tools honour. Compact only strips image/avatar
 * URLs: the repo holds no verified record of which portal fields matter, so a
 * subtractive projection is the honest ceiling until a real payload is
 * captured (an invented field list could drop a field a caller needs).
 */
export const CTC_VIEWS = ['compact', 'full'] as const;

const NOTE =
  'compact strips image/avatar URLs from the response; "full" returns Crowntown Compost\'s payload untouched. ' +
  'No field projection: this server has no verified record of which Crowntown Compost fields matter, and inventing ' +
  'one would risk dropping a field a caller needs.';

/**
 * `viewArg()` — the `view` parameter every read tool in this server takes.
 * `viewResponse(view, data)` — answer in the requested rung. Only ever called
 * from a READ tool: a write's response is a receipt with nothing to strip.
 */
export const { viewArg, viewResponse } = createViewKit(CTC_VIEWS, { note: NOTE, label: 'crowntowncompost-mcp' });
