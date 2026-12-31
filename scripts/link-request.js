// Apply one link request (an issue form) to src/links/, or preview it.
// Usage: BODY=... ISSUE=<number> PREVIEWED=<digest> node scripts/link-request.js <add|override|delete>
//        BODY=... node scripts/link-request.js <add|override|delete> --preview
//
// Issue text stays data: it is read from BODY and never reaches a shell or a
// template. Writes /tmp/request.json for the comment on the issue: { error },
// or { done, summary, digest }, where summary says what the request does and
// digest stands for the request and that summary. A request is applied only
// if PREVIEWED, the digest last shown on the issue, is still its digest.
// Gives the requested URL to later steps as the `url` output, and writes
// /tmp/commit-msg.txt for the commit.
import crypto from 'node:crypto'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { hasContactInfo } from '../search_worker/src/contact-info.js'
import { LIMITS } from '../search_worker/src/submit.js'
import { assembleLinks, milOnlyMarker } from './assemble-links.js'
import { code } from './inert.js'
import { RequestError, issueField } from './issue-fields.js'
import { isWebUrl } from './is-web-url.js'
import { absoluteUrl } from './link-status.js'
import { withHost } from './served-links.js'
import { trusted } from './trusted-host.js'

const SUMMARY_LIMIT = 90
const FILES = ['links_other', 'links_unofficial', 'links_af', 'links_override', 'links_descriptions']

const refuse = message => { throw new RequestError(message) }

function checkText({ title, url, summary, description = '' }) {
  if (url && !isWebUrl(url)) refuse('the URL is not a full web address; it must start with https:// or http://')
  if (summary.length > SUMMARY_LIMIT) refuse(`the summary is ${summary.length} characters; keep it to ${SUMMARY_LIMIT} or fewer`)
  for (const [name, text] of Object.entries({ title, url, description })) {
    if (text.length > LIMITS[name]) refuse(`the ${name} is ${text.length} characters; keep it to ${LIMITS[name]} or fewer`)
  }
  if (description.trim() && description.trim() === summary.trim()) refuse('the description repeats the summary; leave it blank or say more')
  if ([title, summary, description].some(hasContactInfo)) refuse('the text holds an email address or phone number; the site does not publish contact details')
}

// Community and unofficial links are edited in place (`list`); a portal link
// stays as the portal lists it and gets an override. `now` is what the site has.
function find(data, id) {
  if (!id) refuse('no Link ID was given')
  const site = assembleLinks({
    af: data.links_af, other: data.links_other, overrides: data.links_override,
    unofficial: data.links_unofficial, descriptions: data.links_descriptions, health: {},
  }, {})
  const now = [...Object.values(site.links).flat(), ...site.unofficial].find(l => l.contentId === id)
  if (!now) refuse('no link has that Link ID')
  const list = [data.links_other.OTHER, data.links_unofficial.UNOFFICIAL].find(l => l.some(l => l.contentId === id))
  return { list, link: list?.find(l => l.contentId === id), now }
}

const override = (data, id, fields) => data.links_override.push({
  id: crypto.randomUUID(), match_method: 'Content ID', match: id, timestamp: Date.now() / 1000, ...fields,
})

const describe = (data, id, fields) => {
  const { descriptions } = data.links_descriptions
  descriptions[id] = { ...descriptions[id], ...fields }
}

const yesNo = value => value ? 'Yes' : 'No'
const named = (id, { title, link }) => `${code(title)} at ${code(link)} (Link ID ${code(id)})`

function trust(url) {
  const { host } = withHost('', absoluteUrl(url))
  return trusted(host)
    ? `- Domain: ${code(host)} is official (.mil, .gov, .edu or allowlisted)`
    : `- ⚠️ Domain: ${code(host)} is **not an official domain**`
}

