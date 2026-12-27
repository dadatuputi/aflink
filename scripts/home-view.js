// What the redesigned homepages show: links in 12 groups instead of the
// portal's 30 categories, names split into acronym and expansion, and the
// common tasks. updater.js hands the result to src/designs/*.pug.

export const VIEWS = [
  { id: 'dod-wide', name: 'DoD-wide' },
  { id: 'guard-reserve', name: 'Guard & Reserve' },
  { id: 'civilian', name: 'Civilian' },
  { id: 'space-force', name: 'Space Force' },
  { id: 'open', name: 'No CAC' },
  { id: 'new', name: 'New' },
]
export const ACCESS = {
  open: { word: 'No CAC', sign: 'CAC optional', long: 'Opens without a CAC, as far as we know. It may ask for a username, and may take a CAC too.' },
  cac: { word: 'CAC', long: 'Needs a CAC or another government login.' },
  mil: { word: '.mil only', sign: 'Government network only', long: 'Marked .mil only: it may open only on a government network.' },
}

const plain = text => String(text ?? '').replace(/\*\*|\u200b/g, '').trim()
const hostOf = url => { try { return new URL(url).host.replace(/^www\./, '') } catch { return '' } }
const lower = text => text.toLowerCase()

// Ordinary words in capitals, which head no entry
const NOT_HEADS = new Set(['AF', 'DAF', 'DoD', 'USAF', 'US', 'HQ', 'ID', 'A1', 'OPM', 'AFI', 'AFH', 'Tri-Service', 'Space-A', 'Education/Training', 'Deployment-Related'])
const capitals = word => (word.match(/[A-Z]/g) || []).length
const isHead = word => !NOT_HEADS.has(word) && (capitals(word) >= 2 || /^(my|mil|e)[A-Z]/.test(word))

// Whether the acronym's letters appear in the name, in order
function spells (acronym, name) {
  const letters = lower(acronym).replace(/[^a-z]/g, '')
  if (!letters || letters[0] !== lower(name).replace(/^the /, '')[0]) return false
  let i = 0
  for (const c of lower(name)) if (c === letters[i]) i++
  return i === letters.length
}

