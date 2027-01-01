// The suggestion form opens over the page it was asked from. Without this
// script, or with a new tab asked for, its links go to /suggest as before.
(function () {
  let dialog
  function build () {
    dialog = document.createElement('dialog')
    dialog.id = 'form'
    const close = Object.assign(document.createElement('button'), { type: 'button', className: 'btn btn-outline-secondary', textContent: 'Close' })
    close.addEventListener('click', () => dialog.close())
    dialog.append(close, document.createElement('iframe'))
    // A closed form keeps nothing, so the next one starts clean
    dialog.addEventListener('close', () => { dialog.lastChild.src = 'about:blank' })
    document.body.append(dialog)
  }

  document.addEventListener('click', event => {
    const a = event.target.closest?.('a[href]')
    if (!a || event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    const to = new URL(a.href)
    if (to.origin !== location.origin || !/\/suggest\/$/.test(to.pathname)) return
    event.preventDefault()
    if (!dialog) build()
    const kind = to.searchParams.get('kind')
    // A comment says which page it is about
    if (kind === 'comment') to.searchParams.set('from', location.pathname)
    const name = kind === 'comment' ? 'Feedback' : kind === 'remove' ? 'Ask to remove a link' : to.searchParams.get('match') ? 'Fix a link' : 'Suggest a link'
    dialog.setAttribute('aria-label', name)
    Object.assign(dialog.lastChild, { title: name, src: to })
    dialog.showModal()
  })

  // Escape pressed inside the form reaches only the form's own page
  window.addEventListener('message', event => {
    if (event.origin === location.origin && event.data === 'aflink:close-form') dialog?.close()
  })
})()
