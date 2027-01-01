// Lists what src/designs/groups.json needs after the portal's links change, in
// Markdown: portal_sync.yml puts it on the sync pull request, and
// test/home-view.test.js fails until it is empty. Prints nothing when all is well.
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { assembleLinks, readLinkFiles } from './assemble-links.js'
import { groupUpkeep } from './home-view.js'
import { code } from './inert.js'

export function checkGroups () {
  const { links, unofficial } = assembleLinks(readLinkFiles('src/links', { beta: true }), { today: new Date().toISOString().slice(0, 10), log: () => {} })
  const listed = Object.entries({ ...links, Unofficial: unofficial }).flatMap(([category, items]) =>
    items.filter(l => !l.isDeleted).map(l => ({ id: l.contentId, title: l.title, url: l.link, category })))
  return groupUpkeep(listed, JSON.parse(fs.readFileSync('src/designs/groups.json')))
}

export function report ({ newCategories, unplaced, gone, split }) {
  const part = (title, lines) => lines.length ? `### ${title}\n\n${lines.map(l => `- ${l}`).join('\n')}\n\n` : ''
  return part('New portal categories: add each to a group in src/designs/groups.json', newCategories.map(code)) +
    part('Links from a mixed category: name each under a group in src/designs/groups.json', unplaced.map(l => `${code(l.title)} (${l.id}), from ${code(l.category)}`)) +
    part('Placed links no longer listed: remove them from src/designs/groups.json, or move the entry to the new id', gone.map(l => `${code(l.title)} (${l.id}), in ${l.group}`)) +
    part('One address in more than one group: pick one in src/designs/groups.json', split.map(same => same.map(l => `${code(l.title)} (${l.id}) in ${code(l.group)}`).join(', ')))
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.stdout.write(report(checkGroups()))
