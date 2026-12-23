// Exit 0 if the argument is an absolute http(s) URL, 1 if not. A user name is
// refused: https://www.my.af.mil@example.com opens example.com.
import { fileURLToPath } from 'node:url'

export function isWebUrl(url) {
  if (!/^https?:\/\/\S+$/i.test(url) || !URL.canParse(url)) return false
  const { username, password } = new URL(url)
  return !username && !password
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exit(isWebUrl(process.argv[2] || '') ? 0 : 1)
}
