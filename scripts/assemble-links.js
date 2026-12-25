// The link list the site shows, assembled from the files in src/links/:
// portal links with overrides applied, community OTHER links, the unofficial
// section, retirement by link health, and the hand-written descriptions.
//
// Two builds run this, and both must get the same answer:
//   * updater.js, which renders the site and writes links.json
//   * search_worker/build-links.js, which bundles the list into the
//     autocomplete / MCP worker when Cloudflare Workers Builds deploys it
// so a change to how the list is assembled is made here and nowhere else.
//
// No dependencies beyond scripts/link-status.js: the worker build runs it
// without the site's node_modules. Dates the page displays are formatted by
// the caller's formatDay, since only the site needs them pretty.
import fs from 'node:fs'
import path from 'node:path'
import { hostOf, linkStatus } from './link-status.js'

// The raw link files, parsed. Missing optional files read as empty. A beta
// build also lists the links in links_proposed.json.
export function readLinkFiles(linksDir, { beta = !!process.env.AFLINK_BETA } = {}) {
    const read = name => JSON.parse(fs.readFileSync(path.resolve(linksDir, name)))
    const exists = name => fs.existsSync(path.resolve(linksDir, name))
    return {
        af: read('links_af.json'),
        other: read('links_other.json'),
        overrides: read('links_override.json'),
        unofficial: read('links_unofficial.json'),
        descriptions: read('links_descriptions.json'),
        health: exists('link_health.json') ? read('link_health.json') : {},
        notes: exists('links_notes.json') ? read('links_notes.json') : {},
        usage: usage(path.resolve(linksDir, '../analytics.json')),
        proposed: beta && exists('links_proposed.json') ? read('links_proposed.json') : {},
    }
}

// Clicks by title over the past year, from the nightly pull
function usage(file) {
    const clicks = {}
    if (!fs.existsSync(file)) return clicks
    const { topLinks = [] } = JSON.parse(fs.readFileSync(file)).ranges?.['365'] ?? {}
    for (const { title, clicks: n } of topLinks) clicks[title] = (clicks[title] ?? 0) + n
    return clicks
}

const byTitle = (a, b) => {
    a = a.title.toLowerCase()
    b = b.title.toLowerCase()
    return a < b ? -1 : a > b ? 1 : 0
}

