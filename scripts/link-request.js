// Apply one approved link request (an issue form) to src/links/.
// Usage: BODY=... ISSUE=<number> node scripts/link-request.js <add|override|delete>
//
// Issue text stays data: it is read from BODY and never reaches a shell or a
// template. Writes /tmp/request.json ({ error } or { done, details }) for the
// comment on the issue and /tmp/commit-msg.txt for the commit, and gives the
// requested URL to later steps as the `url` output.
import crypto from 'node:crypto'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { hasContactInfo } from '../search_worker/src/contact-info.js'
import { milOnlyMarker } from './assemble-links.js'
import { issueField } from './issue-fields.js'
import { isWebUrl } from './is-web-url.js'

const SUMMARY_LIMIT = 90
const FILES = ['links_other', 'links_unofficial', 'links_af', 'links_override', 'links_descriptions']

class RequestError extends Error {}
const refuse = message => { throw new RequestError(message) }

function checkText({ url, summary, text }) {
  if (url && !isWebUrl(url)) refuse('the URL is not a full web address; it must start with https:// or http://')
  if (summary.length > SUMMARY_LIMIT) refuse(`the summary is ${summary.length} characters; keep it to ${SUMMARY_LIMIT} or fewer`)
  if (text.some(hasContactInfo)) refuse('the text holds an email address or phone number; the site does not publish contact details')
}

// Community and unofficial links are edited in place; a portal link stays as
// the portal lists it and gets an override
function find(data, id) {
  if (!id) refuse('no Link ID was given')
  for (const list of [data.links_other.OTHER, data.links_unofficial.UNOFFICIAL]) {
    const link = list.find(l => l.contentId === id)
    if (link) return { link, list }
  }
  const link = Object.values(data.links_af.afpCategorizedLinksDto.links).flat().find(l => l.contentId === id)
  return link ? { link } : refuse('no link has that Link ID')
}

const override = (data, id, fields) => data.links_override.push({
  id: crypto.randomUUID(), match_method: 'Content ID', match: id, timestamp: Date.now() / 1000, ...fields,
})

const describe = (data, id, fields) => {
  const { descriptions } = data.links_descriptions
  descriptions[id] = { ...descriptions[id], ...fields }
}

const REQUESTS = {
  add(data, field) {
    const title = field('Link Title'), url = field('Link URL'), summary = field('Summary'), description = field('Description')
    if (!title) refuse('no Link Title was given')
    if (!url) refuse('no Link URL was given')
    if (!summary) refuse('no Summary was given; every link needs one line saying what it is for')
    checkText({ url, summary, text: [title, summary, description] })
    const bare = u => u.replace(/\/$/, '')
    const { OTHER } = data.links_other, { UNOFFICIAL } = data.links_unofficial
    if ([...OTHER, ...UNOFFICIAL].some(l => bare(l.link) === bare(url))) refuse('that Link URL is already listed; use the edit form to change it')

    const type = field('Link Type') === 'Unofficial' ? 'Unofficial' : 'Official'
    const contentId = crypto.randomUUID()
    ;(type === 'Unofficial' ? UNOFFICIAL : OTHER).push({ title, link: url, contentId })
    describe(data, contentId, {
      summary,
      ...(description && { description }),
      ...(field('Only Opens on a .mil Network?').startsWith('Yes') && { milOnly: true }),
    })
    return { subject: `Add ${type} link: ${title}`, contentId, url, done: 'Link added' }
  },

  override(data, field) {
    const contentId = field('Link ID')
    const title = field('New Link Title'), url = field('New Link URL'), summary = field('New Summary')
    // "No change", or no answer, leaves the mark as it is
    const answer = field('Only Opens on a .mil Network?')
    const milOnly = answer.startsWith('Yes') ? true : answer.startsWith('No,') ? false : null
    if (!title && !url && !summary && milOnly === null) {
      refuse('nothing to change: fill in a New Link Title, New Link URL or New Summary, or answer Only Opens on a .mil Network?')
    }
    checkText({ url, summary, text: [title, summary] })
    const { link, list } = find(data, contentId)
    const oldTitle = link.title

    if (summary) describe(data, contentId, { summary })
    if (milOnly !== null) describe(data, contentId, { milOnly })
    const changes = { ...(title && { title }), ...(url && { link: url }) }
    if (!list && (title || url)) override(data, contentId, changes)
    if (list) {
      // The site reads ".mil only" out of a title; keep it when the title goes
      const marked = typeof data.links_descriptions.descriptions[contentId]?.milOnly === 'boolean'
      if (title && !marked && milOnlyMarker(oldTitle).milOnly) describe(data, contentId, { milOnly: true })
      Object.assign(link, changes)
    }
    const changed = Object.entries({ title, URL: url, summary, '.mil only': milOnly === null ? '' : milOnly ? 'Yes' : 'No' }).filter(([, v]) => v)
    return {
      subject: `Update link: ${oldTitle}`, contentId, url, done: 'Link updated',
      change: changed.map(([name]) => name).join(', '),
      details: [`Link ID: ${contentId}`, ...changed.map(([name, value]) => `New ${name}: ${value}`)],
    }
  },

  delete(data, field) {
    const contentId = field('Link ID')
    const { link, list } = find(data, contentId)
    if (list) {
      list.splice(list.indexOf(link), 1)
      delete data.links_descriptions.descriptions[contentId]
    } else {
      override(data, contentId, { title: null, link: null })
    }
    return { subject: `Delete link: ${link.title}`, contentId, done: 'Link deleted' }
  },
}

// Changes `data` (the parsed src/links/ files by name) and says what was done,
// or returns { error } and leaves the files to be thrown away
export function applyRequest(kind, body, data) {
  try {
    return REQUESTS[kind](data, label => issueField(body, label))
  } catch (e) {
    if (e instanceof RequestError) return { error: e.message }
    throw e
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { BODY, ISSUE, GITHUB_OUTPUT, GITHUB_SERVER_URL, GITHUB_REPOSITORY, GITHUB_RUN_ID } = process.env
  const path = name => `src/links/${name}.json`
  const data = Object.fromEntries(FILES.map(name => [name, JSON.parse(fs.readFileSync(path(name), 'utf8'))]))
  const before = Object.fromEntries(FILES.map(name => [name, JSON.stringify(data[name])]))
  const result = applyRequest(process.argv[2], BODY, data)
  fs.writeFileSync('/tmp/request.json', JSON.stringify(result))
  if (result.error) {
    console.error(`Refused: ${result.error}`)
    process.exit(1)
  }
  for (const name of FILES) {
    if (JSON.stringify(data[name]) !== before[name]) fs.writeFileSync(path(name), JSON.stringify(data[name], null, 2) + '\n')
  }
  fs.writeFileSync('/tmp/commit-msg.txt', execFileSync('scripts/commit-message.sh', [
    result.subject, `Issue=#${ISSUE}`, `Content-Id=${result.contentId}`, `Change=${result.change || ''}`,
    `Run=${GITHUB_SERVER_URL}/${GITHUB_REPOSITORY}/actions/runs/${GITHUB_RUN_ID}`,
  ]))
  // One line, no spaces: isWebUrl has checked it
  if (GITHUB_OUTPUT && result.url) fs.appendFileSync(GITHUB_OUTPUT, `url=${result.url}\n`)
}
