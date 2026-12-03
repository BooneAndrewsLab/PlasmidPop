/// <reference types="vitest/config" />
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath, URL } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig, transformWithOxc, type Plugin } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

import pkg from './package.json' with { type: 'json' };
import {
  generateGuideFiles,
  generateSearchFiles,
  generateSitemap,
  matchStaticRequest,
  type SourcePage,
  type StaticFile,
} from './src/app/help/staticGuide.ts';
import {
  SAMPLE_FILE,
  TUTORIAL_ORDER,
  generateTutorialFiles,
  tutorialUrls,
  type SampleFile,
} from './src/app/help/staticTutorials.ts';
import { PROTOCOL_STYLE } from './src/core/cloning/protocolStyle.ts';
import { matomoOrigin, withCsp } from './src/pwa/csp.ts';
import { handleShareTarget, isShareTargetRequest } from './src/pwa/shareTarget.ts';
import { MUTATION_SKIP } from './scripts/mutationTools.mjs';
import { fillValidationMarker, validationMarkdown } from './scripts/validationTools.mjs';

/**
 * Deployment base path, e.g. "/PlasmidPop/" for GitHub Pages under a repo.
 * Set BASE_PATH in the environment at build time; defaults to the root.
 */
const base = process.env['BASE_PATH'] ?? '/';

const root = fileURLToPath(new URL('.', import.meta.url));

/**
 * The Validation page (item 142, #362): the marker line of its Markdown is
 * replaced by tables counted from the committed oracle data and the committed
 * mutation summary (scripts/validationTools.mjs). The tables are read when the
 * page is read, so the dev server shows an edited data file on the next
 * request; the app's own copy is `__VALIDATION_TABLES__` below.
 */
const validationTables = (markdown: string): string =>
  markdown.includes('<!-- validation-tables -->')
    ? fillValidationMarker(markdown, validationMarkdown(root))
    : markdown;

/**
 * Test files that need a module registry of their own: those that replace a
 * module with vi.mock, and those in the DOM, whose late async work fails in
 * the next file when the two share one (`window is not defined`).
 */
const TESTS = ['src/**/*.{test,spec}.{ts,tsx}'];

const ALL_TESTS = readdirSync('src', { recursive: true, encoding: 'utf8' })
  .filter((f) => /\.(test|spec)\.tsx?$/.test(f))
  .map((f) => `src/${f.replaceAll('\\', '/')}`);

const DOM_TESTS = ALL_TESTS.filter((f) =>
  readFileSync(f, 'utf8').includes('@vitest-environment jsdom'),
);

// `npm run mutate:changed -- --unit-only` (#320) leaves the DOM tests out of
// the run: in the dry run they are a large share of the time, and the
// mutated files are mostly not UI.
const UNIT_ONLY = process.env['PLASMIDPOP_MUTATION_UNIT'] === '1';

// `npm run mutate:changed` (#355) passes the tests that can reach the changed
// files, one per line, so the dry run leaves out the rest. The list comes from
// scripts/mutationTools.mjs `relatedTests`, which follows imports and so
// names a superset of the tests that cover a mutant.
const MUTATION_TESTS = process.env['PLASMIDPOP_MUTATION_TESTS'];
const NOT_RELATED =
  MUTATION_TESTS === undefined
    ? []
    : ALL_TESTS.filter((f) => !MUTATION_TESTS.split('\n').includes(f));

// A mutation run leaves out the suites in `MUTATION_SKIP`
// (scripts/mutationTools.mjs: the Sanger assembly oracle, the alignment
// oracles and the other alignment suites that take minutes per test
// instrumented). Their cheaper unit tests stay; item 50 says what that
// means for survivors.

const ISOLATED_TESTS = ALL_TESTS.filter((f) => {
  const text = readFileSync(f, 'utf8');
  return text.includes('vi.mock(') || text.includes('@vitest-environment jsdom');
});

