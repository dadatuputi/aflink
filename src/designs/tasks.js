// Lists the tasks a search matches above its links
(function () {
  const tasks = [...document.querySelectorAll('.task')].map(el => ({
    el, prepared: AflinkSearch.prepareLink({ title: el.querySelector('h3').textContent, terms: el.dataset.words }),
  }))
  const list = document.getElementById('task-hits')
  document.addEventListener('aflink:search', ({ detail: { words } }) => {
    const found = !words.length ? [] : tasks
      .map(task => ({ ...task, ...AflinkSearch.matchPrepared(task.prepared, words) }))
      .filter(task => task.matched && !task.el.hidden)
      .sort((a, b) => b.score - a.score).slice(0, 4)
    list.hidden = !found.length
    list.replaceChildren(...found.map(({ el }) => {
      const li = document.createElement('li')
      const a = Object.assign(document.createElement('a'), { href: '#' + el.id, textContent: el.querySelector('h3').textContent })
      // The task sits in the list the search is hiding
      a.addEventListener('click', event => {
        event.preventDefault()
        document.dispatchEvent(new CustomEvent('aflink:clear'))
        el.scrollIntoView()
        el.querySelector('a').focus({ preventScroll: true })
      })
      li.append(a)
      return li
    }))
  })
  const contents = document.getElementById('contents')
  contents.addEventListener('click', event => {
    if (!event.target.closest('a')) return
    document.dispatchEvent(new CustomEvent('aflink:clear'))
    contents.hidePopover()
  })
})()
