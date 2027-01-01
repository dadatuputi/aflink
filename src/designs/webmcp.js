// Offers this page's search to an AI assistant in the browser, through WebMCP:
// https://developer.chrome.com/docs/ai/webmcp
// The assistant searches in the page's own box, so the person sees it happen.
(function () {
  const LIMIT = 10
  const q = document.querySelector('#q')

  function execute ({ query }) {
    // Every link, whatever the list was narrowed to
    document.querySelector('#wider').click()
    q.value = String(query).slice(0, 200)
    q.dispatchEvent(new Event('input', { bubbles: true }))
    const rows = [...document.querySelectorAll('#hits > [data-id]')]
    return {
      found: document.querySelector('#found').textContent,
      results: rows.slice(0, LIMIT).map(row => {
        const details = document.getElementById('d-' + row.dataset.id)
        const { dataset } = details
        return {
          title: details.querySelector('h2').textContent,
          url: details.querySelector('.url').href,
          summary: dataset.summary,
          category: dataset.category,
          official: dataset.official === 'true',
          access: { open: 'no CAC needed', cac: 'CAC or another government login', mil: 'government network only' }[dataset.access] || 'unknown',
        }
      }),
    }
  }

  document.modelContext?.registerTool({
    name: 'search_links',
    title: 'Search AF links',
    description: 'Find Air Force and DoD websites by name, acronym or purpose, such as "mypay" or "travel voucher". Shows the matches on the page and returns the best ones first. It opens none of them.',
    inputSchema: {
      type: 'object',
      properties: { query: { type: 'string', description: 'A few words, as typed into the search box' } },
      required: ['query'],
    },
    // Visitors suggest some of the links
    annotations: { readOnlyHint: true, untrustedContentHint: true },
    execute,
  })
})()
