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
    [{ Description: 'Call 555-555-0100.' }, /email address or phone number/],
  ]) assert.match(run('add', { ...ADD, ...fields }).result.error, why)
})

test('override: a community link is edited in place and keeps its .mil only mark', () => {
  const { data, result } = run('override', { 'Link ID': 'o1', 'New Link Title': 'Widgets', 'New Link URL': '', 'New Summary': 'New', 'Only Opens on a .mil Network?': 'No change' })
  assert.deepEqual(data.links_other.OTHER[0], { title: 'Widgets', link: 'https://widget.example.mil/', contentId: 'o1' })
  assert.deepEqual(data.links_descriptions.descriptions.o1, { summary: 'New', milOnly: true })
  assert.deepEqual(data.links_override, [])
  assert.equal(result.subject, 'Update link: Widget Shop (.mil only)')
  assert.equal(result.change, 'title, summary')
  assert.equal(result.url, '')
})

test('override: "No" to .mil only beats the mark in the old title', () => {
  const { data } = run('override', { 'Link ID': 'o1', 'New Link Title': 'Widgets', 'Only Opens on a .mil Network?': 'No, it works off .mil too' })
  assert.equal(data.links_descriptions.descriptions.o1.milOnly, false)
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
  assert.equal(listed.result.subject, 'Delete link: Widget Shop (.mil only)')
  const { data } = run('delete', { 'Link ID': 'a1' })
  assert.deepEqual([data.links_override[0].match, data.links_override[0].title, data.links_override[0].link], ['a1', null, null])
  assert.match(run('delete', { 'Link ID': 'zz' }).result.error, /no link has/)
})
