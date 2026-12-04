import { readdirSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  EARLY_ACCESS_EMAIL_MAX_LENGTH as SHARED_EMAIL_MAX_LENGTH,
  MAX_REFERRAL_BONUS_DAYS as SHARED_MAX_BONUS_DAYS,
  REFERRAL_CREDIT_ENABLED as SHARED_REFERRAL_CREDIT_ENABLED,
  REFERRAL_CODE_ALPHABET,
  REFERRAL_CODE_LENGTH,
  REFERRAL_CODE_PATTERN as SHARED_CODE_PATTERN,
  earlyAccessStandingSchema as sharedStandingSchema,
  type EarlyAccessStanding,
} from '@atlas/types';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../src/lib/api';
import {
  EARLY_ACCESS_EMAIL_MAX_LENGTH,
  MAX_REFERRAL_BONUS_DAYS,
  REFERRAL_CODE_PATTERN,
  REFERRAL_CREDIT_ENABLED,
  earlyAccessStandingSchema,
} from '../src/lib/early-access-contract';
import {
  EARLY_ACCESS_COPY,
  EARLY_ACCESS_STORAGE_KEY,
  INTEREST_OPTIONS,
  clearStoredCode,
  describeStanding,
  earlyAccessErrorMessage,
  emailLooksValid,
  parseReferralParam,
  readStoredCode,
  referralLink,
  storeCode,
} from '../src/lib/early-access';
import { landingCtas, resolveEarlyAccessMode } from '../src/lib/early-access-mode';
import { LLMS_TXT, PUBLIC_PATHS } from '../src/lib/seo';
import { fetchEarlyAccessStanding, requestEarlyAccess } from '../src/lib/services/early-access';

const CODE = 'K7M2QX9A';

function standing(overrides: Partial<EarlyAccessStanding> = {}): EarlyAccessStanding {
  return {
    code: CODE,
    status: 'waiting',
    position: 12,
    total_waiting: 340,
    referral_count: 0,
    referral_bonus_days: 0,
    ...overrides,
  };
}

/** Every string a visitor can read on the early-access page or on the flagged landing buttons. */
function everyVisitorString(): string[] {
  const strings: string[] = [];
  for (const value of Object.values(EARLY_ACCESS_COPY)) {
    if (Array.isArray(value)) strings.push(...value);
    else strings.push(String(value));
  }
  strings.push(...INTEREST_OPTIONS.map((option) => option.label));
  const waitlist = landingCtas('waitlist');
  strings.push(waitlist.hero, waitlist.heroNote, waitlist.nav, waitlist.section);
  for (const status of ['waiting', 'invited', 'joined'] as const) {
    const view = describeStanding(standing({ status }));
    strings.push(view.title, view.note);
    if (view.place !== null) strings.push(view.place);
  }
  return strings;
}

describe('parseReferralParam', () => {
  it.each([
    [CODE, CODE],
    ['k7m2qx9a', CODE],
    ['  K7M2QX9A  ', CODE],
    [[CODE, 'ZZZZZZZZ'], CODE],
  ])('accepts %j as %s', (input, expected) => {
    expect(parseReferralParam(input)).toBe(expected);
  });

  it.each([
    [null],
    [undefined],
    [''],
    ['   '],
    [[]],
    ['K7M2QX9'], // one short
    ['K7M2QX9AB'], // one long
    ['K7M2QX90'], // 0 is not in the alphabet
    ['K7M2QX9O'], // neither is O, I, L or U
    ['K7M2QX9I'],
    ['K7M2QX9L'],
    ['K7M2QX9U'],
    ['K7M2-X9A'],
    ['K7M2QX9A\nINJECT'],
    ['<script>alert(1)</script>'],
    ['../../etc/passwd'],
    ["K7M2QX9A'; drop table early_access_signups;--"],
    ['%4B7M2QX9A'], // an encoded character is not decoded into a valid code
    ['Ｋ７Ｍ２ＱＸ９Ａ'], // full-width lookalikes
    ['A'.repeat(10_000)],
  ])('rejects %j', (input) => {
    expect(parseReferralParam(input)).toBeNull();
  });
});

