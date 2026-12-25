# aflink

Static mirror of the USAF portal quick links, built with pug + node
(`updater.js`) and published to GitHub Pages by `.github/workflows/build.yml`.
Link data lives in `src/links/*.json` and is edited by the issue-driven
workflow (`link_request.yml`, which runs `scripts/link-request.js`), not by hand.

## Layout

- `updater.js` — the build: applies overrides, renders every page, writes
  `links.json`
- `src/index.pug`, `src/includes/` — the site; JS and CSS under
  `src/includes/js|css` are inlined into the page by `src/includes/foot.pug`
  and `head.pug`, or by the one page that needs them,
  so they are plain scripts, not modules
- `scripts/csp.js` — adds each page's Content-Security-Policy, with a hash of
  every inline script; a page that loads from a new host needs it listed there
- `src/links/` — link data: `links_af.json` (portal sync), `links_other.json`
  (community `OTHER` links), `links_unofficial.json` (third-party),
  `links_override.json` (corrections and deletions, matched by `contentId`).
  Edited by hand: `links_notes.json` (tags such as `dod-wide`, search terms,
  which sites need no CAC, merged duplicates), `links_proposed.json` (links only
  the beta lists) and `watchlist.json` (searches that must find their link)
- `src/mcp_servers.json` — the MCP server directory at `/mcp-servers`
- `AFLINK_BETA=1` builds the beta (`npm run beta:build`, into `_beta/`); see
  "The beta" in `search_worker/README.md`
- `search_worker/` — the Cloudflare Worker behind address-bar autocomplete,
  and the public read-only MCP server at `/mcp` (`src/mcp.js`); `server.json`
  is its MCP Registry entry, published by hand with `mcp_publish.yml`
- `scripts/check-trust.js`, `scripts/scan-reputation.js` — link audits over
  the served set (`scripts/served-links.js`): domain allowlist on submission,
  and a malware/phishing reputation scan weekly (`link_reputation.yml`), on
  each link request as it is opened (`link_screen.yml`), and on approval
- `scripts/check-domains.js`, `scripts/check-pages.js` — weekly: domains that no
  longer exist (mutes, then retires their links) and pages that answer 404 or
  410 outside .mil (opens an issue, changes nothing)
- `scripts/check-summaries.js` — monthly: summaries nobody has looked at in a
  year (opens an issue)
- `scripts/change-log.js` — `/changes` and its feed, from the git history of
  `src/links/`
- `scripts/link-request.js` — applies a link request, or previews it: the
  preview `link_screen.yml` posts carries a digest, and `link_request.yml`
  applies only a request whose digest was posted before the issue was closed
- `scripts/inert.js` — wrap any text from a link or a request in `code()` or
  `cell()` before it goes in a comment, issue or pull request
- `test/` — `npm test` (node's test runner, no dependencies);
  `test-browser/` — `npm run test:browser` (Playwright, Chromium and
  Firefox): `getlinks.js` against a mock portal, and layout, accessibility
  and behavior checks on the built `_site/` (not screenshots)
- `test-live/` — `npm run test:live`: search, suggestions, each page
  with its Analytics tag, and the MCP server on the live site, behind
  Cloudflare; `live_check.yml` runs it after each deploy and daily
- `scripts/tutorial-screenshots/` — re-captures the browser screenshots in
  `src/tutorial.pug` (`src/includes/img/`, light and `-dark`) and the README's
  `.github/demo.gif` on a Windows runner; run the "Tutorial Screenshots"
  workflow by hand, don't edit the images

## Search is two implementations of one behavior

The page filters links client-side; the search worker answers the browser's
address-bar suggestion requests and MCP `search_links` calls. A suggestion is
resolved by loading the page with it as the query, so **the worker must see
the site the way the page does** — same visible links, same matching rules.
When they drift, suggestions appear for links the page cannot find, or point
at the wrong row.

Two seams hold them together:

- `src/includes/js/search-match.js` — the matching rules and the ranking
  score, shared: the page inlines it, the worker imports it. Change matching
  or ranking **here**, never in one copy.
- `scripts/assemble-links.js` — the link list, assembled from `src/links/`
  for both `updater.js` (the site and `links.json`) and
  `search_worker/build-links.js` (bundled into the worker when Workers Builds
  deploys it). The worker reads it in the `links.json` shape, so anything the
  page shows has to be derivable from that, including the `unofficial` list
  and the `isDeleted` flag the page filters on. A new file the worker is built
  from needs a Workers Builds watch path (see `search_worker/README.md`).

So: **a change to what the page lists or how it searches is not finished until
the worker matches it.** `search_worker/README.md` has the specifics and a
table of which changes need what; `npm test` checks both ends, including the
`links.json` the build really produces.

## Working here

- `npm run dev:build` builds into `_site/`; `npm run dev:serve` also serves it
  on :4000. `npm test` bundles the worker's links and runs the tests (build
  the site first — two tests read `_site/links.json`).
- Don't hand-edit `docs/` or `_site/`; both are build output and gitignored.
- `src/analytics.json` is written by the nightly analytics workflow.
- Bot commits that change links carry their metadata as git trailers, not in
  the subject: `Issue`, `Content-Id`, `Change`, `Portal-Source` (one per
  page), `Payload-Digest`, `Payload-Id`, `Run`. Build the message with
  `scripts/commit-message.sh` (or `sync-commit-message.sh` for portal syncs)
  and read it back with `git log --format='%(trailers:key=Content-Id,valueonly)'`.

@AGENTS.md
