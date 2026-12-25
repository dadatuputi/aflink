// Monthly look for summaries nobody has read in a year: a site can change what
// it is while its link still works. Lists the oldest ones in
// links_descriptions.json, by when git last saw their line change.
//
// It changes nothing. Editing a summary restarts its year; one that is still
// right gets a "reviewed" date (YYYY-MM-DD) beside it.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { code } from './inert.js'
import { servedLinks } from './served-links.js'

const FILE = 'src/links/links_descriptions.json'
const YEAR = 365 * 24 * 60 * 60 * 1000
export const AT_ONCE = 10

// { contentId: Date } from `git blame --line-porcelain` of the file
export function summaryDates (blame) {
  const dates = {}
  let id, time
  for (const line of blame.split('\n')) {
    if (line.startsWith('committer-time ')) time = Number(line.slice(15)) * 1000
    else if (line.startsWith('\t')) {
      id = line.match(/^\t {4}"([^"]+)": \{/)?.[1] ?? id
      if (/^\t {6}"summary":/.test(line)) dates[id] = new Date(time)
    }
  }
  return dates
}

// The links whose summary is due, oldest first
export function dueSummaries (links, descriptions, dates, now) {
  return links.flatMap(link => {
    const { summary, reviewed } = descriptions[link.contentId] ?? {}
    if (!summary || !dates[link.contentId]) return []
    const seen = new Date(Math.max(dates[link.contentId], reviewed ? new Date(reviewed) : 0))
    return now - seen > YEAR ? [{ ...link, summary, seen }] : []
  }).sort((a, b) => a.seen - b.seen)
}

export const issueBody = due =>
  `${due.length} summaries were last looked at over a year ago. The oldest:\n\n` +
  due.slice(0, AT_ONCE).map(l => `- ${code(l.title)}: ${code(l.summary)} (${l.seen.toISOString().slice(0, 10)})`).join('\n') +
  `\n\nOpen each site. If its summary is wrong, correct it (📝) on the site. If it is right, add \`"reviewed": "YYYY-MM-DD"\` beside it in \`${FILE}\`.\n`

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const blame = execFileSync('git', ['blame', '--line-porcelain', FILE], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  const { descriptions } = JSON.parse(fs.readFileSync(FILE))
  const due = dueSummaries(servedLinks({ unofficial: true }), descriptions, summaryDates(blame), Date.now())
  console.log(due.length ? issueBody(due) : 'Every summary was looked at in the past year.')
  if (due.length) fs.writeFileSync('/tmp/old_summaries.md', issueBody(due))
}