describe('referralLink', () => {
  it('builds the share link on the visitor’s own origin', () => {
    expect(referralLink('https://atlas.example', CODE)).toBe(`https://atlas.example/early-access?ref=${CODE}`);
  });

  it('canonicalises the code and drops any path or query on the origin', () => {
    expect(referralLink('https://atlas.example/dashboard?x=1#y', 'k7m2qx9a')).toBe(
      `https://atlas.example/early-access?ref=${CODE}`,
    );
    expect(referralLink('http://localhost:3000', CODE)).toBe(`http://localhost:3000/early-access?ref=${CODE}`);
  });

  it.each([['javascript:alert(1)'], ['data:text/html,x'], ['ftp://atlas.example'], ['file:///etc/passwd'], ['not a url'], ['']])(
    'returns nothing for the origin %j',
    (origin) => {
      expect(referralLink(origin, CODE)).toBe('');
    },
  );

  it.each([[''], ['short'], ['K7M2QX9A&evil=1'], ['<b>'], ['K7M2QX90']])('returns nothing for the code %j', (code) => {
    expect(referralLink('https://atlas.example', code)).toBe('');
  });
});

describe('emailLooksValid', () => {
  it.each([['a@b.co'], ['first.last+tag@sub.example.com'], ['  padded@example.com  '], ["o'brien@example.ie"]])(
    'accepts %j',
    (email) => {
      expect(emailLooksValid(email)).toBe(true);
    },
  );

  it.each([
    [''],
    ['a@'],
    ['@b.co'],
    ['a@b'],
    ['a@@b.co'],
    ['a@b@c.co'],
    ['a b@c.co'],
    ['a@b .co'],
    ['a@.co'],
    ['a@b.'],
    ['a@b..co'],
    ['a\u0000@b.co'],
    ['a@exa\nmple.com'],
    [`${'a'.repeat(250)}@b.co`], // over the 254-character limit
  ])('rejects %j', (email) => {
    expect(emailLooksValid(email)).toBe(false);
  });
});

describe('early-access mode flag', () => {
  it.each([['waitlist'], ['WAITLIST'], ['  Waitlist  ']])('treats %j as waitlist mode', (value) => {
    expect(resolveEarlyAccessMode(value)).toBe('waitlist');
  });

  it.each([[undefined], [''], ['   '], ['open'], ['true'], ['1'], ['invite-only'], ['waitlist-please'], ['wait list']])(
    'treats %j as open, so a typo can never hide sign-up',
    (value) => {
      expect(resolveEarlyAccessMode(value)).toBe('open');
    },
  );

  it('leaves the landing page exactly as it was in open mode', () => {
    expect(landingCtas('open')).toEqual({
      href: '/register',
      hero: 'Start your search',
      heroNote: 'No credit card required',
      nav: 'Get started',
      section: 'Create your free account',
    });
  });

  it('points every landing button at the early-access page in waitlist mode', () => {
    const cta = landingCtas('waitlist');
    expect(cta.href).toBe('/early-access');
    for (const label of [cta.hero, cta.nav, cta.section]) {
      expect(label).toMatch(/early access/i);
    }
  });

  it('is open when the variable is not set', () => {
    // The default is evaluated at import time from the test environment, where it is not set.
    expect(landingCtas().href).toBe(process.env.NEXT_PUBLIC_EARLY_ACCESS_MODE === 'waitlist' ? '/early-access' : '/register');
  });
});

