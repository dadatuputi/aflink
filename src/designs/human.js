// The spam check before a vote: aflinkHuman(box) gives what the request sends,
// Turnstile's token or the pass an earlier vote was answered with, which
// aflinkHuman.passed(answer) keeps for this tab. Turnstile loads when first
// needed, and its widget shows in the box only if it has a question.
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
  const kept = () => {
    try {
      const pass = sessionStorage.getItem('aflink-pass')
      // A minute to spare, so it does not run out on the way
      return pass && Number(pass.slice(0, 13)) > Date.now() + 60000 ? pass : null
    } catch { return null }
  }
  const human = async function (box) {
    const pass = kept()
    if (pass) return { pass }
    try { await load() } catch { throw new Error('The spam check did not load. Reload the page and try again.') }
    return new Promise((resolve, reject) => {
      // A widget stays in the box it was drawn in, so each check draws its own
      if (widget !== null) turnstile.remove(widget)
      widget = turnstile.render(box, {
        sitekey: turnstileKey,
        appearance: 'interaction-only',
        theme: document.documentElement.dataset.bsTheme || 'auto',
        callback: token => resolve({ token }),
        'error-callback': () => reject(new Error('The spam check did not pass. Reload the page and try again.')),
      })
    })
  }
  human.passed = answer => {
    try { answer.pass ? sessionStorage.setItem('aflink-pass', answer.pass) : answer.ok || sessionStorage.removeItem('aflink-pass') } catch {}
  }
  return human
})()
