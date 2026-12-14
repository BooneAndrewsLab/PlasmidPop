/**
 * The app's Content-Security-Policy (item 163, #473), written into the built
 * `index.html` as a `<meta http-equiv>` tag by a plugin in `vite.config.ts`.
 * GitHub Pages sets no headers, so the tag is the only place a policy can
 * live. This module is build-time code (it uses `node:crypto`); the app never
 * imports it.
 */
import { createHash } from 'node:crypto';

import { parse, type DefaultTreeAdapterMap } from 'parse5';

/** A third-party host the app fetches from: NCBI E-utilities. */
export const NCBI_ORIGIN = 'https://eutils.ncbi.nlm.nih.gov';

/**
 * The other one: the AlphaFold DB at EBI (#363, item 304), asked for a model
 * by UniProt accession only. The structure viewer (3Dmol.js) needs no
 * further source: it is a lazily loaded chunk of the app's own origin, draws
 * on a WebGL canvas, and its string-eval and worker paths (surfaces,
 * callbacks given as text) are not used.
 */
export const ALPHAFOLD_ORIGIN = 'https://alphafold.ebi.ac.uk';

/**
 * And UniProt (#504): searched for an accession, from the Structure panel, by
 * the CDS's `/protein_id` as it opens, or by the name typed.
 */
export const UNIPROT_ORIGIN = 'https://rest.uniprot.org';

/** A CSP hash source for inline script or style text, exactly as it is in the page. */
export function cspHash(text: string): string {
  return `'sha256-${createHash('sha256').update(text, 'utf8').digest('base64')}'`;
}

interface MatomoEnv {
  readonly VITE_MATOMO_URL?: string | undefined;
  readonly VITE_MATOMO_SITE_ID?: string | undefined;
}

/**
 * The origin the tracker loads from and reports to, or `null` when the build
 * has none: unset config (the same test as `readConfig` in `analytics.ts`,
 * both values needed), or a URL that is not an absolute http(s) one, which
 * `'self'` covers if it is relative.
 */
export function matomoOrigin(env: MatomoEnv): string | null {
  const url = env.VITE_MATOMO_URL?.trim() ?? '';
  const siteId = env.VITE_MATOMO_SITE_ID?.trim() ?? '';
  if (url === '' || siteId === '') return null;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.origin : null;
}

export interface CspParts {
  /** Hash sources of the page's inline scripts. */
  readonly scriptHashes: readonly string[];
  /** Hash sources of every inline stylesheet the page or its frames hold. */
  readonly styleHashes: readonly string[];
  readonly matomo: string | null;
}

/**
 * The policy, one directive per entry. `default-src 'none'` closes whatever
 * is not named (fonts, media, objects, frames from a URL); item 163 says why
 * each source is there. `frame-ancestors`, `sandbox` and reporting are left
 * out because a meta tag cannot carry them.
 */
export function cspDirectives(parts: CspParts): string[] {
  const matomo = parts.matomo === null ? [] : [parts.matomo];
  const line = (name: string, sources: readonly string[]): string => `${name} ${sources.join(' ')}`;
  return [
    line('default-src', ["'none'"]),
    line('script-src', ["'self'", "'wasm-unsafe-eval'", ...parts.scriptHashes, ...matomo]),
    line('style-src', ["'self'", ...parts.styleHashes]),
    line('img-src', ["'self'", 'data:', 'blob:', ...matomo]),
    line('connect-src', ["'self'", NCBI_ORIGIN, ALPHAFOLD_ORIGIN, UNIPROT_ORIGIN, ...matomo]),
    line('worker-src', ["'self'"]),
    line('manifest-src', ["'self'"]),
    line('base-uri', ["'none'"]),
    line('form-action', ["'none'"]),
  ];
}

/** A script the browser does not run (JSON-LD and other data blocks). */
const DATA_BLOCK = /^\s*application\/(?:ld\+)?json/i;

type Node = DefaultTreeAdapterMap['node'];
type Element = DefaultTreeAdapterMap['element'];

function isElement(node: Node): node is Element {
  return 'tagName' in node;
}

/** The page's elements in document order, template contents included. */
function* elementsOf(node: Node): Generator<Element> {
  if (isElement(node)) {
    yield node;
    if ('content' in node) yield* elementsOf(node.content);
  }
  if ('childNodes' in node) for (const child of node.childNodes) yield* elementsOf(child);
}

/** The text a script or style element holds, as the browser hashes it. */
function textOf(el: Element): string {
  return el.childNodes.map((c) => ('value' in c ? c.value : '')).join('');
}

const attr = (el: Element, name: string): string | undefined =>
  el.attrs.find((a) => a.name === name)?.value;

/**
 * The page is read with a real HTML parser (parse5, a dependency of jsdom, so
 * already installed; build-time only), not with regular expressions: tag
 * matching by regex kept leaking edge cases (#501), such as end tags with
 * attributes or whitespace, any case, and tags inside comments.
 */
function parseHtml(html: string): DefaultTreeAdapterMap['document'] {
  return parse(html, { sourceCodeLocationInfo: true });
}

export interface CspOptions {
  readonly matomo: string | null;
  /** Inline stylesheets that are not in this page but run under its policy. */
  readonly extraStyles?: readonly string[];
}

/** The policy for a page: its own inline scripts and styles are hashed as found. */
export function cspFor(html: string, opts: CspOptions): string {
  const scriptHashes: string[] = [];
  const styleHashes: string[] = [];
  for (const el of elementsOf(parseHtml(html))) {
    if (el.tagName === 'script') {
      if (attr(el, 'src') !== undefined || DATA_BLOCK.test(attr(el, 'type') ?? '')) continue;
      scriptHashes.push(cspHash(textOf(el)));
    } else if (el.tagName === 'style') {
      styleHashes.push(cspHash(textOf(el)));
    }
  }
  for (const style of opts.extraStyles ?? []) styleHashes.push(cspHash(style));
  return cspDirectives({ scriptHashes, styleHashes, matomo: opts.matomo }).join('; ');
}

/**
 * The page with its policy as the first thing after the charset declaration,
 * so that it is in force before any script, style or link is reached. Run
 * last, on the HTML as it will be served: a hash is of the exact inline text.
 */
export function withCsp(html: string, opts: CspOptions): string {
  const charset = [...elementsOf(parseHtml(html))].find(
    (el) => el.tagName === 'meta' && attr(el, 'charset') !== undefined,
  );
  const at = charset?.sourceCodeLocation?.endOffset;
  if (at === undefined) throw new Error('index.html has no <meta charset> to put the CSP after');
  const tag = `\n    <meta http-equiv="Content-Security-Policy" content="${cspFor(html, opts)}" />`;
  return html.slice(0, at) + tag + html.slice(at);
}
