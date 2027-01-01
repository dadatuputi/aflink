// What changed on the list, from the git history of src/links/: links the
// portal or the community added, changed or removed, and the corrections
// aflink made. Needs the full history. For the /changes page, its feed and the
// "New" filter.
import { execFileSync } from 'node:child_process'
import { hasContactInfo } from '../search_worker/src/contact-info.js'
import { milOnlyMarker } from './assemble-links.js'
import { absoluteUrl } from './link-status.js'

const FILES = {
  'links_af.json': { source: 'AF Portal', read: data => Object.values(data.afpCategorizedLinksDto.links).flat() },
  'links_other.json': { source: 'Community', read: data => Object.values(data).flat() },
  'links_unofficial.json': { source: 'Unofficial', read: data => Object.values(data).flat() },
}

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })

// Every version of one link file, oldest first, as { date, links }
function versions (name, read) {
  const file = `src/links/${name}`
  return git('log', '--reverse', '--format=%H %as', '--', file).trim().split('\n').filter(Boolean).flatMap(line => {
    const [commit, date] = line.split(' ')
    try {
      return [{ date, links: read(JSON.parse(git('show', `${commit}:${file}`))) }]
    } catch {
      return []   // committed empty or broken once
    }
  })
}

const named = link => milOnlyMarker(link.title).title

// The events between consecutive versions of one source
export function compare (source, history) {
  const events = []
  let before = null
  for (const { date, links } of history) {
    const now = new Map(links.filter(l => l.contentId && l.title && l.link && !hasContactInfo(l.title)).map(l => [l.contentId, l]))
    if (before) {
      const add = (kind, link, extra) => events.push({ date, source, kind, id: link.contentId, title: named(link), url: absoluteUrl(link.link), ...extra })
      for (const [id, link] of now) {
        const old = before.get(id)
        if (!old) add('added', link)
        else {
          if (named(old) !== named(link) || old.link !== link.link) add('changed', link, { oldTitle: named(old), oldUrl: absoluteUrl(old.link) })
          if (link.deprecatedSince && !old.deprecatedSince) add('dropped', link)
        }
      }
      for (const [id, link] of before) if (!now.has(id)) add('removed', link)
    }
    before = now
  }
  return events
}

// Every event since `since` (YYYY-MM-DD), newest first. overrideEvents come
// from assembleLinks. listed holds the titles on the list now: the portal
// sometimes gives a link a new id, which is no removal.
export function changeLog (overrideEvents, { since, listed = new Set() }) {
  const corrections = overrideEvents.map(e => ({
    date: new Date(e.timestamp * 1000).toISOString().slice(0, 10),
    source: 'Correction',
    kind: e.isDeleted ? 'removed' : 'changed',
    id: e.contentId,
    title: e.isDeleted ? e.beforeTitle : e.afterTitle,
    url: absoluteUrl(e.isDeleted ? e.beforeLink : e.afterLink),
    oldTitle: e.beforeTitle,
    oldUrl: absoluteUrl(e.beforeLink),
  }))
  return Object.entries(FILES)
    .flatMap(([name, { source, read }]) => compare(source, versions(name, read)))
    .filter(e => e.kind !== 'removed' || !listed.has(e.title))
    .concat(corrections)
    .filter(e => e.date >= since)
    .sort((a, b) => a.date < b.date ? 1 : a.date > b.date ? -1 : 0)
}

// Events in one block per day, source and kind
export function groupChanges (events) {
  const groups = new Map()
  for (const event of events) {
    const key = `${event.date} ${event.source} ${event.kind}`
    if (!groups.has(key)) groups.set(key, { date: event.date, source: event.source, kind: event.kind, events: [] })
    groups.get(key).events.push(event)
  }
  return [...groups.values()]
}
