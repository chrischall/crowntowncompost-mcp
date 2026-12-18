import { describe, it, expect, afterEach } from 'vitest';
import { expectCanonicalReadContract, expectMintHintContract, mintHintReport, type ListedTool } from '@chrischall/mcp-utils/test';
import { createTestHarness } from './helpers.js';
import { CrownTownClient } from '../src/client.js';
import { AuthManager } from '../src/auth.js';
import type { PortalRequest, PortalResponse, PortalTransport } from '../src/transport.js';
import { toolRegistrars } from '../src/tools/index.js';
import { CALENDAR_HTML, LOGIN_PAGE_HTML } from './fixtures/pages.js';

/**
 * The mcp-host context-groups contract (`_meta.mint`), asserted against the
 * SERVED tool list rather than a hand-kept table, so a tool added later without
 * a hint fails here.
 */

function res(partial: Partial<PortalResponse> = {}): PortalResponse {
  return { status: 200, body: '', url: 'https://portal.crowntowncompost.com/accounts/', setCookie: [], contentType: 'text/html', ...partial };
}
const json = (obj: unknown): PortalResponse => res({ body: JSON.stringify(obj), contentType: 'application/json' });

class MockTransport implements PortalTransport {
  constructor(private readonly handler: (req: PortalRequest) => PortalResponse) {}
  async request(req: PortalRequest): Promise<PortalResponse> {
    if (req.path.includes('/accounts/login/')) {
      return req.method === 'GET'
        ? res({ body: LOGIN_PAGE_HTML, setCookie: ['csrftoken=CSRFCOOKIE; Path=/'] })
        : res({ status: 302, location: '/accounts/', setCookie: ['sessionid=SESSION; Path=/; HttpOnly'] });
    }
    return this.handler(req);
  }
}

let harness: Awaited<ReturnType<typeof createTestHarness>> | undefined;
afterEach(async () => {
  if (harness) await harness.close();
  harness = undefined;
});

async function setup(handler: (req: PortalRequest) => PortalResponse = () => res()) {
  const transport = new MockTransport(handler);
  const auth = new AuthManager(transport, { username: 'u', password: 'p' });
  const client = new CrownTownClient({ transport, auth });
  harness = await createTestHarness((s) => {
    for (const register of toolRegistrars(client)) register(s);
  });
  return harness;
}

type Listed = ListedTool & { inputSchema: { properties?: Record<string, any> } };

async function served(): Promise<Listed[]> {
  const h = await setup();
  return (await h.client.listTools()).tools as Listed[];
}

async function text(name: string, args: Record<string, unknown>, handler: (req: PortalRequest) => PortalResponse): Promise<string> {
  const h = await setup(handler);
  const out = (await h.callTool(name, args)) as { content: { type: string; text: string }[]; isError?: boolean };
  expect(out.isError, JSON.stringify(out)).toBeFalsy();
  return out.content[0]!.text;
}

const BRIEF_LINE = /^.+ — (\d{4}-\d{2}-\d{2}|no date) — .+$/;

describe('_meta.mint hints', () => {
  it('meets the context-groups contract: every tool but the healthcheck in "home", valid hints, one canonical per intent', async () => {
    expectMintHintContract(await served(), { prefix: 'crowntown', domain: 'home' });
  });

  it('assigns the intent that fits each tool', async () => {
    expect(mintHintReport(await served(), { prefix: 'crowntown' }).byIntent).toEqual({
      lookup: [
        'crowntown_get_dashboard',
        'crowntown_get_account',
        'crowntown_list_service_history',
        'crowntown_get_pickup_schedule',
      ],
      change: ['crowntown_update_account', 'crowntown_skip_service'],
      'whats-on': ['crowntown_list_upcoming_services'],
      'whats-due': ['crowntown_list_invoices'],
      send: ['crowntown_report_missed_pickup', 'crowntown_contact_support'],
    });
  });

  it('the canonical reads are the upcoming pickups (whats-on) and the open invoices (whats-due), each taking view "brief", with no subject', async () => {
    const tools = await served();
    const { canonical } = mintHintReport(tools, { prefix: 'crowntown' });
    expect([...canonical].sort()).toEqual(['crowntown_list_invoices', 'crowntown_list_upcoming_services']);
    for (const name of canonical) {
      expect(tools.find((t) => t.name === name)!.inputSchema.properties?.view?.enum, name).toContain('brief');
    }
    // One account, nothing listable to choose between: no subject anywhere.
    for (const t of tools) expect((t._meta?.mint as { subject?: string } | undefined)?.subject, t.name).toBeUndefined();
  });

  it('records each canonical read as ranged or standing', async () => {
    const tools = await served();
    expectCanonicalReadContract(tools, {
      // Every collection day has a date, the one its line prints.
      crowntown_list_upcoming_services: 'ranged',
      // The portal gives an invoice only its issue date, never a due date, so a
      // range over it would hide an older invoice that is still owed.
      crowntown_list_invoices: 'standing',
    });
    const upcoming = tools.find((t) => t.name === 'crowntown_list_upcoming_services')!;
    expect((upcoming._meta!.mint as { when?: unknown }).when).toEqual({ start: 'start', end: 'end' });
  });

  it('both canonical reads document that the brief lines come inside the untrusted-data envelope', async () => {
    // A caller reading the description must not expect bare text lines.
    const tools = await served();
    for (const name of ['crowntown_list_invoices', 'crowntown_list_upcoming_services']) {
      const tool = tools.find((t) => t.name === name)!;
      expect(tool.description, name).toContain('untrusted-data envelope');
      const view = tool.inputSchema.properties?.view as { description?: string } | undefined;
      expect(view?.description, name).toContain('untrusted-data envelope');
    }
  });
});

