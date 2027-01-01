// The usage page's top links, with the clicks of one link added up where the
// portal moved it to another category. Titles that several links share stay
// apart: titleCount says how many links on the list have a title.
export function mergeUsage (rows, titleCount) {
  const merged = new Map()
  for (const row of rows) {
    const key = titleCount(row.title) > 1 ? `${row.title}\n${row.category}` : row.title
    const kept = merged.get(key)
    // Rows come most clicked first, so the first category is the usual one
    if (kept) kept.clicks += row.clicks
    else merged.set(key, { ...row })
  }
  return [...merged.values()].sort((a, b) => b.clicks - a.clicks)
}
