// The timeline on /changes: the look buttons, the year's dots, and the keys.
// Without it the page is the Spine look, and the dots are plain links.
(function () {
  const $ = (selector, from = document) => from.querySelector(selector)
  const $$ = (selector, from = document) => [...from.querySelectorAll(selector)]
  const list = $('#tl')
  const looks = $$('#tl-looks button')
  const days = $$('.tl-day')
  const dots = $$('.tl-dot')
  const sideways = () => list.dataset.look === 'rail'
  const has = day => !!$('.change-group:not([hidden])', day)
  const shown = () => days.filter(has)
  const steps = $$('.tl-step')

  function mark (day) {
    days.forEach(other => other.classList.toggle('on', other === day))
    dots.forEach(dot => dot.toggleAttribute('aria-current', dot.hash === '#' + day.id))
    const all = shown()
    steps.forEach(button => { button.disabled = !all[all.indexOf(day) + Number(button.dataset.step)] })
  }
  function go (day, focus) {
    if (!day) return
    mark(day)
    if (list.dataset.look !== 'strip') day.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'nearest', inline: 'center' })
    if (focus) $('.tl-when', day).focus({ preventScroll: true })
  }
  function setLook (look, keep) {
    if (!looks.some(button => button.dataset.look === look)) look = 'rail'
    list.dataset.look = look
    looks.forEach(button => button.setAttribute('aria-pressed', button.dataset.look === look))
    if (keep) try { localStorage.setItem('aflink-timeline', look) } catch {}
    const day = days.find(day => '#' + day.id === location.hash && has(day)) || shown()[0]
    if (day) mark(day)
    // The rail opens on the newest day, at its right end
    if (look === 'rail' && day) day.scrollIntoView({ block: 'nearest', inline: 'center' })
  }
  looks.forEach(button => button.addEventListener('click', () => setLook(button.dataset.look, true)))

  dots.forEach(dot => dot.addEventListener('click', event => {
    event.preventDefault()
    history.replaceState(null, '', dot.hash)
    go($(dot.hash), true)
  }))
  steps.forEach(button => {
    button.hidden = false
    button.addEventListener('click', () => {
      const all = shown()
      go(all[all.indexOf($('.tl-day.on')) + Number(button.dataset.step)])
    })
  })
  // A day's heading takes the focus, and the arrow keys walk the days
  days.forEach(day => {
    const heading = $('.tl-when', day)
    heading.tabIndex = -1
    heading.addEventListener('focus', () => mark(day))
  })
  list.addEventListener('keydown', event => {
    const step = { ArrowLeft: sideways() ? 1 : 0, ArrowRight: sideways() ? -1 : 0, ArrowUp: sideways() ? 0 : -1, ArrowDown: sideways() ? 0 : 1 }[event.key]
    const at = event.target.closest('.tl-day')
    if (!step || !at || event.target.closest('a, summary, button')) return
    const all = shown()
    const next = all[all.indexOf(at) + step]
    if (next) { event.preventDefault(); go(next, true) }
  })
  // The wheel moves the rail sideways, until it reaches an end
  list.addEventListener('wheel', event => {
    if (!sideways() || event.shiftKey || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return
    const before = list.scrollLeft
    list.scrollLeft += event.deltaY
    if (list.scrollLeft !== before) event.preventDefault()
  }, { passive: false })
  // On the rail, the day nearest the middle is the one marked
  let waiting
  list.addEventListener('scroll', () => {
    if (!sideways() || waiting) return
    waiting = setTimeout(() => {
      waiting = null
      const middle = list.getBoundingClientRect().left + list.clientWidth / 2
      const near = shown().map(day => ({ day, off: Math.abs(day.getBoundingClientRect().left + day.offsetWidth / 2 - middle) })).sort((a, b) => a.off - b.off)[0]
      if (near && !list.contains(document.activeElement)) mark(near.day)
    }, 80)
  }, { passive: true })

  // A source with no change on a day takes that day's dot with it
  $('#change-filter').addEventListener('click', () => {
    dots.forEach(dot => { dot.hidden = !has($(dot.hash)) })
    const on = $('.tl-day.on')
    go(on && has(on) ? on : shown()[0])
  })

  let saved
  try { saved = localStorage.getItem('aflink-timeline') } catch {}
  $('#tl-looks').hidden = false
  setLook(new URLSearchParams(location.search).get('look') || saved || 'rail')
})()