// files: as readLinkFiles returns them (not modified).
// today: YYYY-MM-DD, for retirement.
// formatDay: (Date) => display string.
// log: progress messages (console.log in the site build).
//
// Returns { links, unofficial, overrideEvents, overrideCount, retiredCount }:
// links is { CATEGORY: [link, ...] } in page order with OTHER last.
export function assembleLinks(files, { today, formatDay = d => d.toISOString().slice(0, 10), log = () => {} }) {
    const files_ = structuredClone(files)

    const { proposed = {}, notes = {} } = files_
    let unofficial = [...files_.unofficial.UNOFFICIAL, ...(proposed.UNOFFICIAL ?? [])].sort(byTitle)
    const other = [...files_.other.OTHER, ...(proposed.OTHER ?? [])].sort(byTitle)
    const links = files_.af.afpCategorizedLinksDto.links

    // Some AF portal links are relative paths (e.g. /gcss-af/...); make
    // them absolute before overrides record originals or URLs are built
    Object.values(links).forEach(items => items.forEach(link => {
        if (link.link && link.link.startsWith('/')) {
            link.link = 'https://www.my.af.mil' + link.link
        }
    }))

    // Apply overrides to AF links, matched by contentId, in timestamp order so
    // a link with multiple overrides ends in the newest state; each application
    // is recorded as a before/after event for the overrides page.
    const overrides = [...files_.overrides].sort((a, b) => a.timestamp - b.timestamp)
    const overrideEvents = []
    let overrideCount = 0
    for (const override of overrides) {
        const matches = Object.entries(links).flatMap(([category, items]) =>
            items
                .map((link, index) => ({ category, linkIndex: index, link }))
                .filter(result => result.link.contentId === override.match))

        if (matches.length === 0) {
            log(`Warning: No matches found for override: ${override.title || override.link || "Deletion"} (${override.match})`)
            continue
        }
        if (matches.length > 1) {
            // Fail the build rather than guess which link was meant
            throw new Error(`Found ${matches.length} links with contentId ${override.match}; there should only be one`)
        }

        overrideCount += 1
        const match = matches[0]
        const originalLink = match.link

        // When overrides chain, originalLink is the already-overridden
        // state; the true AF originals ride along on it.
        const trueOriginalTitle = originalLink.originalTitle ?? originalLink.title
        const trueOriginalLink = originalLink.originalLink ?? originalLink.link
        const newTitle = override.title || originalLink.title
        const newLink = override.link || originalLink.link
        const isDeleted = !override.title && !override.link
        const when = formatDay(new Date(override.timestamp * 1000))

        overrideEvents.push({
            timestamp: override.timestamp,
            date: when,
            beforeTitle: originalLink.title,
            beforeLink: originalLink.link,
            afterTitle: newTitle,
            afterLink: newLink,
            isDeleted,
            contentId: originalLink.contentId,
        })

        links[match.category][match.linkIndex] = {
            title: newTitle,
            link: newLink,
            isDeleted, // neither title nor link given: a deletion
            isOverridden: true,
            overridden: [newTitle !== trueOriginalTitle ? trueOriginalTitle : null, newLink !== trueOriginalLink ? trueOriginalLink : null].filter(Boolean).join(', '),
            overriddenTimestamp: when,

            // Preserve original AF link properties
            originalTitle: trueOriginalTitle,
            originalLink: trueOriginalLink,
            contentId: originalLink.contentId,
            // An override fixes the link; it does not stop its retirement clock
            deprecatedSince: originalLink.deprecatedSince,
            // The portal's description and date still describe the fixed link
            description: originalLink.description,
            lastModified: originalLink.lastModified,
        }

        log(`Applied override: ${override.title || override.link || "Deletion"} (${override.match}) to link "${originalLink.title}"`)
    }

    links.OTHER = other

    // A row merged into another leaves the list; its title becomes one of the
    // other row's search terms, so either name still finds the link
    const mergedTerms = {}
    const all = Object.values(links).flat()
    for (const [from, into] of Object.entries(notes.merged ?? {})) {
        const row = all.find(l => l.contentId === from)
        const kept = all.find(l => l.contentId === into)
        // Both have to be there, or an override has moved one of them away
        if (!row || !kept || !sameAddress(row, kept)) continue
        ;(mergedTerms[into] ??= []).push(row.title)
        for (const category of Object.keys(links)) links[category] = links[category].filter(l => l !== row)
    }

    // Links the portal no longer lists stay, looking like any other; their
    // details dialog says since when. A link whose domain has died is
    // muted, and retired RETIRE_DAYS later; see scripts/link-status.js.
    const withStatus = list => list
        .map(link => ({ link, status: linkStatus(link, today, files_.health, formatDay) }))
        .filter(({ status }) => !status.retired)
        .map(({ link, status }) => ({
            ...link,
            ...(status.dead && { isDead: true }),
            ...(status.note && { statusNote: status.note }),
        }))
    let retiredCount = 0
    for (const category of Object.keys(links)) {
        const before = links[category].length
        links[category] = withStatus(links[category])
        retiredCount += before - links[category].length
        if (links[category].length === 0) delete links[category]
    }
    unofficial = withStatus(unofficial)

    // Summaries are written by hand in links_descriptions.json, keyed by
    // contentId, so a portal sync never overwrites them. The full
    // description comes from the portal when it has one, else from the
    // same file. detailMeta is the line under the title in the details
    // dialog, with the status note when the link has one.
    const descriptions = files_.descriptions.descriptions
    const describe = (link, label) => {
        const written = descriptions[link.contentId] || {}
        const marked = milOnlyMarker(link.title)
        const note = notes.notes?.[link.contentId] ?? {}
        const { terms: _terms, tags: _tags, ...rest } = link
        const described = { ...rest, title: marked.title }
        const tags = note.tags ?? link.tags ?? []
        const terms = [...(note.terms ?? link.terms ?? []), ...(mergedTerms[link.contentId] ?? [])]
        const access = accessOf(link, notes.access)
        if (tags.length) described.tags = tags
        if (terms.length) described.terms = terms.join(' · ')
        if (access) described.access = access
        // 1 to 4 by order of magnitude, so a nightly pull rarely changes it
        const clicks = files_.usage?.[link.title] ?? files_.usage?.[marked.title]
        if (clicks) Object.assign(described, { clicks, popular: Math.min(4, Math.max(1, Math.floor(Math.log10(clicks)))) })
        // A hand-set milOnly (true or false) wins over the marker in the title,
        // or in the portal's title when an override replaced it
        const milOnly = typeof (written.milOnly ?? link.milOnly) === 'boolean' ? written.milOnly ?? link.milOnly
            : marked.milOnly || milOnlyMarker(link.originalTitle).milOnly
        if (milOnly) described.milOnly = true
        if (written.summary) described.summary = written.summary
        const description = link.description || written.description
        if (description) described.description = description
        else delete described.description
        described.detailMeta = label + (link.lastModified
            ? ' · Updated ' + formatDay(new Date(link.lastModified + 'T00:00:00Z'))
            : '') + (link.statusNote ? ' · ' + link.statusNote : '')
        return described
    }
    for (const category of Object.keys(links)) {
        links[category] = links[category].map(link => describe(link, category === 'OTHER' ? 'Community link' : category))
    }
    unofficial = unofficial.map(link => describe(link, 'Unofficial'))

    return { links, unofficial, overrideEvents, overrideCount, retiredCount }
}