/**
 * The guide as crawlable static pages and the sitemap that lists them
 * (item 91, #231), written into the build from docs/guide/*.md and served by
 * the dev server (#244). Page order is the file order, as in the app's guide
 * index. The search box on those pages (#409) comes with them: an index file
 * and a script, the script being `guideSearch.ts` with its types stripped.
 * The tutorials (#312) ride along: docs/tutorials/*.md as pages, and its
 * files/ folder as downloads, under /tutorials/.
 */
function staticGuide(): Plugin {
  const dir = new URL('./docs/guide/', import.meta.url);
  const readPages = (): SourcePage[] =>
    readdirSync(dir)
      .filter((f) => /^\d+-.*\.md$/.test(f))
      .sort()
      .map((f) => ({
        id: f.replace(/\.md$/, ''),
        markdown: validationTables(readFileSync(new URL(f, dir), 'utf8')),
      }));
  const tdir = new URL('./docs/tutorials/', import.meta.url);
  const readTutorial = (id: string): SourcePage => ({
    id,
    markdown: readFileSync(new URL(`${id}.md`, tdir), 'utf8'),
  });
  const readTutorials = (): StaticFile[] => {
    const pages = TUTORIAL_ORDER.map(readTutorial);
    const samples: SampleFile[] = readdirSync(new URL('files/', tdir))
      .filter((f) => SAMPLE_FILE.test(f))
      .sort()
      .map((name) => ({ name, content: readFileSync(new URL(`files/${name}`, tdir), 'utf8') }));
    return generateTutorialFiles(readTutorial('README'), pages, samples);
  };
  // The ranking code the dialog uses, as the browser can run it. Read on
  // every call, so a dev-server edit shows up like the pages do.
  const guideFiles = async (): Promise<StaticFile[]> => {
    const pages = readPages();
    const core = await transformWithOxc(
      readFileSync(new URL('./src/app/help/guideSearch.ts', import.meta.url), 'utf8'),
      'guideSearch.ts',
    );
    return [...generateGuideFiles(pages), ...generateSearchFiles(pages, core.code)];
  };
  const sitemap = (): string =>
    generateSitemap(readPages(), tutorialUrls(TUTORIAL_ORDER.map(readTutorial)));
  return {
    name: 'plasmidpop-static-guide',
    async generateBundle() {
      for (const f of [...(await guideFiles()), ...readTutorials()])
        this.emitFile({ type: 'asset', fileName: f.path, source: f.content });
      this.emitFile({ type: 'asset', fileName: 'sitemap.xml', source: sitemap() });
    },
    // Dev (#244): the same pages and sitemap, regenerated from docs/guide on
    // every request so edits show up. Registered directly (not as a post
    // hook), so it runs before Vite's SPA fallback; the base is still on the
    // URL at this point.
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const hit = req.url === undefined ? null : matchStaticRequest(req.url, server.config.base);
        if (hit === null || (req.method !== 'GET' && req.method !== 'HEAD')) {
          next();
          return;
        }
        if (hit.kind === 'redirect') {
          res.statusCode = 301;
          res.setHeader('Location', hit.to);
          res.end();
          return;
        }
        void (async () => {
          const content =
            hit.path === 'sitemap.xml'
              ? sitemap()
              : [...(await guideFiles()), ...readTutorials()].find((f) => f.path === hit.path)
                  ?.content;
          if (content === undefined) {
            next();
            return;
          }
          res.setHeader(
            'Content-Type',
            hit.path.endsWith('.xml')
              ? 'application/xml; charset=utf-8'
              : hit.path.endsWith('.html')
                ? 'text/html; charset=utf-8'
                : hit.path.endsWith('.js')
                  ? 'text/javascript; charset=utf-8'
                  : hit.path.endsWith('.json')
                    ? 'application/json; charset=utf-8'
                    : 'text/plain; charset=utf-8',
          );
          res.setHeader('Cache-Control', 'no-cache');
          res.end(req.method === 'HEAD' ? undefined : content);
        })().catch(next);
      });
    },
  };
}

