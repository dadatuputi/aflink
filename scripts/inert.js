// Text from a link or a request, safe to put in a comment, issue or pull
// request: inside a code span GitHub renders no link, mention or markup.

// Backticks could end the span; hidden characters show as U+FFFD
export function code(text) {
  const shown = String(text ?? '').replace(/\s+/g, ' ').trim().replace(/`/g, "'").replace(/[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}\u2800]/gu, '\uFFFD')
  return `\`${shown || '(empty)'}\``
}

// The same for a table cell, which a | would end even inside a code span
export const cell = text => code(String(text ?? '').replace(/\|/g, '¦'))
