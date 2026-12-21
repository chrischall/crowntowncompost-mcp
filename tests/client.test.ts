import { describe, it, expect, vi } from 'vitest';
import { RateLimitError } from '@chrischall/mcp-utils';
import { CrownTownClient } from '../src/client.js';
import * as clientModule from '../src/client.js';
import { AuthManager } from '../src/auth.js';
import type { PortalRequest, PortalResponse, PortalTransport } from '../src/transport.js';
import { LOGIN_PAGE_HTML } from './fixtures/pages.js';

function res(partial: Partial<PortalResponse> = {}): PortalResponse {
  return { status: 200, body: '', url: 'https://portal.crowntowncompost.com/accounts/', setCookie: [], contentType: 'text/html', ...partial };
}
const json = (obj: unknown, partial: Partial<PortalResponse> = {}): PortalResponse =>
  res({ body: JSON.stringify(obj), contentType: 'application/json', ...partial });

class MockTransport implements PortalTransport {
  requests: PortalRequest[] = [];
  constructor(private readonly handler: (req: PortalRequest, n: number) => PortalResponse) {}
  async request(req: PortalRequest): Promise<PortalResponse> {
    this.requests.push(req);
    return this.handler(req, this.requests.length);
  }
  /** Non-login requests only — the ones a tool actually made. */
  get appRequests(): PortalRequest[] {
    return this.requests.filter((r) => !r.path.includes('/accounts/login/'));
  }
}

/** Wire a client whose login handshake always succeeds, delegating app requests to `handler`. */
function clientWith(handler: (req: PortalRequest, n: number) => PortalResponse): { client: CrownTownClient; transport: MockTransport } {
  let appCalls = 0;
  const transport = new MockTransport((req) => {
    if (req.path.includes('/accounts/login/')) {
      return req.method === 'GET'
        ? res({ body: LOGIN_PAGE_HTML, setCookie: ['csrftoken=CSRFCOOKIE; Path=/'] })
        : res({ status: 302, location: '/accounts/', setCookie: ['sessionid=SESSION; Path=/; HttpOnly'] });
    }
    return handler(req, ++appCalls);
  });
  const auth = new AuthManager(transport, { username: 'u', password: 'p' });
  return { client: new CrownTownClient({ transport, auth }), transport };
}

const DATATABLE_BODY = {
  meta: { page: 1, pages: 3, perpage: 20, total: 61, sort: 'desc', field: 'date' },
  qs: 'x',
  data: [{ RecordID: 1, status: 'Success', date: 'Friday, Jul 31, 2026' }],
};

describe('CrownTownClient.datatable', () => {
  it('sends the Metronic KTDatatable pagination/sort grammar', async () => {
    const { client, transport } = clientWith(() => json(DATATABLE_BODY));
    await client.datatable('/accounts/stops/api/', { page: 2, perpage: 50, sortField: 'date', sortDir: 'desc' });
    const body = new URLSearchParams(transport.appRequests[0].body!);
    expect(body.get('pagination[page]')).toBe('2');
    expect(body.get('pagination[perpage]')).toBe('50');
    expect(body.get('sort[field]')).toBe('date');
    expect(body.get('sort[sort]')).toBe('desc');
  });

  it('passes per-column filters as query[<field>]', async () => {
    const { client, transport } = clientWith(() => json(DATATABLE_BODY));
    await client.datatable('/accounts/stops/api/', { query: { status: 'missing' } });
    expect(new URLSearchParams(transport.appRequests[0].body!).get('query[status]')).toBe('missing');
  });

  it('omits empty filter values rather than sending query[x]=', async () => {
    const { client, transport } = clientWith(() => json(DATATABLE_BODY));
    await client.datatable('/accounts/stops/api/', { query: { status: '' } });
    expect(new URLSearchParams(transport.appRequests[0].body!).has('query[status]')).toBe(false);
  });

  it('attaches the Django CSRF token, Origin and Referer to the POST', async () => {
    const { client, transport } = clientWith(() => json(DATATABLE_BODY));
    await client.datatable('/accounts/stops/api/');
    const h = transport.appRequests[0].headers!;
    expect(h['X-CSRFToken']).toBe('CSRFCOOKIE');
    expect(h['X-Requested-With']).toBe('XMLHttpRequest');
    expect(h.Origin).toBe('https://portal.crowntowncompost.com');
    expect(h.Referer).toBe('https://portal.crowntowncompost.com/accounts/stops/api/');
    expect(h.Cookie).toContain('sessionid=SESSION');
  });

  it('returns the parsed {meta,qs,data} envelope', async () => {
    const { client } = clientWith(() => json(DATATABLE_BODY));
    const out = await client.datatable('/accounts/stops/api/');
    expect(out.meta.total).toBe(61);
    expect(out.data).toHaveLength(1);
  });

  // A non-JSON 2xx from these endpoints is a login/error interstitial — never
  // JSON.parse it blind.
  it('throws an actionable error when the endpoint answers non-JSON', async () => {
    const { client } = clientWith(() => res({ body: '<html>oops</html>', contentType: 'text/html' }));
    await expect(client.datatable('/accounts/stops/api/')).rejects.toThrow(/non-JSON/i);
  });

  it('throws a parse error on malformed JSON', async () => {
    const { client } = clientWith(() => res({ body: '{not json', contentType: 'application/json' }));
    await expect(client.datatable('/accounts/stops/api/')).rejects.toThrow(/could not parse/i);
  });
});

