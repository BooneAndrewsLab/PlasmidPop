import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { PROTOCOL_STYLE } from '../core/cloning/protocolStyle';
import { protocolToHtml } from '../core/cloning/protocolText';
import {
  ALPHAFOLD_ORIGIN,
  NCBI_ORIGIN,
  UNIPROT_ORIGIN,
  cspFor,
  cspHash,
  matomoOrigin,
  withCsp,
} from './csp';

// The page the build transforms; the plugin in vite.config.ts hands the same
// function the HTML Vite produced from it (item 163, #473).
const html = readFileSync('index.html', 'utf8');
const MATOMO = 'https://stats.example.org';
const opts = (matomo: string | null) => ({ matomo, extraStyles: [PROTOCOL_STYLE] });

const policyOf = (page: string): string =>
  /<meta http-equiv="Content-Security-Policy" content="([^"]*)" \/>/.exec(page)?.[1] ?? '';
const directive = (policy: string, name: string): string[] =>
  policy
    .split('; ')
    .find((d) => d.startsWith(`${name} `))
    ?.split(' ')
    .slice(1) ?? [];
const sha = (text: string): string =>
  `'sha256-${createHash('sha256').update(text).digest('base64')}'`;

describe('matomoOrigin', () => {
  it('is the origin of the configured URL, path dropped', () => {
    expect(
      matomoOrigin({
        VITE_MATOMO_URL: ' https://stats.example.org/matomo/ ',
        VITE_MATOMO_SITE_ID: '6',
      }),
    ).toBe(MATOMO);
    expect(
      matomoOrigin({ VITE_MATOMO_URL: 'http://localhost:8080/m', VITE_MATOMO_SITE_ID: '1' }),
    ).toBe('http://localhost:8080');
  });

  it('is null when the tracker is off: either value unset or blank', () => {
    expect(matomoOrigin({})).toBeNull();
    expect(matomoOrigin({ VITE_MATOMO_URL: 'https://stats.example.org/' })).toBeNull();
    expect(matomoOrigin({ VITE_MATOMO_URL: ' ', VITE_MATOMO_SITE_ID: '6' })).toBeNull();
    expect(matomoOrigin({ VITE_MATOMO_SITE_ID: '6' })).toBeNull();
  });

  it('is null for a URL that names no http(s) origin', () => {
    expect(matomoOrigin({ VITE_MATOMO_URL: '/matomo/', VITE_MATOMO_SITE_ID: '6' })).toBeNull();
    expect(
      matomoOrigin({ VITE_MATOMO_URL: 'javascript:alert(1)', VITE_MATOMO_SITE_ID: '6' }),
    ).toBeNull();
    expect(
      matomoOrigin({ VITE_MATOMO_URL: 'data:text/plain,x', VITE_MATOMO_SITE_ID: '6' }),
    ).toBeNull();
  });
});

