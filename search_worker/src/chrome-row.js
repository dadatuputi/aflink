// How a suggestion looks in Chrome's address bar: the title and the category,
// with the words that were typed in bold. Without this Chrome bolds everything
// that was not typed. Browsers that don't know the format show the plain text.
//
// The format is Chromium's SuggestTemplateInfo, a protocol buffer in base64:
// https://source.chromium.org/chromium/chromium/src/+/main:third_party/omnibox_proto/suggest_template_info.proto
import '../../src/includes/js/search-match.js'

const { matchRanges } = globalThis.AflinkSearch
const encoder = new TextEncoder()

// Field numbers in suggest_template_info.proto and formatted_string.proto
const PRIMARY_TEXT = 3
const SECONDARY_TEXT = 4
const TEXT = 1
const FRAGMENTS = 2
const START_INDEX = 1
const IS_BOLDED = 4

function varint(n) {
  const bytes = []
  for (; n > 127; n >>>= 7) bytes.push((n & 127) | 128)
  return [...bytes, n]
}

const number = (field, n) => [...varint(field << 3), ...varint(n)]
const block = (field, bytes) => [...varint(field << 3 | 2), ...varint(bytes.length), ...bytes]

// A text and the places where bold starts and stops, counted in UTF-16 units
function formatted(text, words) {
  const bold = new Array(text.length).fill(false)
  for (const [from, to] of matchRanges(text, words)) bold.fill(true, from, to + 1)
  const fragments = bold.flatMap((on, i) => i > 0 && on === bold[i - 1] ? []
    : block(FRAGMENTS, [...number(START_INDEX, i), ...number(IS_BOLDED, on ? 1 : 0)]))
  return [...block(TEXT, [...encoder.encode(text)]), ...fragments]
}

export function chromeRow({ title, cat }, words) {
  const bytes = [
    ...block(PRIMARY_TEXT, formatted(title, words)),
    ...block(SECONDARY_TEXT, formatted(cat, words)),
  ]
  return { 'google:suggesttemplate': btoa(String.fromCharCode(...bytes)) }
}