/**
 * The Content-Security-Policy of the app's page (item 163, #473), as a meta
 * tag in the built `index.html`. Build only: the dev server injects inline
 * scripts and styles of its own (React refresh, CSS hot reload) that no
 * fixed policy could name. It runs after every other HTML transform because
 * the inline script and style are allowed by hash. The tracker's origin comes
 * from the same `VITE_MATOMO_*` values the bundle reads (`config.env`: the
 * environment and any .env file); unset, the policy names no tracker.
 */
function contentSecurityPolicy(): Plugin {
  let matomo: string | null = null;
  return {
    name: 'plasmidpop-csp',
    apply: 'build',
    configResolved(config) {
      matomo = matomoOrigin(config.env);
    },
    transformIndexHtml: {
      order: 'post',
      handler: (html) => withCsp(html, { matomo, extraStyles: [PROTOCOL_STYLE] }),
    },
  };
}

export default defineConfig({
  base,
  define: {
    // Shown in the guide's header, so a user or a bug report can say which
    // release they are on. package.json is the one place it is written.
    __APP_VERSION__: JSON.stringify(pkg.version),
    // The day this build was made, for the problem report's first line (#459).
    __BUILD_DATE__: JSON.stringify(new Date().toISOString().slice(0, 10)),
    // The generated tables of the guide's Validation page (item 142), counted
    // from the committed oracle data when the build starts. guide.ts puts them
    // where the page's marker line is.
    __VALIDATION_TABLES__: JSON.stringify(validationMarkdown(root)),
  },
  plugins: [
    react(),
    staticGuide(),
    VitePWA({
      // The service worker is registered by hand in main.tsx (production only).
      injectRegister: null,
      registerType: 'autoUpdate',
      includeAssets: ['favicon.svg', 'icons/*.png'],
      manifest: {
        name: 'PlasmidPop',
        short_name: 'PlasmidPop',
        description:
          'Browser-based DNA sequence editor and plasmid viewer. Works offline; files stay on your device.',
        theme_color: '#1b6e8c',
        background_color: '#14181f',
        display: 'standalone',
        start_url: base,
        scope: base,
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          {
            src: 'icons/icon-maskable-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
        // Files shared to the installed app from another one — a GenBank
        // attachment in a mail app — arrive as a POST that the service worker
        // answers (`src/pwa/shareTarget.ts`, #43). Android Chrome only; iOS
        // Safari has no Web Share Target. Mail apps label a .gb as
        // text/plain or application/octet-stream as often as anything, so
        // those are accepted too and the app decides by name and content.
        share_target: {
          action: `${base}share-target`,
          method: 'POST',
          enctype: 'multipart/form-data',
          params: {
            files: [
              {
                name: 'files',
                accept: [
                  'chemical/seq-na-genbank',
                  'chemical/seq-na-fasta',
                  'application/vnd.snapgene',
                  'text/plain',
                  'application/octet-stream',
                  'application/gzip',
                  'application/x-gzip',
                  '.gb',
                  '.gbk',
                  '.genbank',
                  '.gbff',
                  '.gp',
                  '.gpff',
                  '.ape',
                  '.fa',
                  '.fasta',
                  '.fna',
                  '.faa',
                  '.seq',
                  '.txt',
                  '.dna',
                  '.prot',
                  '.rna',
                  '.ab1',
                  '.abi',
                  '.fastq',
                  '.fq',
                  '.gz',
                ],
              },
            ],
          },
        },
        file_handlers: [
          {
            action: base,
            accept: {
              'chemical/seq-na-genbank': ['.gb', '.gbk', '.genbank', '.gbff', '.ape'],
              'chemical/seq-aa-genpept': ['.gp', '.gpff'],
              'chemical/seq-na-fasta': ['.fa', '.fasta', '.fna', '.seq'],
              'chemical/seq-aa-fasta': ['.faa'],
              'application/vnd.snapgene': ['.dna', '.prot', '.rna'],
            },
          },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,webmanifest}'],
        maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
        navigateFallback: `${base}index.html`,
        // robots.txt, sitemap.xml and the static guide pages are plain files
        // (item 91), not app routes: a navigation to them must not be answered
        // with the shell. The guide and tutorial pages stay out of the precache too (the
        // app has its own copy of the guide); the network serves them.
        navigateFallbackDenylist: [/\/(robots\.txt|sitemap\.xml)$/, /\/guide\//, /\/tutorials\//],
        // The PDF writer (#242) is a chunk of its own that only an export as
        // PDF fetches: half a megabyte that most installs would never use,
        // so it is not precached. Once fetched it is kept (below), so the
        // export works offline from then on. It comes as two chunks since
        // #248: the writer (one copy for the main thread, one the export
        // worker loads) and svg2pdf, which only the vector writer fetches.
        globIgnores: ['guide/**', 'tutorials/**', '**/pdfWriter-*.js', '**/svg2pdf*.js'],
        runtimeCaching: [
          // The share target's POST: written into sw.js as the functions'
          // source, so they are self-contained (see the module).
          { urlPattern: isShareTargetRequest, handler: handleShareTarget, method: 'POST' },
          {
            urlPattern: /\/assets\/(?:pdfWriter|svg2pdf)[^/]*\.js$/,
            handler: 'CacheFirst',
            options: { cacheName: 'plasmidpop-pdf-writer', expiration: { maxEntries: 4 } },
          },
        ],
      },
    }),
    // Last, so that it hashes the page as the other plugins leave it.
    contentSecurityPolicy(),
  ],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  build: {
    rolldownOptions: {
      // jsPDF (#242) names its optional dependencies in dynamic imports that
      // only its html() and SVG-as-image paths reach, which the PDF export
      // never calls; left external they are not bundled, and the lazy
      // import() lines that name them are never run.
      external: ['canvg', 'html2canvas', 'dompurify'],
    },
  },
  worker: {
    format: 'es',
  },
  test: {
    globals: true,
    // Core model / algorithm tests run in plain Node. Component tests opt
    // into the DOM with a `// @vitest-environment jsdom` docblock.
    environment: 'node',
    setupFiles: ['./src/test/setup.ts'],
    // A mutation run (`npm run mutate`) instruments the code, which runs
    // many times slower; the ordinary limit would fail tests that are not
    // slow at all.
    testTimeout: process.env['PLASMIDPOP_MUTATION'] === '1' ? 180_000 : 5_000,
    // A mutation run's dry run goes through every file on one worker, and
    // a fresh module registry per file is about half its time. There the
    // files share one, apart from those that need their own.
    ...(process.env['PLASMIDPOP_MUTATION'] === '1'
      ? {
          projects: [
            {
              extends: true,
              test: {
                name: 'shared',
                include: TESTS,
                exclude: [
                  ...ISOLATED_TESTS,
                  ...MUTATION_SKIP,
                  ...NOT_RELATED,
                  ...(UNIT_ONLY ? DOM_TESTS : []),
                ],
                isolate: false,
              },
            },
            {
              extends: true,
              test: {
                name: 'isolated',
                include: (UNIT_ONLY
                  ? ISOLATED_TESTS.filter((f) => !DOM_TESTS.includes(f))
                  : ISOLATED_TESTS
                ).filter((f) => !NOT_RELATED.includes(f)),
                exclude: MUTATION_SKIP,
              },
            },
          ],
        }
      : { include: TESTS }),
    // svg2pdf.js has no "exports" map and its "main" is the UMD build, which
    // wants jsPDF as a global; Node's resolution picks that, the bundler's
    // picks "module". The tests take the ES build the app takes (#242).
    alias: { 'svg2pdf.js': 'svg2pdf.js/dist/svg2pdf.es.min.js' },
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html', 'lcov'],
      include: ['src/**/*.{ts,tsx}'],
      exclude: ['src/**/*.{test,spec}.{ts,tsx}', 'src/test/**', 'src/main.tsx', 'src/**/*.d.ts'],
      // Floors, about 2 points under the figures measured 2026-10-30
      // (statements 92.8, branches 84.99, functions 91.86, lines 94.66). They
      // only fail when coverage is on: CI and `npm run check`, not `npm test`.
      thresholds: { statements: 90, branches: 82, functions: 89, lines: 92 },
    },
  },
});
