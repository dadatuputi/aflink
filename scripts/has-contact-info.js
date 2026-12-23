// Exit 0 if the argument holds an email address or phone number, 1 if not.
import { fileURLToPath } from 'node:url'
import { hasContactInfo } from '../search_worker/src/contact-info.js'

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exit(hasContactInfo(process.argv[2] || '') ? 0 : 1)
}
