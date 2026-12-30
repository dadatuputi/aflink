// The form on /suggest. The page's 📝 and 🗑️ open it with the link filled in.
var turnstileWidget = null;
function showTurnstile() {
  turnstileWidget = turnstile.render('#turnstile', { sitekey: turnstileKey, theme: document.documentElement.dataset.theme || document.documentElement.dataset.bsTheme });
}
(function () {
  // Opened over another page (forms.js), it shows the form alone
  if (window !== window.parent) {
    document.documentElement.classList.add('embedded');
    document.addEventListener('keydown', function (event) {
      if (event.key === 'Escape') window.parent.postMessage('aflink:close-form', window.location.origin);
    });
  }
  var form = document.getElementById('suggest-form');
  var status = document.getElementById('suggest-status');
  var kind = form.elements.kind;
  var asked = new URLSearchParams(window.location.search);
  var match = asked.get('match');

  // Everyone in the DoD takes in the other three, so it stands alone
  var tags = Array.from(form.querySelectorAll('[name=tags]'));
  tags.forEach(function (box) {
    box.addEventListener('change', function () {
      if (!box.checked) return;
      tags.forEach(function (other) {
        if (other !== box && (box.value === 'dod-wide' || other.value === 'dod-wide')) other.checked = false;
      });
    });
  });

  // A comment on the site is one longer box
  var worded = [form.querySelector('[for=note]'), document.getElementById('suggest-title'), document.getElementById('no-account')];
  var usual = worded.map(function (el) { return el.textContent; });
  function showFields() {
    var comment = kind.value === 'comment';
    form.querySelectorAll('.field').forEach(function (field) {
      field.hidden = field.dataset.kinds.split(' ').indexOf(kind.value) < 0;
    });
    worded.forEach(function (el, i) { el.textContent = comment ? el.dataset.comment : usual[i]; });
    form.elements.note.maxLength = comment ? 1000 : 500;
    form.elements.note.rows = comment ? 6 : 3;
  }

  if (match) {
    kind.querySelectorAll('option').forEach(function (option) { option.hidden = option.disabled = option.value === 'add'; });
    kind.value = asked.get('kind') === 'remove' ? 'remove' : 'correct';
    var current = document.getElementById('current');
    current.querySelector('strong').textContent = asked.get('current') || '';
    current.hidden = false;
  } else {
    kind.querySelectorAll('.for-listed').forEach(function (option) { option.disabled = true; });
    if (asked.get('kind') === 'comment' && kind.querySelector('[value=comment]')) kind.value = 'comment';
    form.elements.title.value = asked.get('title') || '';
    form.elements.note.value = asked.get('note') || '';
  }
  showFields();
  kind.addEventListener('change', showFields);

  function say(text, failed) {
    status.textContent = text;
    status.className = 'mt-3 alert ' + (failed ? 'alert-failed' : 'bg-cannes-blue');
    status.scrollIntoView({ block: 'nearest' });
  }

  form.addEventListener('submit', function (event) {
    event.preventDefault();
    var button = form.querySelector('[type=submit]');
    if (kind.value === 'add' && !(form.elements.title.value.trim() && form.elements.url.value.trim())) {
      say('Fill in the name and the address.', true);
      return;
    }
    button.disabled = true;
    say('Sending…');
    fetch(kind.value === 'comment' ? '/feedback/comment' : '/feedback/suggest', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        kind: kind.value,
        page: asked.get('from') || '',
        match: match,
        title: form.elements.title.value,
        url: form.elements.url.value,
        note: form.elements.note.value,
        tags: Array.from(form.querySelectorAll('[name=tags]:checked')).map(function (box) { return box.value; }),
        token: window.turnstile && turnstileWidget !== null ? turnstile.getResponse(turnstileWidget) : ''
      })
    }).then(function (res) { return res.json(); }).then(function (answer) {
      say(answer.ok ? answer.message : answer.error, !answer.ok);
      if (answer.ok && !answer.listed) form.hidden = true;
    }, function () {
      say('That did not go through. Check your connection and try again.', true);
    }).then(function () {
      button.disabled = false;
      // A token works once
      if (window.turnstile && turnstileWidget !== null) turnstile.reset(turnstileWidget);
    });
  });
})();
