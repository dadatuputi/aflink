// Unpack a portal submission (gzip + base64 on stdin) and print it as JSON,
// checked and cleaned by the rules the worker's /submit applies. What was left
// out, or why it was refused, goes to stderr.
import fs from 'node:fs'
import zlib from 'node:zlib'
import { fileURLToPath } from 'node:url'
import { sanitize, serialize, skippedNote } from '../search_worker/src/submit.js'

// Far above a full set of lists, and small enough to refuse a gzip bomb
const MAX_BYTES = 8 * 1024 * 1024

export function decodeSubmission(packed) {
  const text = zlib.gunzipSync(Buffer.from(packed, 'base64'), { maxOutputLength: MAX_BYTES }).toString('utf8')
  const payload = sanitize(JSON.parse(text))
  return { json: serialize(payload), note: skippedNote(payload.skipped).trim() }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const { json, note } = decodeSubmission(fs.readFileSync(0, 'utf8'))
    process.stdout.write(json + '\n')
    if (note) console.error(note)
  } catch (e) {
    console.error(`Rejected: ${e.message}`)
    process.exit(1)
  }
}