const address = link => link.link.replace(/\/$/, '').toLowerCase()
const sameAddress = (a, b) => address(a) === address(b)

// What signing in takes: 'open' (no CAC needed), 'government' (expect a CAC or
// other government sign-in) or undefined, when nobody has noted it
function accessOf(link, access) {
    if (!access) return undefined
    const host = hostOf(link)
    const covers = hosts => hosts?.some(h => h.startsWith('.') ? host?.endsWith(h) : host === h)
    return access.links?.[link.contentId] ??
        (covers(access.open) ? 'open' : covers(access.government) ? 'government' : undefined)
}

// Titles say ".mil only" in many spellings: "(.mil only)", "[.mil]",
// "- .mil only", "(Tool, .mil only)", "(mil only / note)". Returns the
// title without the marker, and whether there was one. "[.mil/.com]" (works
// off .mil too) is what an unmarked link means already, so it is just dropped.
const MIL_BOTH = /\s*[[(]\s*\.mil\s*\/\s*\.com\s*[\])]/ig
const MIL_SUFFIX = /\s*(?:[-–]\s*\.?mil only|[[(]\s*\.?mil(?:\s+only\??)?(?:\s*\/\s*CAC Required)?\s*[\])])\s*$/i
const MIL_INNER = /(?:,\s*\.?mil only\??(?=\s*\))|(?<=\()\s*\.?mil only\s*\/\s*)/i
export function milOnlyMarker(title) {
    title = String(title ?? '').replace(MIL_BOTH, '').trim()
    let milOnly = false
    for (const re of [MIL_SUFFIX, MIL_INNER]) {
        // A title can carry more than one
        while (re.test(title)) {
            title = title.replace(re, '').trim()
            milOnly = true
        }
    }
    return { title, milOnly }
}

// The links.json shape: the search worker's only view of the site, so
// whatever the page shows has to be derivable from here, including the
// unofficial section and the isDeleted flag the page filters on.
export function publishedLinks({ links, unofficial }, metadata = {}) {
    return {
        metadata: {
            ...metadata,
            numLinks: Object.values(links).reduce((sum, category) => sum + category.length, 0),
            numCategories: Object.keys(links).length,
            numUnofficial: unofficial.length,
            version: "1.1",
        },
        links: Object.keys(links).map(category => ({ category, links: links[category] })),
        // Copied field by field so links.json stays the plain data the worker expects
        unofficial: unofficial.map(link => ({
            title: link.title,
            link: link.link,
            contentId: link.contentId,
            summary: link.summary,
            description: link.description,
            ...(link.milOnly && { milOnly: true }),
            ...(link.terms && { terms: link.terms }),
            ...(link.tags && { tags: link.tags }),
            ...(link.access && { access: link.access }),
            ...(link.popular && { popular: link.popular }),
            ...(link.unconfirmed && { unconfirmed: true }),
        })),
    }
}