describe('CrownTownClient session handling', () => {
  it('logs in before the first request and reuses the session afterwards', async () => {
    const { client, transport } = clientWith(() => res({ body: '<h1>ok</h1>' }));
    await client.fetchHtml('/accounts/');
    await client.fetchHtml('/accounts/update/');
    expect(transport.requests.filter((r) => r.method === 'POST' && r.path.includes('/accounts/login/'))).toHaveLength(1);
  });

  // The portal signals expiry by serving the login page; the manager must
  // re-login and replay the request EXACTLY once.
  it('re-logs-in and replays the request once when the session has expired', async () => {
    let served = 0;
    const { client, transport } = clientWith(() => {
      served += 1;
      return served === 1 ? res({ body: LOGIN_PAGE_HTML }) : res({ body: '<h1>dashboard</h1>' });
    });
    const html = await client.fetchHtml('/accounts/');
    expect(html).toContain('dashboard');
    expect(transport.appRequests).toHaveLength(2);
    expect(transport.requests.filter((r) => r.method === 'POST' && r.path.includes('/accounts/login/'))).toHaveLength(2);
  });

  it('surfaces a sign-in error when the session still looks expired after the replay', async () => {
    const { client } = clientWith(() => res({ body: LOGIN_PAGE_HTML }));
    await expect(client.fetchHtml('/accounts/')).rejects.toThrow(/could not be \(re\)established/i);
  });

  it('surfaces upstream HTTP errors with the method and path', async () => {
    const { client } = clientWith(() => res({ status: 500, body: 'boom' }));
    await expect(client.fetchHtml('/accounts/')).rejects.toThrow(/HTTP 500/);
  });

  it('does not attach CSRF/POST headers to reads', async () => {
    const { client, transport } = clientWith(() => res({ body: 'ok' }));
    await client.fetchHtml('/accounts/');
    const h = transport.appRequests[0].headers!;
    expect(h['X-CSRFToken']).toBeUndefined();
    expect(h['Content-Type']).toBeUndefined();
    expect(h.Cookie).toContain('sessionid=SESSION');
  });
});

describe('CrownTownClient.submitForm', () => {
  // A Django form POST answers 302 on success and 200 (re-render) on a
  // validation error, so the redirect must be read, not followed.
  it('POSTs with CSRF headers and redirect:manual, returning the raw 302', async () => {
    const { client, transport } = clientWith(() => res({ status: 302, location: '/accounts/', url: 'https://portal.crowntowncompost.com/accounts/support/' }));
    const out = await client.submitForm('/accounts/support/', 'message=hi');
    expect(out.status).toBe(302);
    const req = transport.appRequests[0];
    expect(req.method).toBe('POST');
    expect(req.redirect).toBe('manual');
    expect(req.headers!['X-CSRFToken']).toBe('CSRFCOOKIE');
    expect(req.body).toBe('message=hi');
  });

  it('treats a 302 to the login page as an expired session: re-login and replay once', async () => {
    let served = 0;
    const { client, transport } = clientWith(() => {
      served += 1;
      return served === 1
        ? res({ status: 302, location: '/accounts/login/?next=/accounts/support/', url: 'https://portal.crowntowncompost.com/accounts/support/' })
        : res({ status: 302, location: '/accounts/', url: 'https://portal.crowntowncompost.com/accounts/support/' });
    });
    const out = await client.submitForm('/accounts/support/', 'message=hi');
    expect(out.location).toBe('/accounts/');
    expect(transport.appRequests).toHaveLength(2);
  });
});