// "DTS (Defense Travel System)" and "Defense Travel System (DTS)" both become
// { head: 'DTS', rest: 'Defense Travel System' }
export function nameParts (title) {
  let m = /^(\S{2,12}) +\((.+?)\)(.*)$/.exec(title)
  if (m && isHead(m[1]) && !m[2].includes('(') && (/ /.test(m[2]) || !isHead(m[2]))) return { head: m[1], rest: m[2] + m[3].trimEnd() }
  m = /^(.+) \(([A-Za-z&/-]{2,10})\)$/.exec(title)
  if (m && capitals(m[2]) >= 2 && !/[(]| - /.test(m[1]) && !isHead(m[1].split(' ')[0]) && spells(m[2], m[1])) return { head: m[2], rest: m[1] }
  m = /^(\S{2,12}) [-|] (.+)$/.exec(title)
  if (m && isHead(m[1])) return { head: m[1], rest: m[2].startsWith(m[1] + ' ') ? m[2].slice(m[1].length + 1) : m[2] }
  m = /^(\S+)(.*)$/.exec(title)
  if (m && isHead(m[1])) return { head: m[1], rest: m[2].trim() }
  return { head: '', rest: title }
}
const printed = link => `${link.head} ${link.rest}`.trim()
const sortKey = link => lower(printed(link)).replace(/^the (new )?/, '')
const byName = (a, b) => sortKey(a).localeCompare(sortKey(b), 'en', { numeric: true })
const byClicks = (a, b) => b.clicks - a.clicks || byName(a, b)

function viewLink (link, category, official) {
  const title = plain(link.title)
  const access = link.milOnly ? 'mil' : link.access === 'open' ? 'open' : link.access === 'government' ? 'cac' : ''
  const views = [...(link.tags || []), ...(access === 'open' ? ['open'] : []), ...(link.isNew ? ['new'] : [])]
  return {
    ...nameParts(title),
    id: link.contentId, title, category, official, access, views,
    url: link.link,
    host: hostOf(link.link),
    summary: plain(link.summary),
    description: plain(link.description) || plain(link.summary),
    terms: link.terms || '',
    meta: link.detailMeta,
    note: link.statusNote || '',
    dropped: false,
    dead: !!link.isDead,
    unconfirmed: !!link.unconfirmed,
    clicks: link.clicks || 0,
    popular: link.popular || 0,
    correction: link.correction,
    deletion: link.deletion,
  }
}

// categories: [{ category, links }], unofficial: [link], both as updater.js has them
export function buildHome ({ categories, unofficial, groups, tasks }) {
  const listed = [
    ...categories.flatMap(c => c.links.filter(l => !l.isDeleted).map(l => viewLink(l, c.category, true))),
    ...unofficial.filter(l => !l.isDeleted).map(l => viewLink(l, 'Unofficial', false)),
  ]

  // Links with one name show their address, and its path where the site is the same too
  for (const same of Map.groupBy(listed, l => lower(printed(l))).values()) {
    if (same.length < 2) continue
    for (const link of same) {
      // Of two with one name, the row says which the portal no longer lists
      link.dropped = /^Removed from/.test(link.note)
      const sameSite = same.some(other => other !== link && other.host === link.host)
      link.where = (sameSite ? link.host + new URL(link.url).pathname.replace(/\/$/, '') : link.host) + (link.dropped ? ', dropped by the portal' : '')
    }
  }

  // A category nobody has placed yet gets a group of its own
  const placed = new Set(groups.flatMap(g => g.categories))
  const extra = [...new Set(listed.map(l => l.category))].filter(c => !placed.has(c))
  if (extra.length) console.log(`Not in src/designs/groups.json: ${extra.join(', ')}`)
  const all = [...groups, ...extra.map(c => ({ id: lower(c).replace(/[^a-z]+/g, '-'), name: c, categories: [c] }))]
  // Community links come without a subject, so groups.json names theirs
  const placedIn = new Map(groups.flatMap(g => (g.links || []).map(link => [link, g.id])))
  const shown = all.map(({ id, name, categories: names }) => {
    const links = listed.filter(l => placedIn.has(l.id) ? placedIn.get(l.id) === id : names.includes(l.category)).sort(byName)
    for (const link of links) link.group = name
    return { id, name, links }
  }).filter(g => g.links.length)

  const byId = new Map(listed.map(l => [l.id, l]))
  const parts = tasks.map(({ part, tasks: list }) => ({
    part,
    id: lower(part).replace(/[^a-z]+/g, '-'),
    tasks: list.map(task => {
      const gone = task.links.filter(l => !byId.has(l.id))
      if (gone.length) console.log(`Task "${task.task}": no longer listed: ${gone.map(l => l.name).join(', ')}`)
      return { ...task, id: lower(task.task).replace(/[^a-z]+/g, '-'), links: task.links.filter(l => byId.has(l.id)).map(l => ({ ...byId.get(l.id), name: l.name, about: l.about })) }
    }).filter(task => task.links.length),
  }))

  // The name a task gives a link, or its acronym, for lists with no room for the title
  const named = new Map(tasks.flatMap(part => part.tasks.flatMap(task => task.links.map(l => [l.id, l.name]))))
  for (const link of listed) link.short = named.get(link.id) || link.head || link.title

  const seen = new Set()
  return {
    links: listed,
    groups: shown,
    parts,
    most: listed.filter(l => l.official && l.clicks).sort(byClicks).filter(l => !seen.has(l.short) && seen.add(l.short)).slice(0, 7),
    fresh: listed.filter(l => l.views.includes('new')).sort(byName),
    views: VIEWS.map(v => ({ ...v, count: listed.filter(l => l.views.includes(v.id)).length })),
  }
}