describe('early-access copy stays honest', () => {
  const BANNED: ReadonlyArray<[RegExp, string]> = [
    [/invite[- ]?only/i, 'sign-up is not gated, so the product is not invite-only'],
    [/\bwe(?:'ve| have)? sent\b/i, 'Atlas has no email provider and sends nothing'],
    // "Check your email address" (the validation message) is fine; sending the person to a mailbox is not.
    [/check your (?:inbox|mailbox|spam|junk|email for)/i, 'no email goes out, so there is nothing to check'],
    [/confirmation (?:email|link)/i, 'there is no confirmation email'],
    [/\bAI[- ]?(?:powered|written|generated|driven)\b/i, 'matching is rule-based and drafts are templates'],
    [/auto[- ]?(?:apply|applies|applying|submit)/i, 'applying is assisted: the person submits on the employer’s site'],
    [/one[- ]click apply/i, 'applying is assisted'],
    [/guarantee/i, 'no outcome is guaranteed'],
    [/\b(?:spots?|places?|seats?) (?:left|remaining)\b/i, 'no invented scarcity'],
    [/\b(?:hurry|last chance|act now|selling fast)\b/i, 'no pressure copy'],
    [/\b\d[\d,]*\+? (?:people|users|job ?seekers|students|members)\b/i, 'no invented numbers'],
    [/\b(?:thousands|millions|hundreds) of\b/i, 'no invented numbers'],
  ];

  it.each(BANNED)('has no text matching %s (%s)', (pattern) => {
    for (const text of everyVisitorString()) {
      expect(text, `"${text}"`).not.toMatch(pattern);
    }
  });

  it('says plainly that no email has been sent', () => {
    expect(EARLY_ACCESS_COPY.joinedNote).toMatch(/haven't sent you an email/i);
    expect(describeStanding(standing()).note).toBe(EARLY_ACCESS_COPY.joinedNote);
  });

  it('only promises the referral credit the server actually grants', () => {
    expect(EARLY_ACCESS_COPY.shareNote).toContain('one day');
    expect(EARLY_ACCESS_COPY.shareNote).toContain('up to 10 days');
  });

  it('ends the consent text on the Privacy Policy so the form can link it', () => {
    expect(EARLY_ACCESS_COPY.consent.endsWith(' the Privacy Policy.')).toBe(true);
  });
});

describe('describeStanding', () => {
  it('shows a waiting person their place, with thousands separators', () => {
    expect(describeStanding(standing({ position: 1234, total_waiting: 56789 }))).toEqual({
      title: EARLY_ACCESS_COPY.joinedTitle,
      note: EARLY_ACCESS_COPY.joinedNote,
      place: 'You are #1,234 of 56,789',
    });
  });

  it('shows no place when the server could not rank the person', () => {
    expect(describeStanding(standing({ position: null })).place).toBeNull();
  });

  it('tells an invited person to watch their inbox, without a place', () => {
    const view = describeStanding(standing({ status: 'invited', position: null }));
    expect(view.title).toBe(EARLY_ACCESS_COPY.invitedTitle);
    expect(view.place).toBeNull();
  });

  it('tells a person whose account exists to sign in', () => {
    const view = describeStanding(standing({ status: 'joined', position: null }));
    expect(view.title).toBe(EARLY_ACCESS_COPY.joinedAccountTitle);
    expect(view.note).toBe(EARLY_ACCESS_COPY.joinedAccountNote);
    expect(view.place).toBeNull();
  });
});

describe('earlyAccessErrorMessage', () => {
  it('maps a throttled request to the rate-limit message', () => {
    expect(earlyAccessErrorMessage(new ApiError(429, 'RATE_LIMITED', 'slow down'))).toBe(EARLY_ACCESS_COPY.rateLimited);
  });

  it('maps a rejected request to the invalid-input message', () => {
    expect(earlyAccessErrorMessage(new ApiError(400, 'VALIDATION_ERROR', 'bad'))).toBe(EARLY_ACCESS_COPY.invalidInput);
  });

  it.each([[new ApiError(500, 'INTERNAL_ERROR', 'boom')], [new ApiError(404, 'NOT_FOUND', 'Not found')], [new TypeError('Failed to fetch')], ['x'], [null], [undefined]])(
    'uses the generic message for %j',
    (error) => {
      expect(earlyAccessErrorMessage(error)).toBe(EARLY_ACCESS_COPY.generic);
    },
  );

  it('never repeats text the server sent', () => {
    const hostile = new ApiError(400, 'VALIDATION_ERROR', '<img src=x onerror=alert(1)> email already registered');
    const message = earlyAccessErrorMessage(hostile);
    expect(message).not.toContain('<img');
    expect(message).not.toMatch(/already registered/i);
  });
});

describe('stored code', () => {
  function fakeStorage(initial: Record<string, string> = {}) {
    const data = new Map(Object.entries(initial));
    return {
      data,
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => void data.set(key, value),
      removeItem: (key: string) => void data.delete(key),
    };
  }

  it('remembers a code and reads it back', () => {
    const storage = fakeStorage();
    storeCode(storage, CODE);
    expect(storage.data.get(EARLY_ACCESS_STORAGE_KEY)).toBe(CODE);
    expect(readStoredCode(storage)).toBe(CODE);
  });

  it('forgets a code', () => {
    const storage = fakeStorage({ [EARLY_ACCESS_STORAGE_KEY]: CODE });
    clearStoredCode(storage);
    expect(readStoredCode(storage)).toBeNull();
  });

  it('does not store, and does not trust, anything that is not a code', () => {
    const storage = fakeStorage();
    storeCode(storage, '<script>');
    expect(storage.data.size).toBe(0);
    expect(readStoredCode(fakeStorage({ [EARLY_ACCESS_STORAGE_KEY]: '<script>alert(1)</script>' }))).toBeNull();
    expect(readStoredCode(fakeStorage({ [EARLY_ACCESS_STORAGE_KEY]: '../../x' }))).toBeNull();
  });

  it('carries on when storage is missing or throws', () => {
    const throwing = {
      getItem: () => {
        throw new Error('SecurityError');
      },
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
      removeItem: () => {
        throw new Error('SecurityError');
      },
    };
    expect(readStoredCode(undefined)).toBeNull();
    expect(readStoredCode(throwing)).toBeNull();
    expect(() => storeCode(undefined, CODE)).not.toThrow();
    expect(() => storeCode(throwing, CODE)).not.toThrow();
    expect(() => clearStoredCode(undefined)).not.toThrow();
    expect(() => clearStoredCode(throwing)).not.toThrow();
  });
});

describe('early-access requests', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function stubFetch(status: number, body: unknown) {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(body), { status }));
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  }

  it('posts exactly what the form collected, with no credentials, and parses the standing', async () => {
    const fetchMock = stubFetch(200, standing({ referral_count: 2, referral_bonus_days: 2 }));
    const result = await requestEarlyAccess({ email: 'a@b.co', interest: 'student', consent: true, ref: CODE });

    expect(result).toEqual(standing({ referral_count: 2, referral_bonus_days: 2 }));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toMatch(/\/v1\/auth\/early-access$/);
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual({ email: 'a@b.co', interest: 'student', consent: true, ref: CODE });
    expect(Object.keys(init.headers as Record<string, string>).map((h) => h.toLowerCase())).not.toContain('authorization');
  });

  it('rejects a response that is not a standing', async () => {
    stubFetch(200, { code: CODE, status: 'waiting', position: 'first' });
    await expect(requestEarlyAccess({ email: 'a@b.co', interest: 'student', consent: true })).rejects.toThrow();
  });

  it('surfaces a throttled request as an ApiError the page can map', async () => {
    stubFetch(429, { error: { code: 'RATE_LIMITED', message: 'Too many requests' } });
    await expect(requestEarlyAccess({ email: 'a@b.co', interest: 'student', consent: true })).rejects.toMatchObject({
      status: 429,
    });
  });

  it('looks a person up by code, encoding it into the path', async () => {
    const fetchMock = stubFetch(200, standing());
    await expect(fetchEarlyAccessStanding(CODE)).resolves.toEqual(standing());
    const [url] = fetchMock.mock.calls[0] as unknown as [string];
    expect(url).toMatch(new RegExp(`/v1/auth/early-access/${CODE}$`));

    const hostile = stubFetch(404, { error: { code: 'NOT_FOUND', message: 'Not found' } });
    await fetchEarlyAccessStanding('../../v1/auth/me?x=1#y');
    const [hostileUrl] = hostile.mock.calls[0] as unknown as [string];
    expect(hostileUrl).not.toContain('../');
    expect(hostileUrl).not.toContain('?x=1');
  });

  it('returns null for a code the server does not know, and throws for anything else', async () => {
    stubFetch(404, { error: { code: 'NOT_FOUND', message: 'Not found' } });
    await expect(fetchEarlyAccessStanding(CODE)).resolves.toBeNull();

    stubFetch(500, { error: { code: 'INTERNAL_ERROR', message: 'boom' } });
    await expect(fetchEarlyAccessStanding(CODE)).rejects.toMatchObject({ status: 500 });
  });
});

