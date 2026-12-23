// Before a community or unofficial link is retitled: if its title carries a
// ".mil only" marker and no flag is set, record the flag in
// links_descriptions.json.
// Usage: node scripts/keep-mil-only.js <contentId>
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { milOnlyMarker } from './assemble-links.js'

export function keepMilOnly(links, descriptions, id) {
  const link = links.find(l => l.contentId === id)
  if (!link || !milOnlyMarker(link.title).milOnly) return false
  if (typeof descriptions[id]?.milOnly === 'boolean') return false
  descriptions[id] = { ...descriptions[id], milOnly: true }
  return true
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const read = name => JSON.parse(fs.readFileSync(`src/links/${name}.json`, 'utf8'))
  const data = read('links_descriptions')
  if (keepMilOnly([...read('links_other').OTHER, ...read('links_unofficial').UNOFFICIAL], data.descriptions, process.argv[2])) {
    fs.writeFileSync('src/links/links_descriptions.json', JSON.stringify(data, null, 2) + '\n')
  }
}