describe('supplied session cookie without a csrftoken', () => {
  // An operator who pastes only `sessionid=...` into CROWNTOWN_SESSION_COOKIE
  // left the jar with no csrftoken, so every POST went out with an empty
  // X-CSRFToken and Django 403'd it (chrischall/fleet-audit#396).
  function cookieClient(handler: (req: PortalRequest) => PortalResponse) {
    const transport = new MockTransport((req) => handler(req));
    const auth = new AuthManager(transport, { sessionCookie: 'sessionid=SESSION' });
    return { client: new CrownTownClient({ transport, auth }), transport };
  }

  it('mints a csrftoken with a GET before the first POST, and sends it', async () => {
    const { client, transport } = cookieClient((req) =>
      req.method === 'GET' ? res({ body: '<h1>dash</h1>', setCookie: ['csrftoken=MINTED; Path=/'] }) : json(DATATABLE_BODY),
    );
    await client.datatable('/accounts/stops/api/');
    expect(transport.requests.map((r) => r.method)).toEqual(['GET', 'POST']);
    expect(transport.requests[1].headers!['X-CSRFToken']).toBe('MINTED');
    // Minted once: the next POST reuses it.
    await client.datatable('/accounts/stops/api/');
    expect(transport.requests.map((r) => r.method)).toEqual(['GET', 'POST', 'POST']);
  });

  it('refuses to POST, naming the missing csrftoken, when no page sets one', async () => {
    const { client, transport } = cookieClient(() => res({ body: '<h1>dash</h1>' }));
    await expect(client.submitForm('/accounts/support/', 'message=hi')).rejects.toThrow(/csrftoken/);
    expect(transport.requests.filter((r) => r.method === 'POST')).toHaveLength(0);
  });

  it('does not mint when the supplied cookie already carries a csrftoken', async () => {
    const transport = new MockTransport(() => json(DATATABLE_BODY));
    const auth = new AuthManager(transport, { sessionCookie: 'sessionid=SESSION; csrftoken=GIVEN' });
    await new CrownTownClient({ transport, auth }).datatable('/accounts/stops/api/');
    expect(transport.requests.map((r) => r.method)).toEqual(['POST']);
    expect(transport.requests[0].headers!['X-CSRFToken']).toBe('GIVEN');
  });
});

describe('per-user client seam', () => {
  // createDirectClient forwarded only username/password, so AuthManager filled
  // the rest from process env: an operator CROWNTOWN_SESSION_COOKIE in the host
  // would have signed every "per-user" client into the operator's account.
  // Nothing called it, so it was removed rather than fixed
  // (chrischall/fleet-audit#398). A per-user seam must not come back without
  // an explicit no-env-fallback mode.
  it('is not exported', () => {
    expect('createDirectClient' in clientModule).toBe(false);
  });
});

