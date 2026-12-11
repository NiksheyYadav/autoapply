import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  CONTACT_EMAIL_MAX_LENGTH as SHARED_EMAIL_MAX,
  CONTACT_MESSAGE_MAX_LENGTH as SHARED_MESSAGE_MAX,
  CONTACT_MESSAGE_MIN_LENGTH as SHARED_MESSAGE_MIN,
  CONTACT_NAME_MAX_LENGTH as SHARED_NAME_MAX,
  contactMessageRequestSchema,
  contactMessageResponseSchema as sharedResponseSchema,
} from '@atlas/types';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../src/lib/api';
import {
  CONTACT_COPY,
  checkContactDraft,
  contactEmailLooksValid,
  contactErrorMessage,
  type ContactDraft,
} from '../src/lib/contact';
import {
  CONTACT_EMAIL_MAX_LENGTH,
  CONTACT_MESSAGE_MAX_LENGTH,
  CONTACT_MESSAGE_MIN_LENGTH,
  CONTACT_NAME_MAX_LENGTH,
  contactMessageResponseSchema,
} from '../src/lib/contact-contract';
import { LLMS_TXT, PUBLIC_PATHS } from '../src/lib/seo';
import { sendContactMessage } from '../src/lib/services/contact';

const draft = (over: Partial<ContactDraft> = {}): ContactDraft => ({
  name: 'Asha Rao',
  email: 'asha@applicant.example',
  message: 'Hello, how do I delete my account?',
  ...over,
});

describe('checkContactDraft', () => {
  it('builds the request from what was typed, trimmed', () => {
    expect(checkContactDraft(draft({ name: '  Asha Rao ', email: ' asha@applicant.example ', message: '  Hello there, friend.  ' }))).toEqual({
      ok: true,
      payload: { name: 'Asha Rao', email: 'asha@applicant.example', message: 'Hello there, friend.' },
    });
  });

  it('leaves the name out when it is blank, and sends the hidden field only when something is in it', () => {
    const blank = checkContactDraft(draft({ name: '   ' }));
    expect(blank.ok && 'name' in blank.payload).toBe(false);
    expect(checkContactDraft(draft()).ok && 'website' in (checkContactDraft(draft()) as { payload: object }).payload).toBe(false);
    expect(checkContactDraft(draft(), 'https://spam.example')).toMatchObject({
      ok: true,
      payload: { website: 'https://spam.example' },
    });
  });

  it('keeps line breaks and tabs inside the message', () => {
    const message = 'First line\r\nSecond line\n\tThird, indented.';
    expect(checkContactDraft(draft({ message }))).toMatchObject({ ok: true, payload: { message } });
  });

  it('accepts the shortest and the longest message', () => {
    expect(checkContactDraft(draft({ message: 'x'.repeat(CONTACT_MESSAGE_MIN_LENGTH) })).ok).toBe(true);
    expect(checkContactDraft(draft({ message: 'x'.repeat(CONTACT_MESSAGE_MAX_LENGTH) })).ok).toBe(true);
  });

  it.each([
    ['name', draft({ name: 'n'.repeat(CONTACT_NAME_MAX_LENGTH + 1) }), CONTACT_COPY.nameTooLong],
    ['name', draft({ name: 'Asha\nRao' }), CONTACT_COPY.nameTooLong],
    ['name', draft({ name: 'Asha\u0000Rao' }), CONTACT_COPY.nameTooLong],
    ['email', draft({ email: '' }), CONTACT_COPY.emailInvalid],
    ['email', draft({ email: 'not-an-email' }), CONTACT_COPY.emailInvalid],
    ['email', draft({ email: 'a@b@example.com' }), CONTACT_COPY.emailInvalid],
    ['email', draft({ email: 'a@example.com\r\nBcc: x@y.example' }), CONTACT_COPY.emailInvalid],
    ['email', draft({ email: `${'a'.repeat(250)}@example.com` }), CONTACT_COPY.emailInvalid],
    ['message', draft({ message: '' }), CONTACT_COPY.messageTooShort],
    ['message', draft({ message: '   123456789   ' }), CONTACT_COPY.messageTooShort],
    ['message', draft({ message: 'z'.repeat(CONTACT_MESSAGE_MAX_LENGTH + 1) }), CONTACT_COPY.messageTooLong],
    ['message', draft({ message: 'Hello there, friend.\u0000' }), CONTACT_COPY.messageHasControl],
    ['message', draft({ message: 'Hello there, friend.\u0007' }), CONTACT_COPY.messageHasControl],
  ] as const)('names the %s field when it is wrong (%#)', (field, input, error) => {
    expect(checkContactDraft(input)).toEqual({ ok: false, field, error });
  });

  it('checks the fields in the order they appear, so the first thing to fix is the first one shown', () => {
    const all = checkContactDraft({ name: 'n'.repeat(500), email: '', message: '' });
    expect(all).toMatchObject({ ok: false, field: 'name' });
    expect(checkContactDraft({ name: '', email: '', message: '' })).toMatchObject({ ok: false, field: 'email' });
  });

  describe('against the shared request schema the API uses', () => {
    const apiAccepts = (input: ContactDraft, website?: string) =>
      contactMessageRequestSchema.safeParse({
        ...(input.name.trim() === '' ? {} : { name: input.name }),
        email: input.email,
        message: input.message,
        ...(website === undefined ? {} : { website }),
      }).success;

    const people: ContactDraft[] = [
      draft(),
      draft({ name: '' }),
      draft({ name: '  ' }),
      draft({ email: 'UPPER@Example.COM' }),
      draft({ email: 'first.last+tag@sub.example.co.uk' }),
      draft({ message: 'x'.repeat(10) }),
      draft({ message: 'y'.repeat(2000) }),
      draft({ message: 'one\ntwo\r\nthree\tfour, and five more words' }),
      draft({ message: 'Ünïcödé — 你好, how do I delete my account? 🙂' }),
    ];

    it.each(people.map((person, index) => [index, person] as const))(
      'never turns away a draft the API would accept (person %i)',
      (_index, person) => {
        expect(apiAccepts(person)).toBe(true);
        expect(checkContactDraft(person).ok).toBe(true);
      },
    );

    const hostile: ContactDraft[] = [
      draft({ email: '' }),
      draft({ email: 'not-an-email' }),
      draft({ email: 'a b@example.com' }),
      draft({ email: 'a@example.com\r\nBcc: victim@example.com' }),
      draft({ email: 'a\u0000@example.com' }),
      draft({ message: 'short' }),
      draft({ message: 'z'.repeat(2001) }),
      draft({ message: 'Hello there, friend.\u0000' }),
      draft({ message: 'Hello there, friend.\u001b[31m' }),
      draft({ name: 'Asha\r\nBcc: victim@example.com' }),
      draft({ name: 'n'.repeat(101) }),
    ];

    it.each(hostile.map((person, index) => [index, person] as const))(
      'turns away what the API turns away, so it never reaches the network (hostile %i)',
      (_index, person) => {
        expect(apiAccepts(person)).toBe(false);
        expect(checkContactDraft(person).ok).toBe(false);
      },
    );

    it('sends a payload the API accepts, honeypot included', () => {
      const checked = checkContactDraft(draft({ name: '  Asha ' }), '');
      expect(checked.ok && contactMessageRequestSchema.safeParse(checked.payload).success).toBe(true);
    });
  });
});

