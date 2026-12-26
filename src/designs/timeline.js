// The timeline on /changes: the year's dots and arrows pick the day shown.
// Without it every day is listed down a line, and the dots are plain links.
(function () {
  const $ = (selector, from = document) => from.querySelector(selector)
  const $$ = (selector, from = document) => [...from.querySelectorAll(selector)]
  const days = $$('.tl-day')
  const dots = $$('.tl-dot')
  const steps = $$('.tl-step')
  const has = day => !!$('.change-group:not([hidden])', day)
  const shown = () => days.filter(has)

  function go (day, focus) {
    if (!day) return
    days.forEach(other => other.classList.toggle('on', other === day))
    dots.forEach(dot => dot.toggleAttribute('aria-current', dot.hash === '#' + day.id))
    const all = shown()
    steps.forEach(button => { button.disabled = !all[all.indexOf(day) + Number(button.dataset.step)] })
    if (focus) $('.tl-when', day).focus({ preventScroll: true })
  }
  const step = by => { const all = shown(); return all[all.indexOf($('.tl-day.on')) + by] }

  dots.forEach(dot => dot.addEventListener('click', event => {
    event.preventDefault()
    history.replaceState(null, '', dot.hash)
    go($(dot.hash), true)
  }))
  steps.forEach(button => {
    button.hidden = false
    button.addEventListener('click', () => go(step(Number(button.dataset.step))))
  })
  // The arrow keys walk the days, from the year or from the day itself
  days.forEach(day => { $('.tl-when', day).tabIndex = -1 })
  $('.tl-page').addEventListener('keydown', event => {
    const by = { ArrowLeft: 1, ArrowRight: -1 }[event.key]
    if (!by || !event.target.closest('.tl-year, .tl-when') || event.altKey || event.ctrlKey || event.metaKey) return
    const next = step(by)
    if (next) { event.preventDefault(); go(next, !event.target.closest('.tl-step')) }
  })
  // A source with no change on a day takes that day's dot with it
  $('#change-filter').addEventListener('click', () => {
    dots.forEach(dot => { dot.hidden = !has($(dot.hash)) })
    const on = $('.tl-day.on')
    go(on && has(on) ? on : shown()[0])
  })

  $('#tl').dataset.look = 'strip'
  go(days.find(day => '#' + day.id === location.hash && has(day)) || shown()[0])
})()