describe('CrownTownClient — rate-limit back-off', () => {
  const tooMany = (retryAfter?: string): PortalResponse =>
    res({ status: 429, body: 'slow down', ...(retryAfter === undefined ? {} : { retryAfter }) });

  function backoffClient(handler: (req: PortalRequest, n: number) => PortalResponse) {
    const { transport } = clientWith(handler);
    const sleeps: number[] = [];
    const auth = new AuthManager(transport, { username: 'u', password: 'p' });
    const client = new CrownTownClient({ transport, auth, sleep: async (ms) => void sleeps.push(ms) });
    return { client, transport, sleeps };
  }

  it('waits out Retry-After on a 429 and then succeeds', async () => {
    const { client, transport, sleeps } = backoffClient((_req, n) => (n === 1 ? tooMany('3') : res({ body: '<p>ok</p>' })));
    await expect(client.fetchHtml('/accounts/')).resolves.toBe('<p>ok</p>');
    expect(transport.appRequests).toHaveLength(2);
    expect(sleeps).toEqual([3000]);
  });

  it('uses a short default wait when the 429 names none', async () => {
    const { client, sleeps } = backoffClient((_req, n) => (n === 1 ? tooMany() : res({ body: 'ok' })));
    await client.fetchHtml('/accounts/');
    expect(sleeps).toEqual([2000]);
  });

  it('gives up after two retries with a rate-limit error', async () => {
    const { client, transport, sleeps } = backoffClient(() => tooMany('1'));
    const err = await client.fetchHtml('/accounts/').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(RateLimitError);
    expect((err as RateLimitError).retryAfterSeconds).toBe(1);
    expect(transport.appRequests).toHaveLength(3);
    expect(sleeps).toEqual([1000, 1000]);
  });

  it('does not wait at all when Retry-After is longer than a call can afford', async () => {
    const { client, transport, sleeps } = backoffClient(() => tooMany('120'));
    const err = await client.fetchHtml('/accounts/').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(RateLimitError);
    expect((err as RateLimitError).retryAfterSeconds).toBe(120);
    expect(transport.appRequests).toHaveLength(1);
    expect(sleeps).toEqual([]);
  });

  it('never retries a 403', async () => {
    const { client, transport, sleeps } = backoffClient(() => res({ status: 403, body: 'forbidden' }));
    await expect(client.fetchHtml('/accounts/')).rejects.toThrow(/HTTP 403/);
    expect(transport.appRequests).toHaveLength(1);
    expect(sleeps).toEqual([]);
  });

  it.each([
    ['write', (c: CrownTownClient) => c.write('/accounts/update/', 'a=1')],
    ['submitForm', (c: CrownTownClient) => c.submitForm('/accounts/skip/', 'a=1')],
  ] as const)('never re-sends a %s refused with a 429', async (_name, run) => {
    const { client, transport, sleeps } = backoffClient(() => tooMany('1'));
    const err = await run(client).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(RateLimitError);
    expect(transport.appRequests.filter((r) => r.method === 'POST')).toHaveLength(1);
    expect(sleeps).toEqual([]);
  });

  it('retries the datatable query, which is a read', async () => {
    const { client, transport, sleeps } = backoffClient((_req, n) => (n === 1 ? tooMany('2') : json(DATATABLE_BODY)));
    await expect(client.datatable('/accounts/stops/api/')).resolves.toEqual(DATATABLE_BODY);
    expect(transport.appRequests).toHaveLength(2);
    expect(sleeps).toEqual([2000]);
  });

  it('never re-sends the password when the login is rate limited', async () => {
    const transport = new MockTransport((req) => {
      if (req.path.includes('/accounts/login/')) {
        return req.method === 'GET'
          ? res({ body: LOGIN_PAGE_HTML, setCookie: ['csrftoken=CSRFCOOKIE; Path=/'] })
          : tooMany('1');
      }
      return res({ body: 'ok' });
    });
    const sleeps: number[] = [];
    const auth = new AuthManager(transport, { username: 'u', password: 'p' });
    const client = new CrownTownClient({ transport, auth, sleep: async (ms) => void sleeps.push(ms) });
    await expect(client.fetchHtml('/accounts/')).rejects.toThrow();
    expect(transport.requests.filter((r) => r.method === 'POST' && r.path.includes('/accounts/login/'))).toHaveLength(1);
    expect(sleeps).toEqual([]);
  });

  it('really waits between a 429 and its retry when no sleep is injected', async () => {
    vi.useFakeTimers();
    try {
      const { client, transport } = clientWith((_req, n) => (n === 1 ? tooMany('2') : res({ body: 'ok' })));
      const run = client.fetchHtml('/accounts/');
      await vi.advanceTimersByTimeAsync(1999);
      expect(transport.appRequests).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(1);
      await expect(run).resolves.toBe('ok');
      expect(transport.appRequests).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });
});
