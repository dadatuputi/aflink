// The tabs: each opens its page, and during a search shows how many results
// it holds and narrows the results to them. Without this, they are links to
// sections of one long page.
(function () {
  const tabs = [...document.querySelectorAll('.tabs a')]
  const pages = [...document.querySelectorAll('.page')]
  const nameOf = tab => tab.firstChild.textContent.trim()
  const idOf = tab => tab.hash.slice(1)
  let current = 'start'
  let found = null     // the results, while searching
  let only = null      // the tab the results are narrowed to
  let counts = {}

  function mark () {
    for (const tab of tabs) {
      const id = idOf(tab)
      const on = found ? id === (only || 'start') : id === current
      if (on) tab.setAttribute('aria-current', 'true')
      else tab.removeAttribute('aria-current')
      if (id === 'start') { tab.firstChild.textContent = found ? 'All results ' : 'Start '; continue }
      const n = found ? found.filter(link => link.group === nameOf(tab)).length : counts[id]
      tab.classList.toggle('none', !n)
      tab.querySelector('.n').textContent = n
    }
  }
  function open (id) {
    current = tabs.some(tab => idOf(tab) === id) ? id : 'start'
    for (const page of pages) page.hidden = page.id !== current && !page.querySelector(`[id="${current}"].group`)
    mark()
  }
  function narrow () {
    const name = only && nameOf(tabs.find(tab => idOf(tab) === only))
    document.dispatchEvent(new CustomEvent('aflink:narrow', { detail: { group: name } }))
  }

  document.addEventListener('aflink:search', ({ detail }) => {
    found = detail.words.length || detail.found.length ? detail.found : null
    if (!detail.narrowed) only = null
    mark()
  })
  document.addEventListener('aflink:views', ({ detail: { shown } }) => {
    counts = Object.fromEntries(tabs.map(tab => [idOf(tab), shown.filter(link => link.group === nameOf(tab)).length]))
    mark()
  })
  addEventListener('hashchange', () => { if (!location.hash.startsWith('#pins=')) go(location.hash.slice(1)) })
  function go (id) {
    if (!found) { open(id); scrollTo(0, 0); return }
    only = id === 'start' ? null : id
    narrow()
    mark()
  }
  document.querySelector('.tabs').addEventListener('click', event => {
    const tab = event.target.closest('a')
    if (!tab) return
    event.preventDefault()
    if (!found) history.pushState(null, '', location.search + tab.hash)
    go(idOf(tab))
  })
  addEventListener('popstate', () => open(location.hash.slice(1)))

  document.documentElement.classList.add('tabbed')
  open(location.hash.slice(1))
})()
