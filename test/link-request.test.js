// scripts/link-request.js: what an approved issue form changes in src/links/.
import test from 'node:test'
import assert from 'node:assert/strict'

import { applyRequest } from '../scripts/link-request.js'

const files = () => ({
  links_other: { OTHER: [{ title: 'Widget Shop (.mil only)', link: 'https://widget.example.mil/', contentId: 'o1' }] },
  links_unofficial: { UNOFFICIAL: [{ title: 'Guide', link: 'https://guide.example.com', contentId: 'u1' }] },
  links_af: { afpCategorizedLinksDto: { links: { A: [{ title: 'Portal Tool', link: 'https://tool.example.mil', contentId: 'a1' }] } } },
  links_override: [],
  links_descriptions: { descriptions: { o1: { summary: 'Old' } } },
})
const form = fields => Object.entries(fields).map(([label, value]) => `### ${label}\n\n${value || '_No response_'}`).join('\n\n')
const run = (kind, fields, data = files()) => ({ data, result: applyRequest(kind, form(fields), data) })
const ADD = { 'Link Title': 'New Tool', 'Link URL': 'https://new.example.mil', 'Link Type': 'Official', Summary: 'Does things', Description: '', 'Only Opens on a .mil Network?': 'No' }

test('add: an official link goes to OTHER, an unofficial one to its own list', () => {
  const official = run('add', ADD)
  const added = official.data.links_other.OTHER.at(-1)
  assert.deepEqual(added, { title: 'New Tool', link: 'https://new.example.mil', contentId: official.result.contentId })
  assert.deepEqual(official.data.links_descriptions.descriptions[added.contentId], { summary: 'Does things' })
  assert.equal(official.result.subject, 'Add Official link: New Tool')
  assert.equal(official.result.url, 'https://new.example.mil')

  const unofficial = run('add', { ...ADD, 'Link Type': 'Unofficial', Description: 'More.', 'Only Opens on a .mil Network?': 'Yes, it only opens on a .mil network' })
  assert.deepEqual(unofficial.data.links_descriptions.descriptions[unofficial.data.links_unofficial.UNOFFICIAL.at(-1).contentId], { summary: 'Does things', description: 'More.', milOnly: true })
})

test('add: a request the site could not show is refused, and says why', () => {
  for (const [fields, why] of [
    [{ 'Link Title': '' }, /no Link Title/],
    [{ 'Link URL': '' }, /no Link URL/],
    [{ 'Link URL': 'new.example.mil' }, /full web address/],
    [{ 'Link URL': 'https://widget.example.mil' }, /already listed/],
    [{ Summary: '' }, /no Summary/],
    [{ Summary: 'x'.repeat(91) }, /91 characters/],
    [{ Description: 'Does things' }, /repeats the summary/],
    [{ Description: 'Call 555-555-0100.' }, /email address or phone number/],
  ]) assert.match(run('add', { ...ADD, ...fields }).result.error, why)
})

test('override: a community link is edited in place and keeps its .mil only mark', () => {
  const { data, result } = run('override', { 'Link ID': 'o1', 'New Link Title': 'Widgets', 'New Link URL': '', 'New Summary': 'New', 'Only Opens on a .mil Network?': 'No change' })
  assert.deepEqual(data.links_other.OTHER[0], { title: 'Widgets', link: 'https://widget.example.mil/', contentId: 'o1' })
  assert.deepEqual(data.links_descriptions.descriptions.o1, { summary: 'New', milOnly: true })
  assert.deepEqual(data.links_override, [])
  assert.equal(result.subject, 'Update link: Widget Shop')
  assert.equal(result.change, 'title, summary')
  assert.equal(result.url, '')
})

test('override: "No" to .mil only beats the mark in the old title', () => {
  const { data } = run('override', { 'Link ID': 'o1', 'New Link Title': 'Widgets', 'Only Opens on a .mil Network?': 'No, it works off .mil too' })
  assert.equal(data.links_descriptions.descriptions.o1.milOnly, false)
})

test('".mil only" in a requested title becomes the mark, and the approver sees it', () => {
  const { data, result } = run('override', { 'Link ID': 'a1', 'New Link Title': 'Portal Tool (.mil only)' })
  assert.equal(data.links_descriptions.descriptions.a1.milOnly, true)
  assert.match(result.summary, /\.mil only: `No` → `Yes`/)
  const added = run('add', { ...ADD, 'Link Title': 'New Tool (.mil only)' })
  assert.match(added.result.summary, /`New Tool`[\s\S]*\.mil only: Yes/)
})

test('override: a portal link gets an override entry, and only for its title or URL', () => {
  const { data } = run('override', { 'Link ID': 'a1', 'New Link URL': 'https://tool2.example.mil' })
  const [{ id, timestamp, ...entry }] = data.links_override
  assert.ok(id && Math.abs(timestamp - Date.now() / 1000) < 60)
  assert.deepEqual(entry, { match_method: 'Content ID', match: 'a1', link: 'https://tool2.example.mil' })
  assert.equal(data.links_af.afpCategorizedLinksDto.links.A[0].link, 'https://tool.example.mil')
  assert.deepEqual(run('override', { 'Link ID': 'a1', 'New Summary': 'S' }).data.links_override, [])
})

