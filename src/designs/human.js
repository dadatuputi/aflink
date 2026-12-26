// The spam check before a vote: aflinkHuman(box) gives Turnstile's token.
// Turnstile loads when first needed, and its widget shows in the box only if
// it has a question.
window.aflinkHuman = (function () {
  let loading = null
  let widget = null
  const load = () => (loading ??= new Promise((resolve, reject) => {
    const script = document.createElement('script')
    script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'
    script.dataset.cfasync = 'false'
    script.onload = resolve
    script.onerror = () => { loading = null; reject(new Error()) }
    document.head.append(script)
  }))
  return async function (box) {
    try { await load() } catch { throw new Error('The spam check did not load. Reload the page and try again.') }
    return new Promise((resolve, reject) => {
      // A widget stays in the box it was drawn in, so each check draws its own
      if (widget !== null) turnstile.remove(widget)
      widget = turnstile.render(box, {
        sitekey: turnstileKey,
        appearance: 'interaction-only',
        theme: document.documentElement.dataset.bsTheme || 'auto',
        callback: resolve,
        'error-callback': () => reject(new Error('The spam check did not pass. Reload the page and try again.')),
      })
    })
  }
})()
