# 159. Search findings (2026-11-30): what is wrong, what is not, what is open

Follow-up to item 91 (metadata) and #229/#231 (robots, sitemap, static
guide). A look at Google results for the query "plasmidpop" and at Search
Console. Findings only; nothing was implemented.

## What the results page showed

- The top organic result is the app, with the right title. Above the title
  Google prints the **site name "GitHub Pages documentation"** and a generic
  globe favicon. Both are per host, not per page: Google reads the host root
  (`booneandrewslab.github.io/`), ignores subpaths, and falls back to what it
  knows about `github.io`. Nothing in `index.html` (`og:site_name`, JSON-LD,
  `<link rel="icon">`) can change this.
- `https://booneandrewslab.github.io/` and its `/robots.txt` both return 404:
  the lab has no root Pages site. Our `public/robots.txt` is served at
  `/PlasmidPop/robots.txt`, which crawlers do not read, so its `Sitemap:` line
  is never discovered (harmless: sitemaps are submitted directly).
- Several Zenodo version records appear in the results, titled just
  "PlasmidPop", some marked "a newer version is available". They compete with
  the site. Version records cannot be removed; cite the concept DOI.
- The link-preview thumbnail is a small crop with the name cut off.
- The main snippet is truncated (description too long or front-loaded).
- The AI Overview cites Zenodo and a third-party listing, not the site.

## Search Console

- Property: URL prefix `https://booneandrewslab.github.io/PlasmidPop/`
  (correct scope for the sitemap).
- The sitemap shows "Couldn't fetch", Last read empty, 0 pages, both for the
  entry submitted 2026-10-20 and for a fresh submission on 2026-11-30.
- The live file is fine: HTTP 200, `application/xml`, no redirect, no BOM,
  passes `xmllint`, 40 `<loc>` entries, all inside the prefix and all 200.
  We found no GitHub-side cause; a "known GitHub issue" is unverified. The
  status is common right after submission and can last days.
- The sitemap is not the bottleneck: the homepage, the guide index and
  Getting started are already indexed (found by links).
- First numbers: 55 clicks and 148 impressions; top query is the brand name
  "plasmidpop". No non-brand queries yet ("free plasmid editor", "SnapGene
  alternative"), which is the real gap and a content problem.

## Decisions

- **No custom domain** (considered `plasmidpop.ccbr.utoronto.ca`). It would
  fix the site name, favicon and sitelinks, but ties the site to CCBR DNS, and
  storage is per origin: IndexedDB documents and installed PWAs would be
  stranded, and GitHub 301-redirects the old URL once a custom domain is set,
  so the old origin cannot be kept. Staying on `github.io` is the lower-risk
  option.
- **Recheck the sitemap in 2-3 days**; do not resubmit. If still red, run
  URL Inspection "Test live URL" on it and record the message here.

## Open options (not done)

- **A root site** in the org repo `booneandrewslab.github.io` (a different
  project's repository: not touched from here, the user does it): a minimal
  lab page with `WebSite` JSON-LD, a root `favicon.ico`, a `robots.txt` with a
  `Sitemap:` line and optionally a root sitemap pointing at ours. It would
  replace "GitHub Pages documentation" with the lab name (the name is per
  host), give a real backlink and let a host-wide Search Console property be
  verified. It does not fix the sitemap status.
- Better `og-image.png` (legible name and tagline), a shorter, keyword-first
  meta description, and the Zenodo description/title and concept-DOI use.
- Non-brand content: a "SnapGene alternative" page and task pages ("view a
  GenBank file online"), plus backlinks (repo homepage field, README, lab
  page, paper).