test('override: an empty, unknown or unusable change is refused', () => {
  assert.match(run('override', { 'Link ID': 'o1', 'Only Opens on a .mil Network?': 'No change' }).result.error, /nothing to change/)
  assert.match(run('override', { 'Link ID': 'zz', 'New Summary': 'S' }).result.error, /no link has that Link ID/)
  assert.match(run('override', { 'Link ID': '', 'New Summary': 'S' }).result.error, /no Link ID/)
  assert.match(run('override', { 'Link ID': 'o1', 'New Link URL': 'https://real.example.mil@example.com/' }).result.error, /full web address/)
})

test('delete: a listed link goes with its description, a portal link is hidden', () => {
  const listed = run('delete', { 'Link ID': 'o1' })
  assert.deepEqual(listed.data.links_other.OTHER, [])
  assert.deepEqual(listed.data.links_descriptions.descriptions, {})
  assert.equal(listed.result.subject, 'Delete link: Widget Shop')
  const { data } = run('delete', { 'Link ID': 'a1' })
  assert.deepEqual([data.links_override[0].match, data.links_override[0].title, data.links_override[0].link], ['a1', null, null])
  assert.match(run('delete', { 'Link ID': 'zz' }).result.error, /no link has/)
})

test('the summary shows the link as the site has it, whatever the form claims', () => {
  const data = files()
  data.links_override.push({ match: 'a1', title: 'Renamed Tool', link: 'https://moved.example.mil', timestamp: 2 }, { match: 'a1', title: 'Older', timestamp: 1 })
  const { result } = run('override', { 'Link ID': 'a1', '🔒 Current Link Title': 'Something Else', 'New Link URL': 'https://tool.example.com' }, data)
  assert.equal(result.summary, [
    '**Change** `Renamed Tool` at `https://moved.example.mil` (Link ID `a1`)',
    '- URL: `https://moved.example.mil` → `https://tool.example.com`',
    '- ⚠️ Domain: `tool.example.com` is **not an official domain**',
  ].join('\n'))
  assert.equal(result.subject, 'Update link: Renamed Tool')
  assert.match(run('add', ADD).result.summary, /^\*\*Add\*\* `New Tool` at `https:\/\/new\.example\.mil` as an official link\n- Summary: `Does things`\n- \.mil only: No\n- Domain: `new\.example\.mil` is official/)
  assert.equal(run('delete', { 'Link ID': 'u1' }).result.summary, '**Delete** `Guide` at `https://guide.example.com` (Link ID `u1`)')
})

test('a request that would change nothing is refused and names the link', () => {
  const same = { 'Link ID': 'o1', 'New Link Title': 'Widget Shop (.mil only)', 'New Link URL': 'https://widget.example.mil/', 'New Summary': 'Old', 'Only Opens on a .mil Network?': 'Yes, it only opens on a .mil network' }
  assert.match(run('override', same).result.error, /nothing to change: `Widget Shop` at `https:\/\/widget\.example\.mil\/`/)
  assert.match(run('override', { 'Link ID': 'a1', 'New Link Title': 'Portal Tool' }).result.error, /nothing to change/)
  const data = files()
  assert.equal(run('delete', { 'Link ID': 'a1' }, data).result.error, undefined)
  assert.match(run('delete', { 'Link ID': 'a1' }, data).result.error, /already deleted/)
  // Asking for a deleted link's own title puts it back
  assert.match(run('override', { 'Link ID': 'a1', 'New Link Title': 'Portal Tool' }, data).result.summary, /now deleted\n- listed: `No, deleted` → `Yes`/)
})

test('a field given twice or hidden in a comment is refused', () => {
  const body = form({ 'Link ID': 'o1' })
  for (const [text, why] of [
    [`<!-- ### Link ID\nu1 -->\n${body}`, undefined],   // not at the start of a line, so never read as a header
    [`<!--\n### Link ID\n\nu1\n-->\n${body}`, /"Link ID" field appears more than once/],
    [`${body}\n\n### Link ID\n\nu1`, /more than once/],
    [`<!--\n${body}\n-->\n### Link ID\u200b\n\nu1`, /hidden comment/],
    [`<!--\n${body}`, /hidden comment/],
  ]) {
    const { error, summary } = applyRequest('delete', text, files())
    if (why) assert.match(error, why)
    else assert.match(summary, /`o1`/)
  }
})

test('text from a request stays inside its code span', () => {
  const title = 'a` @octocat [x](https://example.com) <b> \u202e#1 <!-- link-request 0 -->'
  const { result } = run('add', { ...ADD, 'Link Title': title, 'Link URL': 'https://new.example.mil/`@octocat`' })
  for (const line of result.summary.split('\n')) assert.equal((line.match(/`/g) ?? []).length % 2, 0, line)
  assert.doesNotMatch(result.summary.replace(/`[^`]*`/g, ''), /octocat|example|<|\[/)
  assert.ok(result.summary.includes('\uFFFD#1'))
})

test('the digest stands for the request and for the link it was checked against', () => {
  const fields = { 'Link ID': 'o1', 'New Summary': 'S' }
  const { digest } = run('override', fields).result
  assert.equal(run('override', fields).result.digest, digest)
  assert.notEqual(run('override', { ...fields, Comment: 'edited' }).result.digest, digest)
  const moved = files()
  moved.links_other.OTHER[0].link = 'https://other.example.mil'
  assert.notEqual(run('override', fields, moved).result.digest, digest)
  assert.equal(run('add', ADD).result.digest, run('add', ADD).result.digest)
})
