// Weekly look for links whose page is gone, over every served link outside .mil.
//
// check-domains.js sees a domain disappear; this sees a page disappear from a
// site that is still there. Only "404 Not Found" and "410 Gone", twice in a row,
// count. A login page, a refusal, a timeout or a server error says nothing about
// the page, and a .mil page may answer only on a government network.
//
// It also lists the public links the beta has marked down for a week or more
// (search_worker/src/status.js on the beta branch).
//
// It changes nothing: a person decides, since a site can also hide a page from
// GitHub's servers. Prints every answer as markdown, and writes both lists to
// /tmp/dead_pages.md for an issue.
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { cell, code } from './inert.js'
import { servedLinks } from './served-links.js'

const GONE = [404, 410]

const once = url => fetch(url, { headers: { 'user-agent': 'aflink-link-check (+https://aflink.us)' }, signal: AbortSignal.timeout(30_000) })
  .then(async res => { await res.body?.cancel(); return res.status }, e => e.cause?.code ?? e.name)

// The page's status, or the name of the error that kept it from answering
export async function pageStatus (url, { retryMs = 30_000 } = {}) {
  const status = await once(url)
  if (!GONE.includes(status)) return status
  await new Promise(resolve => setTimeout(resolve, retryMs))
  return once(url)
}

export async function checkPages (links, options) {
  const checked = await Promise.all(links.map(async link => ({ ...link, status: await pageStatus(link.url, options) })))
  return { checked, gone: checked.filter(({ status }) => GONE.includes(status)) }
}

export const inScope = ({ host }) => host.includes('.') && !host.endsWith('.mil')

const MARKS = 'https://aflink-beta.aswang.workers.dev/feedback/votes'
const DOWN_DAYS = 7

// The served links whose mark is "down" (not "reported", which only visitors
// say) and at least DOWN_DAYS old
export const longDown = (marked, links, now = Date.now()) => links
  .filter(({ contentId }) => marked[contentId]?.state === 'down' && now - marked[contentId].since >= DOWN_DAYS * 86_400_000)
  .map(link => ({ ...link, since: new Date(marked[link.contentId].since).toISOString().slice(0, 10) }))

export const issueBody = (gone, down = []) => [
  gone.length && 'The site answers, but says these pages do not exist (404 or 410, twice in a row):\n\n' +
    gone.map(l => `- ${code(l.title)}: ${code(l.url)}`).join('\n'),
  down.length && `These sites have not answered for ${DOWN_DAYS} days or more:\n\n` +
    down.map(l => `- ${code(l.title)}: ${code(l.url)}, down since ${l.since}`).join('\n'),
  'Open each one in a browser first, since a site can hide from an automatic check. If it is gone, correct (📝) or remove (🗑️) the link on the site.\n',
].filter(Boolean).join('\n\n')

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const links = servedLinks({ unofficial: true })
  const { checked, gone } = await checkPages(links.filter(inScope))
  console.log(`## Page check: ${gone.length} gone of ${checked.length} links outside .mil\n\n| Answer | Link | URL |\n|---|---|---|\n` +
    checked.map(l => `| ${l.status} | ${cell(l.title)} | ${cell(l.url)} |`).join('\n'))
  // The page check stands without the marks
  const marked = await fetch(MARKS, { signal: AbortSignal.timeout(30_000) })
    .then(res => { if (!res.ok) throw new Error(`HTTP ${res.status}`); return res.json() }).then(({ marked }) => marked ?? {})
    .catch(e => { console.log(`\nThe beta's marks could not be read: ${code(e.message)}`); return {} })
  const down = longDown(marked, links)
  console.log(`\n${down.length} down for ${DOWN_DAYS} days or more, of ${Object.keys(marked).length} marked`)
  if (gone.length || down.length) fs.writeFileSync('/tmp/dead_pages.md', issueBody(gone, down))
}