describe('contactEmailLooksValid', () => {
  it.each(['a@b.co', 'first.last+tag@sub.example.co.uk', ' padded@example.com ', 'trailing@example.com\n'])(
    'accepts %j (surrounding whitespace is trimmed, as the API does)',
    (email) => {
    expect(contactEmailLooksValid(email)).toBe(true);
    },
  );

  it.each(['', 'a', 'a@', '@b.co', 'a@b', 'a@.co', 'a@b.', 'a b@c.co', 'a@b@c.co', 'a@b.co\r\nBcc: x@y.co', 'a\u0000@b.co', `${'a'.repeat(250)}@b.co`])(
    'rejects %j',
    (email) => {
      expect(contactEmailLooksValid(email)).toBe(false);
    },
  );
});

describe('contactErrorMessage', () => {
  const api = (status: number) => new ApiError(status, 'X', 'text from the server that must never be shown');

  it.each([
    [429, CONTACT_COPY.rateLimited],
    [400, CONTACT_COPY.invalidInput],
    [503, CONTACT_COPY.unavailable],
    [500, CONTACT_COPY.generic],
    [502, CONTACT_COPY.generic],
  ])('maps a %i answer to its own sentence', (status, expected) => {
    expect(contactErrorMessage(api(status))).toBe(expected);
  });

  it('says it could not confirm the send for a network failure or an answer it cannot read', () => {
    expect(contactErrorMessage(new TypeError('Failed to fetch'))).toBe(CONTACT_COPY.generic);
    expect(contactErrorMessage(new Error('anything'))).toBe(CONTACT_COPY.generic);
    expect(contactErrorMessage(undefined)).toBe(CONTACT_COPY.generic);
  });

  it('never repeats what the server said', () => {
    for (const status of [400, 429, 500, 503]) {
      expect(contactErrorMessage(api(status))).not.toContain('server');
    }
  });
});

/** Every string a visitor can read on the contact page. */
function everyVisitorString(): string[] {
  return Object.values(CONTACT_COPY).map(String);
}