const REQUESTS = {
  add(data, field) {
    // ".mil only" in a title becomes the mark, as on the site
    const { title, milOnly: inTitle } = milOnlyMarker(field('Link Title'))
    const url = field('Link URL'), summary = field('Summary'), description = field('Description')
    if (!title) refuse('no Link Title was given')
    if (!url) refuse('no Link URL was given')
    if (!summary) refuse('no Summary was given; every link needs one line saying what it is for')
    checkText({ title, url, summary, description })
    const bare = u => u.replace(/\/$/, '')
    const { OTHER } = data.links_other, { UNOFFICIAL } = data.links_unofficial
    if ([...OTHER, ...UNOFFICIAL].some(l => bare(l.link) === bare(url))) refuse('that Link URL is already listed; use the edit form to change it')

    const type = field('Link Type') === 'Unofficial' ? 'Unofficial' : 'Official'
    const milOnly = inTitle || field('Only Opens on a .mil Network?').startsWith('Yes')
    const contentId = crypto.randomUUID()
    ;(type === 'Unofficial' ? UNOFFICIAL : OTHER).push({ title, link: url, contentId })
    describe(data, contentId, { summary, ...(description && { description }), ...(milOnly && { milOnly }) })
    return {
      subject: `Add ${type} link: ${title}`, contentId, url, done: 'Link added',
      summary: [
        `**Add** ${code(title)} at ${code(url)} as an ${type.toLowerCase()} link`,
        `- Summary: ${code(summary)}`,
        ...(description ? [`- Description: ${code(description)}`] : []),
        `- .mil only: ${yesNo(milOnly)}`,
        trust(url),
      ],
    }
  },

  override(data, field) {
    const contentId = field('Link ID')
    const { title, milOnly: inTitle } = milOnlyMarker(field('New Link Title'))
    const url = field('New Link URL'), summary = field('New Summary')
    // "No change", or no answer, leaves the mark as it is
    const answer = field('Only Opens on a .mil Network?')
    const milOnly = answer.startsWith('Yes') ? true : answer.startsWith('No,') ? false : inTitle || null
    if (!title && !url && !summary && milOnly === null) {
      refuse('nothing to change: fill in a New Link Title, New Link URL or New Summary, or answer Only Opens on a .mil Network?')
    }
    checkText({ title, url, summary })
    const { link, list, now } = find(data, contentId)
    const marked = Boolean(now.milOnly)
    const before = named(contentId, now) + (now.isDeleted ? ', now deleted' : '')

    const changes = [
      ...(now.isDeleted && (title || url) ? [['listed', 'No, deleted', 'Yes']] : []),
      ...(title && title !== now.title ? [['title', now.title, title]] : []),
      ...(url && url !== now.link ? [['URL', now.link, url]] : []),
      ...(summary && summary !== now.summary ? [['summary', now.summary, summary]] : []),
      ...(milOnly !== null && milOnly !== marked ? [['.mil only', yesNo(marked), yesNo(milOnly)]] : []),
    ]
    if (!changes.length) refuse(`nothing to change: ${before} already is as requested`)

    if (summary) describe(data, contentId, { summary })
    if (milOnly !== null) describe(data, contentId, { milOnly })
    const fields = { ...(title && { title }), ...(url && { link: url }) }
    if (!list && (title || url)) override(data, contentId, fields)
    if (list) {
      // The site reads ".mil only" out of a title; keep it when the title goes
      if (title && marked && milOnly === null) describe(data, contentId, { milOnly: true })
      Object.assign(link, fields)
    }
    return {
      subject: `Update link: ${now.title}`, contentId, url, done: 'Link updated',
      change: changes.map(([name]) => name).join(', '),
      summary: [
        `**Change** ${before}`,
        ...changes.map(([name, from, to]) => `- ${name}: ${code(from)} → ${code(to)}`),
        trust(url || now.link),
      ],
    }
  },

  delete(data, field) {
    const contentId = field('Link ID')
    const { link, list, now } = find(data, contentId)
    if (now.isDeleted) refuse(`nothing to change: ${named(contentId, now)} is already deleted`)
    if (list) {
      list.splice(list.indexOf(link), 1)
      delete data.links_descriptions.descriptions[contentId]
    } else {
      override(data, contentId, { title: null, link: null })
    }
    return { subject: `Delete link: ${now.title}`, contentId, done: 'Link deleted', summary: [`**Delete** ${named(contentId, now)}`] }
  },
}

// Changes `data` (the parsed src/links/ files by name) and says what was done,
// or returns { error } and leaves the files to be thrown away
export function applyRequest(kind, body, data) {
  try {
    const result = REQUESTS[kind](data, label => issueField(body, label))
    const summary = result.summary.join('\n')
    const digest = crypto.createHash('sha256').update(JSON.stringify([kind, body, summary])).digest('hex')
    return { ...result, summary, digest }
  } catch (e) {
    if (e instanceof RequestError) return { error: e.message }
    throw e
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { BODY, ISSUE, PREVIEWED, GITHUB_OUTPUT, GITHUB_SERVER_URL, GITHUB_REPOSITORY, GITHUB_RUN_ID } = process.env
  const [kind, flag] = process.argv.slice(2)
  const preview = flag === '--preview'
  const output = line => GITHUB_OUTPUT && fs.appendFileSync(GITHUB_OUTPUT, `${line}\n`)
  const file = name => `src/links/${name}.json`
  const tmp = name => path.join(os.tmpdir(), name)
  const data = Object.fromEntries(FILES.map(name => [name, JSON.parse(fs.readFileSync(file(name), 'utf8'))]))
  const before = Object.fromEntries(FILES.map(name => [name, JSON.stringify(data[name])]))
  const result = applyRequest(kind, BODY, data)
  if (!preview && !result.error && result.digest !== PREVIEWED) {
    result.error = 'this request has not been checked as it stands. It was closed before its check was posted, or the request or its link changed just before or since'
    output('unseen=true')
  }
  fs.writeFileSync(tmp('request.json'), JSON.stringify(result))
  // One line, no spaces: isWebUrl has checked it
  if (!result.error && result.url) output(`url=${result.url}`)
  if (result.error) {
    console.error(`Refused: ${result.error}`)
    process.exit(preview ? 0 : 1)
  }
  if (preview) process.exit()
  for (const name of FILES) {
    if (JSON.stringify(data[name]) !== before[name]) fs.writeFileSync(file(name), JSON.stringify(data[name], null, 2) + '\n')
  }
  fs.writeFileSync(tmp('commit-msg.txt'), execFileSync('scripts/commit-message.sh', [
    result.subject, `Issue=#${ISSUE}`, `Content-Id=${result.contentId}`, `Change=${result.change || ''}`,
    `Run=${GITHUB_SERVER_URL}/${GITHUB_REPOSITORY}/actions/runs/${GITHUB_RUN_ID}`,
  ]))
}