describe('crowntown_list_upcoming_services view "brief"', () => {
  // Wrapped in the untrusted-data envelope like every brief answer (the
  // contract's one shape for the gateway), even though these words are the
  // server's own.
  const lines = async (body: string) => {
    const parsed = JSON.parse(await text('crowntown_list_upcoming_services', { view: 'brief' }, () => res({ body })));
    expect(parsed.untrusted_content).toBe(true);
    return parsed.data as string[];
  };

  it('answers one line per day, "title — ISO date — status", inside the envelope', async () => {
    const out = await lines(CALENDAR_HTML);
    expect(out).toEqual([
      'Compost pickup — 2026-08-07 — scheduled',
      'Compost pickup — 2026-08-14 — scheduled',
      'Compost pickup — 2026-08-21 — skipped',
    ]);
    for (const l of out) {
      expect(l).toMatch(BRIEF_LINE);
      expect(l.length).toBeLessThanOrEqual(120);
    }
  });

  it('says "-- none" when nothing is upcoming', async () => {
    expect(await lines('<html></html>')).toEqual(['-- none']);
  });

  it('reads an undated day as "no date"', async () => {
    const html = '<button class="submit-skip" data-action="skip" data-clid="1" data-rid="2" data-route-date="">Skip</button>';
    expect(await lines(html)).toEqual(['Compost pickup — no date — scheduled']);
  });

  it('reads an unrecognised button action as "unknown" rather than guessing', async () => {
    const html = '<button class="submit-skip" data-action="hold" data-clid="1" data-rid="2" data-route-date="Aug. 7, 2026">?</button>';
    expect(await lines(html)).toEqual(['Compost pickup — 2026-08-07 — unknown']);
  });

  it('keeps the full answer by default', async () => {
    const out = JSON.parse(await text('crowntown_list_upcoming_services', {}, () => res({ body: CALENDAR_HTML })));
    expect(out.count).toBe(3);
  });
});

describe('crowntown_list_upcoming_services date range', () => {
  const NOTE = '-- only days with a skip button are listed; days the portal marks "Not Skippable" are not';
  const UNDATED_HTML =
    CALENDAR_HTML + '<button class="submit-skip" data-action="skip" data-clid="1" data-rid="2" data-route-date="">Skip</button>';
  const brief = async (args: Record<string, unknown>, body = CALENDAR_HTML) =>
    JSON.parse(await text('crowntown_list_upcoming_services', { view: 'brief', ...args }, () => res({ body }))).data as string[];
  const day = (iso: string, status = 'scheduled') => `Compost pickup — ${iso} — ${status}`;

  it('keeps the days in the range, both ends inclusive', async () => {
    expect(await brief({ start: '2026-08-07', end: '2026-08-14' })).toEqual([NOTE, day('2026-08-07'), day('2026-08-14')]);
  });

  it('leaves out the days just outside either end', async () => {
    expect(await brief({ start: '2026-08-08', end: '2026-08-20' })).toEqual([NOTE, day('2026-08-14')]);
  });

  it('leaves an omitted end open', async () => {
    expect(await brief({ start: '2026-08-14' })).toEqual([NOTE, day('2026-08-14'), day('2026-08-21', 'skipped')]);
    await harness!.close();
    expect(await brief({ end: '2026-08-07' })).toEqual([NOTE, day('2026-08-07')]);
  });

  it('says "-- none" for an empty range, with the note on what the list cannot see', async () => {
    expect(await brief({ start: '2026-08-08', end: '2026-08-09' })).toEqual([NOTE, '-- none']);
  });

  it('counts undated days in one note rather than dropping them silently', async () => {
    expect(await brief({ start: '2026-08-21', end: '2026-08-21' }, UNDATED_HTML)).toEqual([
      NOTE,
      '-- 1 upcoming day without a readable date not shown',
      day('2026-08-21', 'skipped'),
    ]);
  });

  it('filters the full view by the same days and reports the undated count', async () => {
    const out = JSON.parse(
      await text('crowntown_list_upcoming_services', { start: '2026-08-14', end: '2026-08-14' }, () => res({ body: UNDATED_HTML })),
    );
    expect(out.count).toBe(1);
    expect(out.services.map((s: { rid: string }) => s.rid)).toEqual(['2827']);
    expect(out.undated_not_shown).toBe(1);
    expect(out.range_note).toBe(NOTE.slice(3));
  });

  it('adds nothing to either view when no date is given', async () => {
    const full = JSON.parse(await text('crowntown_list_upcoming_services', {}, () => res({ body: UNDATED_HTML })));
    expect(Object.keys(full)).toEqual(['count', 'note', 'services']);
    expect(full.count).toBe(4);
    await harness!.close();
    expect(await brief({}, UNDATED_HTML)).toEqual([
      day('2026-08-07'), day('2026-08-14'), day('2026-08-21', 'skipped'), 'Compost pickup — no date — scheduled',
    ]);
  });

  it('refuses a date that is not YYYY-MM-DD', async () => {
    const h = await setup(() => res({ body: CALENDAR_HTML }));
    const out = (await h.callTool('crowntown_list_upcoming_services', { start: 'Aug 7, 2026' })) as { isError?: boolean };
    expect(out.isError).toBe(true);
  });
});

