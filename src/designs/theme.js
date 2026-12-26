// The Light/Dark button. The page follows the system until it is used, and
// again once the choice matches the system's.
(function () {
  const root = document.documentElement
  const button = document.getElementById('theme')
  const system = matchMedia('(prefers-color-scheme: dark)')
  const current = () => root.dataset.bsTheme || (system.matches ? 'dark' : 'light')

  function label () {
    button.textContent = current() === 'dark' ? 'Light' : 'Dark'
    button.setAttribute('aria-label', button.textContent + ' colors')
  }
  function read () {
    let saved
    try { saved = localStorage.getItem('aflink-theme') } catch { return }
    if (saved === 'light' || saved === 'dark') root.dataset.bsTheme = saved
    else delete root.dataset.bsTheme
    label()
  }

  button.addEventListener('click', () => {
    const next = current() === 'dark' ? 'light' : 'dark'
    const own = next !== (system.matches ? 'dark' : 'light')
    if (own) root.dataset.bsTheme = next
    else delete root.dataset.bsTheme
    try { localStorage.setItem('aflink-theme', own ? next : 'auto') } catch {}
    label()
  })
  system.addEventListener('change', label)
  // The Back button, or a choice made in another tab
  addEventListener('pageshow', event => { if (event.persisted) read() })
  addEventListener('storage', read)
  label()
  button.hidden = false
})()
