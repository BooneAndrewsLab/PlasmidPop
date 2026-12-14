# 163. Content-Security-Policy in a meta tag (#473)

A read-only review of the public source (2026-11-29) noted that `index.html`
had no CSP. XSS is closed by construction (React escaping, canvas rendering,
a typed-AST Markdown view, no DOM sinks in our code), so a policy is defence
in depth: if a sink ever slips in, or a dependency grows one, injected markup
still cannot run script, load from another host or send data anywhere.

GitHub Pages sets no response headers, so the policy is a
`<meta http-equiv="Content-Security-Policy">` tag. That decides its limits:

- `frame-ancestors`, `sandbox` and `report-uri`/`report-to` are ignored in a
  meta tag and are left out. The app can still be framed by another site;
  nothing in a static page can stop that.
- It governs **only the app's page**. The static guide and tutorial pages
  (`/guide/`, `/tutorials/`, item 91) are separate documents with their own
  inline style and search script and carry no policy.
- The service worker and the module workers are fetched as scripts under the
  page's policy (`worker-src`), but what they then fetch is governed by a
  policy on their own responses, which Pages does not send.

## Where it comes from

`src/pwa/csp.ts` builds the policy; a small plugin in `vite.config.ts`
(`plasmidpop-csp`) writes it into the built `index.html`, right after the
charset declaration so that it is in force before any script, style or link.

The page is read with parse5 (build-time devDependency), not with regular
expressions: tag matching by regex kept drawing CodeQL `bad-tag-filter`
alerts (#501), and the parser gets end tags with attributes, any case and
tags in comments right by construction.

- **Build only.** The dev server injects inline scripts and styles of its
  own (React refresh, CSS hot reload); `npm run dev` has no policy.
  `npm run build && npm run preview` is how to see it.
- **Inline code is allowed by hash, never `'unsafe-inline'`.** The plugin
  runs after every other HTML transform and hashes the inline `<script>` and
  `<style>` it finds, so editing the old-browser script or its style needs no
  second step. The JSON-LD block is a data block, not run, and gets no hash.
- **The protocol preview** (`ProtocolDialog`) is a sandboxed `srcdoc` iframe,
  and a `srcdoc` document inherits its parent's policy. Its stylesheet is the
  constant `PROTOCOL_STYLE` (`src/core/cloning/protocolStyle.ts`), which the
  build hashes too. A second inline stylesheet in any `srcdoc` page has to be
  handed to the plugin the same way (`extraStyles`).
- **Matomo** is the one configurable origin: the plugin reads
  `VITE_MATOMO_URL` and `VITE_MATOMO_SITE_ID` from Vite's resolved env, the
  same values the bundle gets, with the same both-or-nothing test as
  `readConfig` in `analytics.ts`. Unset, the policy names no tracker origin.

## The policy

With `M` the Matomo origin when configured:

| Directive      | Value                                                                                           | Why                                                                                                                                                                                                                                                     |
| -------------- | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `default-src`  | `'none'`                                                                                        | Everything not named is closed: fonts (none are loaded), media, objects, frames from a URL.                                                                                                                                                             |
| `script-src`   | `'self' 'wasm-unsafe-eval' 'sha256-…' M`                                                        | The bundle and its lazy chunks; the old-browser boot script by hash; `xz-decompress` compiles its WebAssembly from bytes (SnapGene history), which needs `'wasm-unsafe-eval'` and nothing wider (`eval` stays blocked); `matomo.js`.                    |
| `style-src`    | `'self' 'sha256-…' 'sha256-…'`                                                                  | The built stylesheet; the old-browser inline style; the protocol preview's style. React's `style` props go through the CSSOM, which CSP does not restrict.                                                                                              |
| `img-src`      | `'self' data: blob: M`                                                                          | Icons; the `data:` SVG in `styles.css` and the figure preview; the `blob:` SVG that PNG export rasterises; Matomo's image fallback.                                                                                                                     |
| `connect-src`  | `'self' https://eutils.ncbi.nlm.nih.gov https://alphafold.ebi.ac.uk https://rest.uniprot.org M` | NCBI E-utilities, the AlphaFold DB and UniProt (item 304), the app's three third-party `fetch` targets; Matomo's beacon. `'self'` is there for a same-origin request, of which the page makes none today (chunks and workers are scripts, not fetches). |
| `worker-src`   | `'self'`                                                                                        | The service worker and the three module workers. No `blob:` workers exist.                                                                                                                                                                              |
| `manifest-src` | `'self'`                                                                                        | The web app manifest.                                                                                                                                                                                                                                   |
| `base-uri`     | `'none'`                                                                                        | The page has no `<base>` and must not gain one.                                                                                                                                                                                                         |
| `form-action`  | `'none'`                                                                                        | Every form is handled in script; none is submitted to a URL.                                                                                                                                                                                            |

No `frame-src`: the only frame is the `srcdoc` preview, which `default-src
'none'` does not block (it has no URL to match). Downloads are `blob:` URLs
on a clicked link, a navigation that CSP does not govern. Links to NCBI
Primer-BLAST and elsewhere are navigations too. `upgrade-insecure-requests`
is left out: it would break a preview served over plain http from another
machine, and the deployed site is https only.

## What was checked, and how

In Chrome, against `npm run build` served by `npm run preview`, built with
`VITE_MATOMO_URL` pointing at a local stub on another port (2026-12-03):
the app starts; the old-browser style applies; the service worker registers,
activates and serves the next load; the example opens and the analysis worker
annotates it; the figure dialog previews (`data:` SVG) and exports PNG
(`blob:` SVG image), vector PDF, raster PDF (export worker, lazy chunks) and
SVG; an accession opens from NCBI through the form; the protocol preview frame
loads and its stylesheet applies, while the same frame with one character of
the style changed, or with a script added, is refused; the `xz-decompress`
chunk decompresses a stream; the stub tracker's script loads and its beacon,
fetch and image requests arrive. No violation was reported at load (a
buffered `ReportingObserver`) or during any of this (a
`securitypolicyviolation` listener, shown to fire by a deliberate inline
style and `eval`).

Not checked: Firefox and Safari (in particular that they, too, let a
`srcdoc` frame through `default-src 'none'`); the real Matomo script, only a
stub that uses the same three channels; the installed PWA and the share
target; a load with the network off; a browser old enough to get the
old-browser message. If the deployed site misbehaves, the console names the
directive; widening it is a one-line change in `cspDirectives`.

## Keeping it working

- A new third-party host, inline script or style, `blob:` worker, font or
  frame needs the policy changed in `src/pwa/csp.ts`, and this table.
- `src/pwa/csp.test.ts` pins the whole policy, the hashes against
  `index.html` and the protocol page, and the Matomo origin being there when
  configured and absent when not. It cannot see a violation; only a browser
  can, so check a production build after a change of that kind.
