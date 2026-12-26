// The tabs: each opens its page, and during a search shows how many results
// it holds and narrows the results to them. Without this, they are links to
// sections of one long page.
(function () {
  const tabs = [...document.querySelectorAll('.tabs a')]
  const pages = [...document.querySelectorAll('.page')]
  // The text after the icon
  const label = tab => [...tab.childNodes].find(node => node.nodeType === Node.TEXT_NODE)
  const nameOf = tab => label(tab).textContent.trim()
  const idOf = tab => tab.hash.slice(1)
  let current = 'start'
  let found = null     // the results, while searching
  let only = null      // the tab the results are narrowed to
  let counts = {}
  let viewing = false  // a view hides some links, so Start holds all that are left

  function mark () {
    for (const tab of tabs) {
      const id = idOf(tab)
      const on = found ? id === (only || 'start') : id === current
      if (on) {
        tab.setAttribute('aria-current', 'true')
        // The page takes the open tab's color
        document.documentElement.style.setProperty('--h', tab.style.getPropertyValue('--h'))
      }
      else tab.removeAttribute('aria-current')
      if (id === 'start') { label(tab).textContent = found ? 'All results ' : viewing ? 'All shown ' : 'Start '; continue }
      const n = found ? found.filter(link => link.group === nameOf(tab)).length : counts[id]
      tab.classList.toggle('none', !n)
      tab.querySelector('.n').textContent = n
    }
  }
  function open (id) {
    current = id
    const all = viewing && id === 'start'
    for (const page of pages) page.hidden = all ? page.id === 'start' : page.id !== id && !page.querySelector(`[id="${id}"].group`)
    mark()
  }
  function narrow () {
    const name = only && nameOf(tabs.find(tab => idOf(tab) === only))
    document.dispatchEvent(new CustomEvent('aflink:narrow', { detail: { group: name } }))
  }

  document.addEventListener('aflink:search', ({ detail }) => {
    const was = found
    found = detail.words.length || detail.found.length ? detail.found : null
    if (!detail.narrowed) only = null
    // The open tab goes back in the address, which the search had replaced
    if (was && !found && current !== 'start') history.replaceState(history.state, '', location.pathname + location.search + '#' + current)
    mark()
  })
  document.addEventListener('aflink:views', ({ detail: { shown, on } }) => {
    if (on !== viewing) {
      viewing = on
      open(on ? 'start' : current)
    }
    counts = Object.fromEntries(tabs.map(tab => [idOf(tab), shown.filter(link => link.group === nameOf(tab)).length]))
    mark()
  })
  // The tab in the address; null for another place on the page, such as #about
  function fromAddress () {
    const id = location.hash.slice(1) || 'start'
    return tabs.some(tab => idOf(tab) === id) ? id : null
  }
  function go (id) {
    if (!id) return
    if (!found) { open(id); scrollTo(0, 0); return }
    only = id === 'start' ? null : id
    narrow()
    mark()
  }
  addEventListener('hashchange', () => { if (found || fromAddress() !== current) go(fromAddress()) })
  document.querySelector('.tabs').addEventListener('click', event => {
    const tab = event.target.closest('a')
    if (!tab) return
    event.preventDefault()
    if (tab.hash !== (location.hash || '#start')) history.pushState(null, '', location.search + tab.hash)
    go(idOf(tab))
  })
  document.addEventListener('aflink:back', () => {
    const id = fromAddress()
    if (found) go(id)
    else if (id) open(id)
  })

  document.documentElement.classList.add('tabbed')
  open(fromAddress() || 'start')
})()
