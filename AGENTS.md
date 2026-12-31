# Notes for coding agents

Read the charter first: https://github.com/dadatuputi/tools/blob/main/charter/CHARTER.md (past work reviewed: v1.3.0)

aflink is a static mirror of the USAF portal quick links, built with pug + node
(`updater.js`) and published to GitHub Pages by `.github/workflows/build.yml`.
Link data lives in `src/links/*.json` and is edited by the issue-driven
workflow (`link_request.yml`, which runs `scripts/link-request.js`), not by hand.

Every pull request body carries one line naming the charter version and the principles it follows, such as
`Charter: v1.3.0, C1, C2, ZT4 (reason)`.

## Layout

- `updater.js` — the build: applies overrides, renders every page, writes
  `links.json`
- `src/index.pug`, `src/includes/` — the site; JS and CSS under
  `src/includes/js|css` are inlined into the page by `src/includes/foot.pug`
  and `head.pug`, or by the one page that needs them,
  so they are plain scripts, not modules
- `scripts/csp.js` — adds each page's Content-Security-Policy, with a hash of
  every inline script; a page that loads from a new host needs it listed there.
  It also turns on Trusted Types: assigning text to `innerHTML`, or a script
  address it does not list, throws
- `src/designs/` — the beta's redesign, on Bootstrap 5.3: `tasks.pug` is the
  homepage (a search box, with saved links, most opened and tasks below it;
  a search or a task fills one list), `home.js` runs it, and `shared.pug`,
  `base.css`, `home.css` and `pages.css` serve it and the pages around it.
  `tasks.css` holds the colors. `works.js` asks "Did it work?" in a link's details, `ask.js` asks how the new version is after a link is opened, `human.js` is the spam check before a vote and `forms.js` opens /suggest over the page. `timeline.pug`, `.css` and `.js` are `/changes` as a
  timeline: a year of dots, and the day picked from it. `groups.json` maps the portal's
  categories to our groups. A link named under a group's `links` goes there whatever its category; `mixed`
  categories hold anything, so each of their links is named. `scripts/check-groups.js` lists what a portal
  change leaves to place: `npm test` fails until it is done, and a portal sync puts it on its pull request.
  `tasks.json` is the task list.
  `scripts/home-view.js` turns the links into what the page shows
- `src/links/` — link data: `links_af.json` (portal sync), `links_other.json`
  (community `OTHER` links), `links_unofficial.json` (third-party),
  `links_override.json` (corrections and deletions, matched by `contentId`).
  Edited by hand: `links_notes.json` (tags such as `dod-wide`, search terms,
  which sites need no CAC, merged duplicates), `links_proposed.json` (links only
  the beta lists) and `watchlist.json` (searches that must find their link)
- `src/mcp_servers.json` — the MCP server directory at `/mcp` (`/mcp-servers` points to it)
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
  longer exist (mutes, then retires their links), pages that answer 404 or 410
  outside .mil, and links the beta has marked down for a week (one issue for
  both, changes nothing)
- `scripts/check-summaries.js` — monthly: summaries nobody has looked at in a
  year (opens an issue)
- `scripts/change-log.js` — `/changes` and its feed, from the git history of
  `src/links/`
- `scripts/link-request.js` — applies a link request, or previews it: the
  preview `link_screen.yml` posts carries a digest, and `link_request.yml`
  applies only a request whose digest was on the issue when it was closed. An
  issue has one check comment, edited in place; a short diff follows each edit
- `scripts/inert.js` — wrap any text from a link or a request in `code()` or
  `cell()` before it goes in a comment, issue or pull request
- `test/` — `npm test` (node's test runner, no dependencies);
  `test-browser/` — `npm run test:browser` (Playwright, Chromium and
  Firefox; `BROWSERS=webkit` for Safari): `getlinks.js` against a mock portal, and layout, accessibility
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

## Zero trust here

How the live site meets the charter's [zero trust principles](https://github.com/dadatuputi/tools/blob/main/charter/ZERO-TRUST.md):

- **Identity (ZT2, ZT4):** the nightly analytics pull signs in to Google with the workflow's own OIDC token; no key is
  stored. Bots commit as `github-actions[bot]`, never as a person.
- **Least privilege (ZT3):** each workflow names its token's permissions, checkouts leave no token on disk, and
  npm packages run only in jobs that cannot write or publish, without their install scripts (`npm ci --ignore-scripts`).
- **Approval (ZT5, ZT7):** a link request applies only when a maintainer closes its issue, and only as last shown to
  them. A portal submission can only open a pull request.
- **Untrusted input (ZT1):** issue text, portal lists and Analytics rows are checked as data and never reach a shell.
- **Watching (ZT11):** a failed deploy or live check sends a Pushover alert; `workflow_lint.yml` fails a pull request that
  loosens a workflow.

### Known exceptions

A new one needs a line here with its reason.

| Exception | Principle | Why it stays | Limits |
| --- | --- | --- | --- |
| `GITHUB_DISPATCH_TOKEN` in the search worker | ZT4 | GitHub gives a Cloudflare Worker no short-lived sign-in | This repository, Actions only, expires yearly |
| `TURNSTILE_SECRET` in the beta worker | ZT4 | Turnstile offers only a stored key | Checks a visitor's token; can change nothing here |
| `MCP_REGISTRY_KEY` | ZT4 | The Registry proves a domain name with a key pair | `mcp-registry-publish` environment, master only |
| `SAFE_BROWSING_KEY`, `VT_API_KEY`, `PUSHOVER_TOKEN`, `PUSHOVER_KEY` | ZT4 | These services offer only stored keys | Look-ups and alerts; none can change the site |
| Bots push to master without a pull request or required checks | C6, C7 | A personal repository cannot exempt the Actions bot from required checks | Link requests are tested before the commit; the deploy tests everything before it publishes |

## Names

Names of commits, pull requests and issues, and release version numbers, follow the shared standards: https://github.com/dadatuputi/tools/blob/main/STANDARDS.md
