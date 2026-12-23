// Unpack a portal submission (gzip + base64 on stdin) and print it as JSON,
// checked and cleaned by the rules the worker's /submit applies.
import fs from 'node:fs'
import zlib from 'node:zlib'
import { fileURLToPath } from 'node:url'
import { sanitize, serialize } from '../search_worker/src/submit.js'

// Far above a full set of lists, and small enough to refuse a gzip bomb
const MAX_BYTES = 8 * 1024 * 1024

export function decodeSubmission(packed) {
  const text = zlib.gunzipSync(Buffer.from(packed, 'base64'), { maxOutputLength: MAX_BYTES }).toString('utf8')
  return serialize(sanitize(JSON.parse(text)))
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    process.stdout.write(decodeSubmission(fs.readFileSync(0, 'utf8')) + '\n')
  } catch (e) {
    console.error(`Rejected: ${e.message}`)
    process.exit(1)
  }
}
