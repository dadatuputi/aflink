// Whether a string is an absolute http(s) URL. A user name is
// refused: https://www.my.af.mil@example.com opens example.com.
export function isWebUrl(url) {
  if (!/^https?:\/\/\S+$/i.test(url) || !URL.canParse(url)) return false
  const { username, password } = new URL(url)
  return !username && !password
}
