// Address-bar autocomplete for aflink.us (OpenSearch suggestions).
//
// The browser asks this worker for suggestions while the user types in the
// address bar, then loads "aflink.us/?q=<suggestion>" when one is chosen. The
// suggestion is "<title>​ {CATEGORY}"; the page reads both halves back
// (src/includes/js/search.js) to pick the exact row and follow it.
//
// Because of that round trip this worker has to see the site the way the page
// does: same link list, same matching rules. Matching itself is imported from
// the page's own module so the two cannot drift; the list is assembled at
// build time by the same code as the site's (build-links.js) and bundled in.
// See search_worker/README.md before changing either.
import '../../src/includes/js/search-match.js'
import { handleSubmit, handleSubmission } from './submit.js'
import { createFeedback } from './feedback.js'
import { heartbeat } from './status.js'
import { createMcp } from './mcp.js'
import { chromeRow } from './chrome-row.js'
// Written by build-links.js before every deploy (wrangler's build command)
import bundledLinks from './links.generated.js'

const { parseQuery, prepareLink, matchPrepared, speller, UNOFFICIAL_CATEGORY } = globalThis.AflinkSearch

// Browsers show around ten suggestions; the rest is payload nobody reads.
const MAX_SUGGESTIONS = 20
// A longer term gets no suggestions
const MAX_TERM_LENGTH = 200
// Chrome's scale: without scores it shows three suggestions at most, and puts
// a visited page above them. Typed text scores 1300 and has to stay on top.
const TOP_RELEVANCE = 1250
// Zero-width space separating the title from the category in a suggestion
const HIDDEN_SPACE = '​'

// Flatten links.json into what the page effectively searches: every visible
// row, official categories first (page order), then the unofficial section.
function to_entries(linksData) {
  const official = (linksData.links || []).flatMap(category =>
    (category.links || [])
      // links.json keeps deleted links so the overrides page can show them;
      // the page hides them, so they must not be suggested either
      .filter(link => !link.isDeleted)
      .map(link => entry(link, category.category)))

  // Unofficial links are listed and searched on the page, so they belong in
  // suggestions too.
  const unofficial = (linksData.unofficial || [])
    .map(link => entry(link, UNOFFICIAL_CATEGORY))

  return official.concat(unofficial)
}

// The page also searches each link's summary and description, so a
// suggestion can come from them too; both ride along from links.json, as
// does milOnly, which the page searches as "mil only". `prepared` is the text
// matching reads, normalized once here rather than on every request.
function entry(link, cat) {
  const { title, link: url, contentId, summary = '', description = '', terms = '', tags = [], access, popular, unconfirmed } = link
  const milOnly = !!link.milOnly
  return { title, link: url, contentId, cat, summary, milOnly, tags, access, unconfirmed, prepared: prepareLink({ title, url, category: cat, summary, description, terms, milOnly, popular, unofficial: cat === UNOFFICIAL_CATEGORY }) }
}

// Same matching and order as the page: best score first, ties in page order.
// Like the page, a term that finds nothing is tried again in the spelling the
// links use.
function createSearch(links) {
  const fixSpelling = speller(links.map(link => link.prepared))
  return (term, max = MAX_SUGGESTIONS) => {
    // matchPrepared matches everything on no words, as an empty search box should
    if (!parseQuery(term).length) return { results: [], fixed: null }
    const results = match(links, term, max)
    const fixed = results.length ? null : fixSpelling(term)
    return { results: fixed ? match(links, fixed, max) : results, fixed }
  }
}

function match(links, term, max) {
  const words = parseQuery(term)
  const hits = []

  links.forEach((link, i) => {
    const { matched, score } = matchPrepared(link.prepared, words)
    if (matched) hits.push({ link, score, i })
  })

  hits.sort((a, b) => b.score - a.score || a.i - b.i)
  return hits.slice(0, max).map(h => h.link)
}

async function handleRequest(request, env, { search, handleMcp, handleFeedback }) {
  try {
    const { pathname } = new URL(request.url);

    // Portal link submissions from getlinks.js; see submit.js
    if (pathname === "/submit") {
      return await handleSubmit(request, env);
    }
    if (pathname.startsWith("/submission/")) {
      return await handleSubmission(request, env, pathname.slice("/submission/".length));
    }

    // Public, read-only MCP server over the same links and matching; see mcp.js
    if (pathname === "/mcp") {
      // The beta's own site has the list of MCP servers at this address: a browser gets that page
      if (env.ASSETS && request.method === "GET" && (request.headers.get("accept") || "").includes("text/html")) return env.ASSETS.fetch(request);
      return await handleMcp(request);
    }

    // What visitors send from the site itself; see feedback.js
    if (pathname.startsWith("/feedback/")) {
      return await handleFeedback(request, env, pathname.slice("/feedback/".length));
    }

    if (pathname.startsWith("/search")) {

      // Everything after "/search/" is the search term; it is kept whole so a
      // query containing a slash is not silently truncated
      const raw = pathname.startsWith("/search/") ? pathname.slice("/search/".length) : "";
      if (!raw) {
        return new Response("Missing search term", { status: 400 });
      }
      let term;
      try {
        term = decodeURIComponent(raw);
      } catch (e) {
        return new Response("Malformed search term", { status: 400 });
      }

      const { results, fixed } = term.length > MAX_TERM_LENGTH ? { results: [], fixed: null } : search(term)

      // Compose suggestions with a hidden space for the page javascript to parse
      let suggestions = results.map(result => `${result.title}${HIDDEN_SPACE} {${result.cat}}`)
      const words = parseQuery(fixed || term)
      const forChrome = {
        "google:suggestrelevance": results.map((_, i) => TOP_RELEVANCE - i),
        "google:suggestdetail": results.map(result => chromeRow(result, words)),
      }
      // The term goes back exactly as sent: Chrome drops a response whose echo differs.
      // The two empty lists are descriptions and URLs.
      return new Response(JSON.stringify([term, suggestions, [], [], forChrome]), {
        status: 200,
        headers: {
          "content-type": "application/json;charset=UTF-8",
        },
      });
    } else {
      return new Response("", {
        status: 404
      });
    }
  } catch(e) {
    console.error(e)
    return new Response("Internal error", { status: 500 })
  }
}

// A worker over a given links.json-shaped list; tests build their own
export function createWorker(linksData) {
  const entries = to_entries(linksData)
  const search = createSearch(entries)
  const handleMcp = createMcp({ search })
  const handleFeedback = createFeedback(entries)
  return {
    async fetch(request, env) {
      return handleRequest(request, env, { search, handleMcp, handleFeedback });
    },
    // The beta's heartbeat: whatever is due, see status.js
    async scheduled(event, env, ctx) {
      if (env.DB) ctx.waitUntil(heartbeat(env, entries));
    },
  };
}

export default createWorker(bundledLinks);
