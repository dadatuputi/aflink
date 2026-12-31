# Search worker

Cloudflare Worker behind the address-bar autocomplete (OpenSearch suggestions)
for [aflink.us](https://aflink.us), and aflink's public, read-only
[MCP server](#mcp-server-post-mcp). Deployed as `aflink-autocomplete` and
served at `https://api.aflink.us`; the site points at it through `suggestedURL` in [`updater.js`](../updater.js), which the
browser discovers via [`osdd.xml`](../src/osdd.xml.pug).

## How a suggestion round trips

1. The browser calls `GET /search/{searchTerms}` while the user types.
2. The worker answers `["<term>", ["<title>​ {CATEGORY}", ...], [], [], {...}]`:
   each suggestion is the title, a zero-width space, then the category. The last
   part scores them for Chrome (`google:suggestrelevance`), which otherwise
   shows three at most and counts a repeated past search as one of them, and
   lays each one out (`google:suggestdetail`, see
   [`src/chrome-row.js`](src/chrome-row.js)) with the typed words in bold and
   the category apart from the title. Firefox ignores both.
3. Picking one loads `aflink.us/?q=<that whole string>`.
4. The page ([`src/includes/js/search.js`](../src/includes/js/search.js)) sees
   the zero-width space, searches on the title, finds the row whose title *and*
   category match the suggestion, and follows it.

So a suggestion is only useful if the page can find the same link. **Anything
the worker offers that the page hides, or matches differently, is a dead
suggestion** — the user picks it and lands somewhere else, or nowhere.

## Staying in sync with the site

Two things keep the two ends together, and both are load-bearing:

- **Matching rules** live in
  [`src/includes/js/search-match.js`](../src/includes/js/search-match.js).
  The page inlines that file; this worker imports it. There is one
  implementation, so normalization, multi-word matching, title/URL/category
  matching and the ranking score cannot drift. Change matching there and both
  ends move together. While searching, the page lists its rows in score
  order, ties in page order, which is the order this worker suggests them in.
- **The link list** is assembled from `src/links/` by
  [`scripts/assemble-links.js`](../scripts/assemble-links.js), which both
  builds run: `updater.js` for the site and its `links.json`, and
  [`build-links.js`](build-links.js) for this worker, which bundles the result
  in the `links.json` shape. The worker rebuilds what the page displays from
  it: official categories in page order (skipping `isDeleted` links, which the
  page hides), then the `unofficial` list.

`npm test` in the repo root covers both — including checks that the
`links.json` the site build actually produces is what the worker reads, and
that the worker's bundle holds the same links.

## Deploys

Cloudflare Workers Builds deploys the worker on every push to `master` that
touches one of its watch paths. It runs `npm ci` in the repo root, which
installs the wrangler locked in `package-lock.json` (this directory is an npm
workspace), then `cd search_worker && npx wrangler deploy`. Wrangler first runs the build command in
[`wrangler.jsonc`](wrangler.jsonc), `node build-links.js`, which writes
`src/links.generated.js` (gitignored) from that commit's `src/links/`. So the
deployed worker carries exactly the links the commit lists: nothing is
fetched at request time and nothing is cached.

`worker_deploy_check.yml` looks at the last deploy once a day and sends a
Pushover alert while it is a failed one.

That only works if a link-only change triggers a build, so the watch paths
(Workers & Pages → aflink-autocomplete → Settings → Build) must cover
everything the worker is built from:

```
search_worker/*
src/links/*
src/includes/js/search-match.js
scripts/assemble-links.js
scripts/link-status.js
src/mcp_servers.json
src/includes/js/scrub.js
package-lock.json
```

`package-lock.json` pins the MCP SDK, which is bundled into the worker. A new
file the worker or `build-links.js` imports goes on that list too.
Retirement is by date (`scripts/link-status.js`), so a link that retires
without any commit leaves the worker at the next link change; the weekly link
health commit bounds that to a week.

### Changes that need the worker updated

| Change on the site | What the worker needs |
| --- | --- |
| How search matches or ranks (normalizing, word splitting, what fields count, `score`) | Nothing, if the change is made in `search-match.js`; the worker imports it |
| How often each link is opened (`src/analytics.json`, pulled nightly) | Nothing. It only breaks ties between close matches, so its file is left out of the watch paths and the worker picks it up with its next build |
| A new field or source of links (another section, another JSON file) | Add it in `assemble-links.js` (both builds pick it up); `publishedLinks()`, `build-links.js`'s `slim()` and `to_entries()` must carry it, and a new file needs a watch path |
| A link becoming hidden on the page (a new flag like `isDeleted`) | `to_entries()` must filter it out too |
| Renaming or restructuring `links.json` | `to_entries()` reads the new shape |
| How the page resolves a chosen suggestion (`?q=` parsing) | The suggestion format here has to match it |

## MCP server (`POST /mcp`)

The same worker is a [Model Context Protocol](https://modelcontextprotocol.io)
server, so an AI agent can look up an Air Force or DoD site the way a person
does on aflink.us. It is listed in the
[MCP Registry](https://registry.modelcontextprotocol.io) as
`us.aflink/search`. The Registry verifies that name against the aflink.us
domain itself (see below), and the endpoint is on the same domain, so the
listing, the site and the server are visibly one publisher.

- **Endpoint:** `https://api.aflink.us/mcp` (`api.aflink.us` is a Cloudflare
  custom domain on this worker, declared in [`wrangler.jsonc`](wrangler.jsonc),
  that also serves the suggestions and submissions),
  Streamable HTTP transport (MCP spec 2026-07-28; clients of 2025-11-25,
  2025-06-18 and 2025-03-26 are also accepted).
- **Two tools.** `search_mcp_servers` searches the MCP servers listed on
  aflink.us/mcp-servers ([`src/mcp_servers.json`](../src/mcp_servers.json)).
  **`search_links`** takes a `query` (and an optional `limit`, 1–50,
  default 10) and returns matching links with title, URL, category and
  summary, title matches first. Links in the `UNOFFICIAL` category come back
  with `official: false`, and links marked as opening only from a government
  network with `milOnly: true`.
- **Read-only:** the tool searches the link list bundled into the worker,
  the same list aflink.us publishes as `links.json`, and nothing else. It
  cannot add, change or request links; that still goes through the issue
  forms and their review.
- **No authentication:** it serves only what `https://aflink.us/links.json`
  already publishes. No login, no API key, no cookies, and the worker stores
  nothing about the caller.
- **Same answers as the site:** it uses the list and ranking the suggestions
  use (`to_entries()` and `search()` in [`src/index.js`](src/index.js)) and the
  page's own matching rules in
  [`search-match.js`](../src/includes/js/search-match.js), so the parity rules
  above cover it too.

The code is [`src/mcp.js`](src/mcp.js), and the protocol itself is the official
[TypeScript SDK](https://ts.sdk.modelcontextprotocol.io/v2/)'s
`createMcpHandler`, which answers both protocol eras from one server
definition. It is stateless: each POST gets one answer (JSON for 2026-07-28, a
one-message event stream for earlier versions), no session is kept, and
`GET /mcp` is `405` because the server never sends anything unprompted. Any
web origin may call it (CORS `*`), since there is nothing private to protect;
an `Origin` that is not an `http(s)` origin is refused, as the transport spec
asks. [`test/mcp-server.test.js`](../test/mcp-server.test.js) covers both eras,
the tool, `server.json` and the server card.

**Discovery.** Besides the Registry listing, the server can be found from
the domain itself, as the MCP Server Cards extension
([SEP-2127](https://modelcontextprotocol.io/seps/2127-mcp-server-cards))
describes. [`src/.well-known/ai-catalog.json`](../src/.well-known/) is served
at `https://aflink.us/.well-known/ai-catalog.json` and holds the server card
inline: the name, version, description, endpoint and protocol versions. It does
not list tools, which clients still get from `tools/list`. A test checks that it
agrees with `server.json`.

To try it:

```sh
claude mcp add --transport http aflink https://api.aflink.us/mcp
# or, with the MCP Inspector
npx @modelcontextprotocol/inspector   # transport "Streamable HTTP", the URL above
```

### Publishing to the MCP Registry

[`server.json`](../server.json) in the repository root is the Registry entry.
[`.github/workflows/mcp_publish.yml`](../.github/workflows/mcp_publish.yml)
publishes it, run by hand from the Actions tab:

1. Merge the change to `master`. Cloudflare Workers Builds deploys the worker
   on every push to `master` that touches `search_worker/`, and GitHub Pages
   rebuilds the site; wait for both.
2. Run **Publish MCP server**. It runs the MCP tests, checks that
   `https://api.aflink.us/mcp` answers `server/discover` as `us.aflink/search` at
   the version in `server.json` and that aflink.us serves the public key, then
   logs in and publishes.

**How the Registry knows aflink.us is ours.** The `us.aflink/*` namespace is
proven over HTTP: [`src/.well-known/mcp-registry-auth`](../src/.well-known/)
holds an Ed25519 public key (`v=MCPv1; k=ed25519; p=…`), served at
`https://aflink.us/.well-known/mcp-registry-auth`, and the workflow signs its
login with the matching private key. The Pages upload skips
dot-folders by default, so `build.yml` uploads hidden files; a test checks it. The private key is the
`MCP_REGISTRY_KEY` secret of the `mcp-registry-publish` environment, limited
to `master`, because it can publish anything under `us.aflink/*`. To rotate
it, generate a new pair, replace the file and the secret, and let Pages
rebuild before publishing.

**The custom domain.** `api.aflink.us` was attached once in the dashboard:
adding a domain needs zone permission the Workers Builds token does not have,
while a deploy that leaves an existing domain as it is needs none.
`wrangler.jsonc` lists it so deploys keep it. The
workers.dev address stays on too: a browser that added aflink as a search
engine before November 2026 still asks it for suggestions. Firefox keeps the
first suggestion address it saved even after it re-reads `osdd.xml`, so no
change on our side moves it. Preview URLs are off.

For a new listing, bump `version` in `server.json`, `SERVER_VERSION` in
`src/mcp.js` and `version` in `src/.well-known/ai-catalog.json` together (a test
checks they agree), merge, let the worker
build finish, and run the workflow again. The Registry refuses a version it already has.

## The beta

`wrangler.beta.jsonc` deploys the beta site and this worker together as
`aflink-beta`, at https://beta.aflink.us and at its first address,
https://aflink-beta.aswang.workers.dev. Its own Workers
Builds trigger builds it on every push to the beta branch: `npm run beta:release`
writes the site to `_beta/`, then wrangler uploads both. A beta build
(`AFLINK_BETA=1`) differs from the site in five ways: it also lists
`src/links/links_proposed.json`, it is hidden from search engines, it sends
nothing to Google Analytics, and it has the features below. It also shows the
redesign in `src/designs/` at `/`, with today's look at `/old/`.

Three newer browser features are on in the beta:

- **One cached homepage.** `_headers` (written by `updater.js`) sends
  `No-Vary-Search` for `/`, so a browser keeps one copy whatever is searched.
  GitHub Pages can't send it: aflink.us needs a Cloudflare response header rule
  for `/` with the same value.
- **Trusted Types**, in the pages' security policy (`scripts/csp.js`).
- **WebMCP** (`src/designs/webmcp.js`): an assistant in Chrome can search the
  page. Chrome runs it as a trial, so `beta:release` in `package.json` carries a
  `WEBMCP_TOKEN` for the beta's address. The token is public and ends with the
  trial on 24 May 2027; aflink.us needs its own
  ([register](https://developer.chrome.com/origintrials/#/register_trial/4163014905550602241)).
  On any other address, `chrome://flags/#enable-webmcp-testing` turns it on in
  your own Chrome.

[`src/feedback.js`](src/feedback.js) takes what visitors send. Nothing in it
changes the site by itself.

| Sent to | Holds | Kept in |
| --- | --- | --- |
| `/feedback/suggest` | links to add, correct or remove; needs Turnstile | D1 database `aflink-beta` ([table](migrations/0001_suggestions.sql)), until handled |
| `/feedback/comment` | a thumb up or down on the site itself, which needs Turnstile; then what it is about and a note of up to 1,000 characters, each sent by itself and added to the same row | D1 (tables [0004](migrations/0004_comments.sql), [0005](migrations/0005_comment_thumbs.sql)): the day, the page it was sent from, whether the homepage asked for it ([0008](migrations/0008_comment_asked.sql)), the thumb, the categories, the text and the kind of network, kept until a person deletes it. Read with `SELECT * FROM comments ORDER BY id DESC` |
| `/feedback/report` | links reported broken, from the earlier look at `/old/` | Analytics Engine dataset `aflink_beta`, which deletes after three months |
| `/feedback/signals` | how a visit's searching went, with scrubbed search text | the same dataset |
| `/feedback/opened` | on a link marked down: whether it opened for this visitor; needs Turnstile or the pass | nothing of the visitor: it moves the link's row in D1 ([table](migrations/0006_link_status.sql)) |
| `/feedback/vote` | a star for an MCP server, a report that it is not working, or how a link went (opened at home, .mil only, down, CAC refused, moved); needs Turnstile once, then the two-hour pass that vote answered with | D1 ([table](migrations/0002_votes.sql)): subject, kind and day; for a link also where the visitor said they were, and whether their network is the DoD's, a cloud browser the DoD uses, or another. Never the address |

`GET /feedback/votes` gives `/mcp-servers` each server's stars, its reports
from the last seven days, and its last check, and gives the homepage each
link's reports (how long each kind counts is `DAYS` in [`src/votes.js`](src/votes.js)), and the links marked down. The check runs daily
([`src/votes.js`](src/votes.js)): it asks each hosted
server to start a session and list its tools.

[`src/status.js`](src/status.js) marks a link down by itself. A "Site is down" report only starts a check;
three failed checks five minutes apart (no answer below 500 and no open port) mark a public link "Seems down", two good ones clear it, and a site
we cannot check (.mil only, or one we have never reached) gets "Reported down" from enough reports, for a day.
The worker's one cron trigger is its heartbeat, every five minutes: it runs the checks that are due, asks a
few public links whether they answer, and once a day hands a beat to the MCP check. The numbers are the
`vars` in [`wrangler.beta.jsonc`](wrangler.beta.jsonc). Read the marks with
`SELECT * FROM link_status WHERE state != 'up'`.

The beta's Workers Builds deploy command applies any new migration before it deploys
(`npx wrangler d1 migrations apply aflink-beta --remote -c wrangler.beta.jsonc`), so a migration file
only has to be pushed.

The dataset's rows are told apart by `blob1`:

| `blob1` | Other columns |
| --- | --- |
| `report` | `blob2` content id |
| `visit` | `blob2` categories scrolled to, `blob3` its searches as JSON (`q` is null if the text was withheld, `n` is the number of results), `double1` searches, `double2` clicked (1 or 0), `double3` position of the link clicked, `double4` seconds to the click, `double5` percent scrolled, `double6` searches that found nothing, `blob4` content id of the link clicked |

Visits with a search that found nothing, through the
[SQL API](https://developers.cloudflare.com/analytics/analytics-engine/sql-api/)
(rows can take several minutes to appear, and busy periods are sampled, so read
it for patterns, not totals):

```sql
SELECT timestamp, blob3 FROM aflink_beta WHERE blob1 = 'visit' AND double6 > 0 ORDER BY timestamp DESC LIMIT 200
```

Suggestions waiting for review (`closer_look` marks a site outside .mil and
.gov):

```sh
npx wrangler d1 execute aflink-beta --remote -c wrangler.beta.jsonc --command "SELECT * FROM suggestions WHERE status = 'new'"
```

Delete each one once it is handled, since a note can hold anything a visitor
typed:

```sh
npx wrangler d1 execute aflink-beta --remote -c wrangler.beta.jsonc --command "DELETE FROM suggestions WHERE id = 1"
```

`npm run beta:serve` in the repo root runs all of it locally on :8787.

## Development

```sh
npm ci               # in the repo root; installs the locked wrangler too
npm run dev          # in this directory; serves the worker on :8787
npm run check        # bundles the worker without deploying it, as CI does
npm run deploy       # wrangler deploy (by hand; normally Workers Builds deploys on push to master)
```

A development build of the site (`npm run dev:build` in the repo root) points
its suggestions at `localhost:8787`, so the two can be exercised together.
`npm run dev` bundles the links from your working copy of `src/links/`, so a
local edit shows up when the worker restarts. `npm test` in the repo root
bundles them too (its `pretest` step).

## Logs

Workers Logs keeps the worker's own error messages. Invocation logs are off and
the worker never logs a search term, because `/search/<term>` carries it in the
URL.

## Portal link submissions (`POST /submit`)

The same worker receives link lists from [`getlinks.js`](../getlinks.js), run
in the browser console on any AF Portal page: the script fetches every list
the portal has and sends them together as `{ pages: [{ source,
afpCategorizedLinksDto }] }`. The worker starts the Portal Sync workflow
([`.github/workflows/portal_sync.yml`](../.github/workflows/portal_sync.yml)),
which merges the lists on the `portal-sync` branch and opens or updates one
pull request. Nothing reaches the site until that PR is merged.

The endpoint is public, so [`src/submit.js`](src/submit.js) is strict:

- Browser origin must be the AF Portal.
- Every page's `source` must be one of `KNOWN_SOURCES`, each at most once; a
  new portal list is added there and to `PAGES` in `getlinks.js`.
- Only `title`, `link`, `contentId` and a few known fields are kept, each
  checked for shape and length; the whole payload is capped at 512 KB. A link
  with an unusable title or URL, or contact details in its title, is left out
  and named in the reply.
- At most 5 a minute per Cloudflare location, across all senders (the
  `SUBMISSIONS` rate limiting binding), and 40 a day, counted in `LINKS`; an
  identical payload within 15 minutes is acknowledged but not re-sent.
- The packed payload is kept in KV for a day and served at
  `GET /submission/<id>`; the workflow receives only the id, because
  `workflow_dispatch` inputs are capped at 64 KB and the lists with their
  descriptions are larger.
- On the workflow side, `scripts/af-guard.js` fails the run (and opens an
  issue) if a submission would move an existing link to a non-official domain,
  or add a new link there under an existing link's title.

It needs one secret, set with `wrangler secret put GITHUB_DISPATCH_TOKEN`: a
fine-grained GitHub token for the aflink repository only, with **Actions:
read and write** and nothing else. It can start, stop, approve and delete
workflow runs, but not push code. Give it an expiry and rotate it. The charter
asks for short-lived credentials (ZT4). A GitHub App would still leave a private
key here, and having the workflow poll for submissions would need a schedule and
its own record of what it had handled, so one narrow token is kept (C1). Without the secret
the endpoint answers 503 and `getlinks.js` falls back to the compressed-data
box for the Update AF Links issue form.
