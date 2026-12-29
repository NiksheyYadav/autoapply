import { describe, expect, it } from 'vitest';
import nextConfig from '../next.config';
import { buildCspReportOnly, originOf } from '../src/lib/csp';

type HeaderRule = { source: string; headers: Array<{ key: string; value: string }> };

const directive = (policy: string, name: string): string[] => {
  const part = policy.split('; ').find((entry) => entry.startsWith(`${name} `));
  return part ? part.slice(name.length + 1).split(' ') : [];
};

describe('CSP header in next.config', async () => {
  const rules = (await nextConfig.headers?.()) as HeaderRule[];
  const pages = rules.find((rule) => rule.source.includes('(?!_next/static'));
  const value = (name: string) => pages?.headers.find((h) => h.key === name)?.value;

  it('sends the report-only policy on pages', () => {
    expect(value('Content-Security-Policy-Report-Only')).toContain("default-src 'self'");
  });

  it('leaves the enforced header exactly as it was', () => {
    expect(value('Content-Security-Policy')).toBe("frame-ancestors 'none'");
  });

  it('has no reporting endpoint', () => {
    const policy = value('Content-Security-Policy-Report-Only') ?? '';
    expect(policy).not.toMatch(/report-uri|report-to/);
    expect(pages?.headers.some((h) => h.key.toLowerCase() === 'report-to')).toBe(false);
  });
});

describe('buildCspReportOnly', () => {
  const prod = { isProduction: true } as const;

  it('contains every directive', () => {
    const policy = buildCspReportOnly(prod);
    expect(directive(policy, 'default-src')).toEqual(["'self'"]);
    expect(directive(policy, 'script-src')).toEqual(["'self'", "'unsafe-inline'"]);
    expect(directive(policy, 'style-src')).toEqual(["'self'", "'unsafe-inline'"]);
    expect(directive(policy, 'img-src')).toEqual(["'self'", 'data:', 'blob:']);
    expect(directive(policy, 'font-src')).toEqual(["'self'"]);
    expect(directive(policy, 'connect-src')).toEqual(["'self'"]);
    expect(directive(policy, 'object-src')).toEqual(["'none'"]);
    expect(directive(policy, 'base-uri')).toEqual(["'self'"]);
    expect(directive(policy, 'form-action')).toEqual(["'self'"]);
    expect(directive(policy, 'frame-ancestors')).toEqual(["'none'"]);
  });

  it('allows the Supabase origin and its wss variant, without any path', () => {
    const connect = directive(buildCspReportOnly({ ...prod, supabaseUrl: 'https://abc.supabase.co/rest/v1' }), 'connect-src');
    expect(connect).toContain('https://abc.supabase.co');
    expect(connect).toContain('wss://abc.supabase.co');
    expect(connect.join(' ')).not.toContain('/rest');
  });

  it('adds the API base and service origins once each', () => {
    const connect = directive(
      buildCspReportOnly({
        ...prod,
        apiBaseUrl: 'https://api.example.com/v1',
        serviceUrls: ['https://api.example.com', 'https://auth.example.com/x', 'https://auth.example.com'],
      }),
      'connect-src',
    );
    expect(connect.filter((v) => v === 'https://api.example.com')).toHaveLength(1);
    expect(connect.filter((v) => v === 'https://auth.example.com')).toHaveLength(1);
  });

  it('ignores unset and junk values without throwing', () => {
    const policy = buildCspReportOnly({
      ...prod,
      supabaseUrl: 'not a url',
      apiBaseUrl: '',
      serviceUrls: [undefined, 'javascript:alert(1)', 'ftp://x.example.com', '   ', 'https://ok.example.com', "https://bad.example.com; script-src *"],
    });
    const connect = directive(policy, 'connect-src');
    expect(connect).toEqual(["'self'", 'https://ok.example.com']);
    expect(policy).not.toContain('javascript:');
    expect(policy).not.toContain('ftp:');
    expect(policy).not.toContain('bad.example.com');
    expect(policy.match(/script-src/g)).toHaveLength(1);
  });

  it('allows unsafe-eval and localhost services only outside production', () => {
    const prodPolicy = buildCspReportOnly(prod);
    expect(prodPolicy).not.toContain('unsafe-eval');
    expect(prodPolicy).not.toContain('localhost');
    const dev = buildCspReportOnly({ isProduction: false });
    expect(directive(dev, 'script-src')).toContain("'unsafe-eval'");
    expect(directive(dev, 'connect-src')).toContain('http://localhost:4001');
    expect(directive(dev, 'connect-src')).toContain('http://localhost:4007');
  });

  it('never includes a reporting endpoint', () => {
    expect(buildCspReportOnly(prod)).not.toMatch(/report-uri|report-to/);
  });
});

describe('originOf', () => {
  it('returns the origin for http and https only', () => {
    expect(originOf('https://a.example.com:8443/p?q=1')).toBe('https://a.example.com:8443');
    expect(originOf('http://localhost:4001')).toBe('http://localhost:4001');
    expect(originOf('file:///etc/passwd')).toBeUndefined();
    expect(originOf(undefined)).toBeUndefined();
  });
});
