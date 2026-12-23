// Exit 0 if any argument holds an email address or phone number, 1 if not.
import { fileURLToPath } from 'node:url'
import { hasContactInfo } from '../search_worker/src/contact-info.js'

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exit(process.argv.slice(2).some(hasContactInfo) ? 0 : 1)
}
