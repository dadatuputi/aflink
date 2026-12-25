// Lists the tasks a search matches above its links
(function () {
  const tasks = [...document.querySelectorAll('.task')].map(el => ({
    el, prepared: AflinkSearch.prepareLink({ title: el.querySelector('h3').textContent, terms: el.dataset.words }),
  }))
  const list = document.getElementById('task-hits')
  document.addEventListener('aflink:search', ({ detail: { words } }) => {
    const enough = AflinkSearch.RANK.strongPerWord * words.length
    const found = !words.length ? [] : tasks
      .map(task => ({ ...task, ...AflinkSearch.matchPrepared(task.prepared, words) }))
      .filter(task => task.matched && task.score >= enough && !task.el.hidden)
      .sort((a, b) => b.score - a.score).slice(0, 4)
    list.hidden = !found.length
    list.replaceChildren(...found.map(({ el }) => {
      const li = document.createElement('li')
      li.append(Object.assign(document.createElement('a'), { href: '#' + el.id, textContent: el.querySelector('h3').textContent }))
      return li
    }))
  })
})()