describe('contact copy stays honest', () => {
  const BANNED: ReadonlyArray<[RegExp, string]> = [
    [/\bwe(?:'ve| have)? sent\b/i, 'nothing is emailed to the visitor'],
    [/check your (?:inbox|mailbox|spam|junk|email for)/i, 'no email goes out to the visitor, so there is nothing to check'],
    [/confirmation (?:email|link)/i, 'there is no confirmation email'],
    [/auto[- ]?repl/i, 'replies are written by a person'],
    [/\bwithin \d+|\bin \d+ (?:hours?|days?|minutes?)\b|\b24\s*\/\s*7\b|\binstant(?:ly)?\b|\bright away\b/i, 'no promised reply time'],
    [/\b(?:thousands|millions|hundreds) of\b/i, 'no invented numbers'],
    [/guarantee/i, 'no outcome is guaranteed'],
    [/\b(?:we do not|we don't|never) (?:store|save|keep)\b|\bdeleted? (?:immediately|automatically)\b/i, 'the provider keeps sending records, so no "not stored" claim'],
    [/\bsecure(?:ly)?\b|\bencrypted\b|\bconfidential\b/i, 'no security claims the page cannot back'],
  ];

  it.each(BANNED)('has no text matching %s (%s)', (pattern) => {
    for (const text of everyVisitorString()) {
      expect(text, `"${text}"`).not.toMatch(pattern);
    }
  });

  it('says plainly that no copy is emailed back', () => {
    expect(CONTACT_COPY.successNote).toMatch(/haven't emailed you a copy/i);
  });

  it('tells the visitor, before they send, where the message goes and what it is used for', () => {
    expect(CONTACT_COPY.notice).toMatch(/our inbox/i);
    expect(CONTACT_COPY.notice).toMatch(/email provider/i);
    expect(CONTACT_COPY.notice).toMatch(/only to reply/i);
  });

  it('ends the notice on "See the Privacy Policy." so the form can turn that into a link', () => {
    expect(CONTACT_COPY.notice.endsWith(' See the Privacy Policy.')).toBe(true);
  });

  it('every failure sentence says the message was not sent (or could not be confirmed) and points to the fallback', () => {
    for (const text of [CONTACT_COPY.unavailable, CONTACT_COPY.generic]) {
      expect(text).toMatch(/couldn't (?:send|confirm)/i);
      expect(text).toMatch(/still here/i);
      expect(text).toMatch(/Privacy Policy page/);
    }
  });
});

describe('sending a message', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function stubFetch(status: number, body: unknown) {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(body), { status }));
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  }

  it('posts exactly what the form collected, with no credentials, and resolves on { ok: true }', async () => {
    const fetchMock = stubFetch(200, { ok: true });
    await expect(
      sendContactMessage({ name: 'Asha', email: 'asha@applicant.example', message: 'Hello there, friend.' }),
    ).resolves.toBeUndefined();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toMatch(/\/v1\/auth\/contact$/);
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual({
      name: 'Asha',
      email: 'asha@applicant.example',
      message: 'Hello there, friend.',
    });
    expect(Object.keys(init.headers as Record<string, string>).map((h) => h.toLowerCase())).not.toContain('authorization');
    expect(init.credentials).toBeUndefined();
  });

  it.each([
    ['an answer that is not { ok: true }', { ok: false }],
    ['an empty object', {}],
    ['a string', 'sent'],
  ])('rejects %s instead of showing a success', async (_label, body) => {
    stubFetch(200, body);
    await expect(sendContactMessage({ email: 'a@b.co', message: 'Hello there, friend.' })).rejects.toThrow();
  });

  it.each([400, 429, 500, 503])('rejects a %i with an ApiError the page can map', async (status) => {
    stubFetch(status, { error: { code: 'X', message: 'no' } });
    await expect(sendContactMessage({ email: 'a@b.co', message: 'Hello there, friend.' })).rejects.toMatchObject({ status });
  });

  it('rejects when the network is down, so the page keeps the text and says it was not sent', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    await expect(sendContactMessage({ email: 'a@b.co', message: 'Hello there, friend.' })).rejects.toThrow('Failed to fetch');
  });
});

describe('public pages', () => {
  it('lists the contact page for the sitemap and llms.txt', () => {
    expect(PUBLIC_PATHS).toContain('/contact');
    expect(LLMS_TXT).toContain('/contact');
  });

  it('links the contact page from the footer', () => {
    const footer = readFileSync(fileURLToPath(new URL('../src/components/marketing/Footer.tsx', import.meta.url)), 'utf8');
    expect(footer).toContain('href="/contact"');
  });
});

describe('the web copy of the shared contact contract', () => {
  it('has the same constants as packages/types', () => {
    expect(CONTACT_NAME_MAX_LENGTH).toBe(SHARED_NAME_MAX);
    expect(CONTACT_MESSAGE_MIN_LENGTH).toBe(SHARED_MESSAGE_MIN);
    expect(CONTACT_MESSAGE_MAX_LENGTH).toBe(SHARED_MESSAGE_MAX);
    expect(CONTACT_EMAIL_MAX_LENGTH).toBe(SHARED_EMAIL_MAX);
  });

  it('accepts and refuses the same answers as the shared response schema', () => {
    const cases: unknown[] = [
      { ok: true },
      { ok: true, extra: 'stripped, never an error' },
      { ok: false },
      { ok: 'true' },
      { ok: 1 },
      {},
      null,
      [],
      'ok',
      42,
    ];
    for (const value of cases) {
      const web = contactMessageResponseSchema.safeParse(value);
      const shared = sharedResponseSchema.safeParse(value);
      expect(web.success, JSON.stringify(value)).toBe(shared.success);
    }
  });
});
