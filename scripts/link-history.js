// The titles and categories the site has given its links, now or in any commit
// since, and the click counts that match one. Anyone can send Google Analytics
// a made-up click, so nothing else from there is published.
import { execFileSync } from 'node:child_process'
import { hasContactInfo } from '../search_worker/src/contact-info.js'
import { milOnlyMarker } from './assemble-links.js'

// Google Analytics cuts a value to 100 characters
const sent = text => text.slice(0, 100).trim()
const key = (title, category) => JSON.stringify([sent(title), sent(category)])

// Links by category, whichever file they come from; overrides only rename
const READERS = {
  'links_af.json': data => Object.entries(data.afpCategorizedLinksDto.links),
  'links_other.json': data => Object.entries(data),
  'links_unofficial.json': data => Object.entries(data),
  'links_override.json': data => [[null, data.map(o => ({ contentId: o.match, title: o.title }))]],
}

// Every version of the link files as [name, data]; needs the full git history
export function linkVersions() {
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  return Object.keys(READERS).flatMap(name => {
    const file = `src/links/${name}`
    return git('log', '--format=%H', '--', file).trim().split('\n').filter(Boolean)
      .map(commit => git('show', `${commit}:${file}`)).filter(text => text.trim())   // one was committed empty
      .map(text => [name, JSON.parse(text)])
  })
}

// The [title, category] pairs a link has had. Its id ties a new title to the
// category it had before, and the other way round.
export function linkNames(versions) {
  const links = new Map()
  for (const [name, data] of versions) {
    for (const [category, items] of READERS[name](data)) {
      for (const { contentId, title } of items) {
        const id = contentId ?? title
        if (!links.has(id)) links.set(id, { titles: new Set(), categories: new Set() })
        const link = links.get(id)
        if (category) link.categories.add(category)
        // The page takes ".mil only" out of a title it shows
        if (title && !hasContactInfo(title)) link.titles.add(title).add(milOnlyMarker(title).title)
      }
    }
  }
  return new Set([...links.values()].flatMap(({ titles, categories }) =>
    [...titles].flatMap(title => [...categories].map(category => key(title, category)))))
}

// Clicks per link and per category, most first, from rows of { title, category, clicks }
export function countClicks(rows, names) {
  const links = new Map(), categories = new Map()
  const count = (map, of, name, clicks) => map.set(of, { ...name, clicks: (map.get(of)?.clicks ?? 0) + clicks })
  for (const { clicks, ...row } of rows) {
    const title = sent(row.title), category = sent(row.category)
    if (!names.has(key(title, category))) continue
    count(links, key(title, category), { title, category }, clicks)
    count(categories, category, { category }, clicks)
  }
  const ranked = map => [...map.values()].sort((a, b) => b.clicks - a.clicks)
  return { topLinks: ranked(links), categories: ranked(categories) }
}