describe('public pages', () => {
  it('lists the early-access page for the sitemap and llms.txt', () => {
    expect(PUBLIC_PATHS).toContain('/early-access');
    expect(LLMS_TXT).toContain('/early-access');
  });
});

describe('the web copy of the shared contract', () => {
  it('has the same constants as packages/types', () => {
    expect(MAX_REFERRAL_BONUS_DAYS).toBe(SHARED_MAX_BONUS_DAYS);
    expect(REFERRAL_CREDIT_ENABLED).toBe(SHARED_REFERRAL_CREDIT_ENABLED);
    expect(EARLY_ACCESS_EMAIL_MAX_LENGTH).toBe(SHARED_EMAIL_MAX_LENGTH);
    expect(REFERRAL_CODE_PATTERN.source).toBe(SHARED_CODE_PATTERN.source);
    expect(REFERRAL_CODE_PATTERN.flags).toBe(SHARED_CODE_PATTERN.flags);
  });

  it('accepts exactly the codes the shared alphabet and length allow', () => {
    const goodCode = REFERRAL_CODE_ALPHABET.slice(0, REFERRAL_CODE_LENGTH);
    expect(REFERRAL_CODE_PATTERN.test(goodCode)).toBe(true);
    for (const char of REFERRAL_CODE_ALPHABET) {
      expect(REFERRAL_CODE_PATTERN.test(char.repeat(REFERRAL_CODE_LENGTH)), char).toBe(true);
    }
    for (const char of '01OILUabcdefghijklmnopqrstuvwxyz -_') {
      expect(REFERRAL_CODE_PATTERN.test(char.repeat(REFERRAL_CODE_LENGTH)), JSON.stringify(char)).toBe(false);
    }
    expect(REFERRAL_CODE_PATTERN.test(goodCode.slice(1))).toBe(false);
    expect(REFERRAL_CODE_PATTERN.test(`${goodCode}2`)).toBe(false);
  });

  it('accepts and refuses the same standings as the shared schema', () => {
    const cases: unknown[] = [
      standing(),
      standing({ status: 'invited', position: null }),
      standing({ status: 'joined', position: null }),
      standing({ position: null }),
      standing({ referral_count: 25, referral_bonus_days: 10 }),
      standing({ referral_bonus_days: 11 }),
      standing({ position: 0 }),
      standing({ position: 1.5 }),
      standing({ total_waiting: -1 }),
      standing({ referral_count: -1 }),
      standing({ code: 'short' }),
      standing({ code: 'K7M2QX90' }),
      standing({ status: 'banned' as never }),
      { ...standing(), position: undefined },
      { ...standing(), extra: 'kept or stripped, never an error' },
      { code: CODE },
      null,
      [],
      'x',
      42,
    ];
    for (const value of cases) {
      const web = earlyAccessStandingSchema.safeParse(value);
      const shared = sharedStandingSchema.safeParse(value);
      expect(web.success, JSON.stringify(value)).toBe(shared.success);
      if (web.success && shared.success) expect(web.data).toEqual(shared.data);
    }
  });
});