describe('the policy written into index.html', () => {
  it('names the Matomo origin for scripts, requests and images when it is set', () => {
    const policy = policyOf(withCsp(html, opts(MATOMO)));
    expect(directive(policy, 'script-src')).toContain(MATOMO);
    expect(directive(policy, 'connect-src')).toContain(MATOMO);
    expect(directive(policy, 'img-src')).toContain(MATOMO);
    expect(directive(policy, 'style-src')).not.toContain(MATOMO);
  });

  it('names no origin but its own, NCBI and the AlphaFold DB when Matomo is unset', () => {
    const policy = policyOf(withCsp(html, opts(null)));
    expect(policy).not.toContain('example.org');
    const origins = policy.split(/[; ]+/).filter((s) => /^https?:/.test(s));
    expect(origins).toEqual([NCBI_ORIGIN, ALPHAFOLD_ORIGIN, UNIPROT_ORIGIN]);
    expect(directive(policy, 'connect-src')).toEqual([
      "'self'",
      NCBI_ORIGIN,
      ALPHAFOLD_ORIGIN,
      UNIPROT_ORIGIN,
    ]);
  });

  it('is the whole policy, directive by directive', () => {
    const policy = policyOf(withCsp(html, opts(null)));
    const hash = /'sha256-[A-Za-z0-9+/]{43}='/;
    expect(policy.split('; ').map((d) => d.replace(new RegExp(hash, 'g'), 'HASH'))).toEqual([
      "default-src 'none'",
      "script-src 'self' 'wasm-unsafe-eval' HASH",
      "style-src 'self' HASH HASH",
      "img-src 'self' data: blob:",
      "connect-src 'self' https://eutils.ncbi.nlm.nih.gov https://alphafold.ebi.ac.uk https://rest.uniprot.org",
      "worker-src 'self'",
      "manifest-src 'self'",
      "base-uri 'none'",
      "form-action 'none'",
    ]);
  });

  it('never allows inline or evaluated code wholesale', () => {
    const policy = policyOf(withCsp(html, opts(MATOMO)));
    expect(policy).not.toContain("'unsafe-inline'");
    expect(policy).not.toContain("'unsafe-eval'");
    expect(policy).not.toMatch(/(^|[ ;])\*/);
  });

  it('leaves out what a meta tag cannot carry', () => {
    const policy = policyOf(withCsp(html, opts(MATOMO)));
    for (const name of ['frame-ancestors', 'sandbox', 'report-uri', 'report-to'])
      expect(policy).not.toContain(name);
  });

  it('hashes the old-browser script and the inline style exactly as the page holds them', () => {
    const policy = policyOf(withCsp(html, opts(null)));
    const script = /<script>([\s\S]*?)<\/script>/.exec(html)?.[1] ?? '';
    const style = /<style>([\s\S]*?)<\/style>/.exec(html)?.[1] ?? '';
    expect(script).toContain('old-browser');
    expect(style).toContain('#old-browser');
    expect(directive(policy, 'script-src')).toContain(sha(script));
    expect(directive(policy, 'style-src')).toContain(sha(style));
  });

  it('hashes an inline script and style whose closing tag has a space before the bracket', () => {
    const page = '<html><head><script>let a = 1;</script ><style>p{}</style ></head></html>';
    const policy = cspFor(page, opts(null));
    expect(directive(policy, 'script-src')).toContain(sha('let a = 1;'));
    expect(directive(policy, 'style-src')).toContain(sha('p{}'));
  });

  it('hashes an inline script and style written with upper-case tag names', () => {
    const page = '<HTML><HEAD><SCRIPT>let b = 2;</SCRIPT><STYLE>a{}</STYLE></HEAD></HTML>';
    const policy = cspFor(page, opts(null));
    expect(directive(policy, 'script-src')).toContain(sha('let b = 2;'));
    expect(directive(policy, 'style-src')).toContain(sha('a{}'));
  });

  it('hashes an inline script and style whose end tag carries whitespace or attributes', () => {
    // The HTML parser ends the element at any `</script` + word boundary up to `>`.
    const page =
      '<html><head><script>let c = 3;</script\t\n bar><style>b{}</style\tx="y"></head></html>';
    const policy = cspFor(page, opts(null));
    expect(directive(policy, 'script-src')).toContain(sha('let c = 3;'));
    expect(directive(policy, 'style-src')).toContain(sha('b{}'));
  });

  it('does not end a script at a longer tag name such as </scripts>', () => {
    const page = '<html><head><script>a = "</scripts>"; b();</script></head></html>';
    expect(directive(cspFor(page, opts(null)), 'script-src')).toContain(
      sha('a = "</scripts>"; b();'),
    );
  });

  it('hashes neither the JSON-LD block nor a script that has a src', () => {
    const jsonLd = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(html)?.[1];
    expect(jsonLd).toBeDefined();
    const policy = cspFor(html, opts(null));
    expect(policy).not.toContain(sha(jsonLd ?? ''));
    expect(policy).not.toContain(sha(''));
    expect(directive(policy, 'script-src').filter((s) => s.startsWith("'sha256-"))).toHaveLength(1);
  });

  it('allows the stylesheet of the protocol preview, which inherits the policy', () => {
    const page = protocolToHtml({
      product: 'p',
      length: 4,
      topology: 'circular',
      steps: [],
      oligos: [],
      diagnostics: [],
      wrongClones: [],
      colonyPcr: [],
      caveats: [],
    });
    const style = /<style>([\s\S]*?)<\/style>/.exec(page)?.[1] ?? '';
    expect(style).toBe(PROTOCOL_STYLE);
    expect(directive(cspFor(html, opts(null)), 'style-src')).toContain(cspHash(style));
  });

  it('hashes a script whose end tag has an attribute, and mixed-case tags', () => {
    const page = '<head><ScRiPt>let c = 3;</script foo="bar"><sTyLe>b{}</STYLE x=y></head>';
    const policy = cspFor(page, opts(null));
    expect(directive(policy, 'script-src')).toContain(sha('let c = 3;'));
    expect(directive(policy, 'style-src')).toContain(sha('b{}'));
  });

  it('hashes neither a script nor a style that sits inside a comment', () => {
    const page =
      '<head><!-- <script>evil()</script> <style>x{}</style> --><script>real()</script></head>';
    const policy = cspFor(page, opts(null));
    expect(directive(policy, 'script-src')).toContain(sha('real()'));
    expect(directive(policy, 'script-src')).not.toContain(sha('evil()'));
    expect(directive(policy, 'style-src')).not.toContain(sha('x{}'));
  });

  it('keeps a tag-looking string inside a script as part of its text', () => {
    const page = '<head><script>var s = "<style>q{}</style>";</script></head>';
    const policy = cspFor(page, opts(null));
    expect(directive(policy, 'script-src')).toContain(sha('var s = "<style>q{}</style>";'));
    expect(directive(policy, 'style-src')).not.toContain(sha('q{}'));
  });

  it('skips a JSON data block however its type is quoted or cased', () => {
    const page =
      "<head><script type='Application/LD+JSON'>{}</script><script type=application/json>[]</script></head>";
    expect(directive(cspFor(page, opts(null)), 'script-src')).toEqual([
      "'self'",
      "'wasm-unsafe-eval'",
    ]);
  });

  it('ignores a charset meta that is only in a comment', () => {
    const page = '<head><!-- <meta charset="x"> --><meta charset="utf-8"></head>';
    const out = withCsp(page, opts(null));
    expect(out.indexOf('Content-Security-Policy')).toBeGreaterThan(out.indexOf('utf-8'));
    expect(() => withCsp('<head><!-- <meta charset="x"> --></head>', opts(null))).toThrow(
      /charset/,
    );
  });

  it('sits right after the charset, before anything the policy governs', () => {
    const page = withCsp(html, opts(null));
    const at = page.indexOf('http-equiv="Content-Security-Policy"');
    expect(at).toBeGreaterThan(page.indexOf('<meta charset'));
    for (const tag of ['<script', '<style', '<link']) expect(at).toBeLessThan(page.indexOf(tag));
    expect(page.replace(/\n {4}<meta http-equiv="Content-Security-Policy"[^>]*>/, '')).toBe(html);
  });

  it('refuses a page with no charset declaration rather than guess a place', () => {
    expect(() => withCsp('<html><head></head></html>', opts(null))).toThrow(/charset/);
  });
});
