// Exit 0 if the argument is an absolute http(s) URL, 1 if not.
import { fileURLToPath } from 'node:url'

export const isWebUrl = url => /^https?:\/\/\S+$/i.test(url) && URL.canParse(url)

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exit(isWebUrl(process.argv[2] || '') ? 0 : 1)
}