describe('crowntown_list_invoices view "brief"', () => {
  const row = (id: number, payable: boolean, over: Record<string, unknown> = {}) => ({
    RecordID: id, number: `INV-${id}`, date: 'Aug 1, 2026', amount: '$44.00', status: payable ? 'open' : 'paid',
    invoice_pdf: '', receipt_url: '', hosted_invoice_url: '', is_payable: payable, invoice_id: id, ...over,
  });
  const page = (data: unknown[], pages = 1, total = data.length) =>
    json({ meta: { page: 1, pages, perpage: 100, total, sort: 'desc', field: 'date' }, qs: '', data });

  const envelope = (out: string) => {
    const parsed = JSON.parse(out);
    expect(parsed.untrusted_content).toBe(true);
    expect(parsed.note).toMatch(/Crown Town Compost/);
    expect(Array.isArray(parsed.data)).toBe(true);
    return parsed.data as string[];
  };

  it('defaults to the payable invoices and answers lines inside the untrusted-data envelope', async () => {
    const out = await text('crowntown_list_invoices', { view: 'brief' }, () => page([row(1, false), row(2, true, { date: 'Jul 1, 2026' })]));
    const lines = envelope(out);
    expect(lines).toEqual(['Invoice INV-2 $44.00 — 2026-07-01 — open']);
    for (const l of lines) {
      expect(l).toMatch(BRIEF_LINE);
      expect(l.length).toBeLessThanOrEqual(120);
    }
  });

  it('says "-- none" inside the envelope when nothing is owed', async () => {
    expect(envelope(await text('crowntown_list_invoices', { view: 'brief' }, () => page([row(1, false)])))).toEqual(['-- none']);
  });

  it('notes a partial page as "-- N of M shown"', async () => {
    const out = await text('crowntown_list_invoices', { view: 'brief', per_page: 1 }, () => page([row(1, true), row(2, true), row(3, true)]));
    expect(envelope(out)).toEqual(['Invoice INV-1 $44.00 — 2026-08-01 — open', '-- 1 of 3 shown']);
  });

  it('publishes payable_only with default: false (the full view\'s default), while brief still picks payable when it is absent', async () => {
    const tool = (await served()).find((t) => t.name === 'crowntown_list_invoices')!;
    expect(tool.inputSchema.properties?.payable_only).toMatchObject({ type: 'boolean', default: false });
    const out = await text('crowntown_list_invoices', { view: 'brief' }, () => page([row(1, false), row(2, true)]));
    expect(envelope(out)).toEqual(['Invoice INV-2 $44.00 — 2026-08-01 — open']);
  });

  it('honours an explicit payable_only: false', async () => {
    const out = await text('crowntown_list_invoices', { view: 'brief', payable_only: false }, () => page([row(1, false), row(2, true)], 2, 5));
    expect(envelope(out)).toEqual([
      'Invoice INV-1 $44.00 — 2026-08-01 — paid',
      'Invoice INV-2 $44.00 — 2026-08-01 — open',
      '-- 2 of 5 shown',
    ]);
  });

  it('shortens a long line to 120 chars and keeps the date and status', async () => {
    const out = await text('crowntown_list_invoices', { view: 'brief' }, () => page([row(1, true, { number: 'X'.repeat(200) })]));
    const [line] = envelope(out);
    expect(line!.length).toBeLessThanOrEqual(120);
    expect(line).toMatch(/… — 2026-08-01 — open$/);
  });

  it('cuts the line as a WHOLE when the portal status alone would overflow, title first', async () => {
    const status = 'S'.repeat(200);
    const out = await text('crowntown_list_invoices', { view: 'brief' }, () => page([row(1, true, { status })]));
    const [line] = envelope(out);
    expect(line!.length).toBeLessThanOrEqual(120);
    expect(line).toMatch(/^Invoice INV-1 \$44\.00 — 2026-08-01 — S+…$/);
  });

  it('keeps the full answer (all invoices) by default', async () => {
    const out = JSON.parse(await text('crowntown_list_invoices', {}, () => page([row(1, false), row(2, true)])));
    expect(out.total).toBe(2);
  });
});