describe('web and admin import only types from @atlas/types', () => {
  // `next build` (Turbopack) cannot resolve the `./x.js` specifiers in packages/types/src/index.ts, so a
  // runtime import from that package type-checks and passes every test here and then fails the build.
  function sourceFiles(dir: string): string[] {
    const found: string[] = [];
    for (const name of readdirSync(dir)) {
      if (name === 'node_modules' || name === '.next') continue;
      const path = `${dir}/${name}`;
      if (statSync(path).isDirectory()) found.push(...sourceFiles(path));
      else if (/\.(ts|tsx)$/.test(name)) found.push(path);
    }
    return found;
  }

  /** Value imports from the package: anything that is not `import type` and has a specifier without `type`. */
  function runtimeImports(source: string): string[] {
    const offenders: string[] = [];
    for (const match of source.matchAll(/import\s+(type\s+)?([^;]*?)\s+from\s+['"]@atlas\/types['"]/g)) {
      if (match[1] !== undefined) continue; // import type { ... }
      const clause = match[2] ?? '';
      const named = /^\{([\s\S]*)\}$/.exec(clause.trim());
      const specifiers = named ? (named[1] ?? '').split(',').map((part) => part.trim()).filter(Boolean) : [clause];
      for (const specifier of specifiers) {
        if (!specifier.startsWith('type ')) offenders.push(specifier);
      }
    }
    return offenders;
  }

  it('recognises a runtime import and lets type imports through', () => {
    expect(runtimeImports("import { type A, B } from '@atlas/types';")).toEqual(['B']);
    expect(runtimeImports("import * as t from '@atlas/types';")).toEqual(['* as t']);
    expect(runtimeImports("import type { A, B } from '@atlas/types';")).toEqual([]);
    expect(runtimeImports("import { type A, type B } from '@atlas/types';")).toEqual([]);
    expect(runtimeImports("import type {\n  A,\n  B,\n} from '@atlas/types';\nimport { x } from './y';")).toEqual([]);
    expect(runtimeImports("import { type A,\n  B } from '@atlas/types';")).toEqual(['B']);
  });

  it.each([['../src'], ['../../admin/src']])('finds no runtime import in %s', (relative) => {
    const root = fileURLToPath(new URL(relative, import.meta.url));
    const offenders = sourceFiles(root).flatMap((file) =>
      runtimeImports(readFileSync(file, 'utf8')).map((specifier) => `${file.slice(root.length)}: ${specifier}`),
    );
    expect(offenders).toEqual([]);
  });
});
