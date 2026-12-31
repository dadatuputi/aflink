// The form on /suggest. The page's 📝 and 🗑️ open it with the link filled in.
var turnstileWidget = null;
// The check draws nothing unless it needs a click
function showTurnstile() {
  turnstileWidget = turnstile.render('#turnstile', { sitekey: turnstileKey, appearance: 'interaction-only', theme: document.documentElement.dataset.theme || document.documentElement.dataset.bsTheme });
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
  var worded = [form.querySelector('[for=note]'), document.getElementById('suggest-title'), document.getElementById('no-account'), form.querySelector('[type=submit]')];
  var about = document.getElementById('rate-about');
  // The comment this form has started (the worker's ref), once a thumb is sent
  // or the one the homepage's question started (designs/ask.js)
  var ref = asked.get('ref') || null;
  var usual = worded.map(function (el) { return el.textContent; });
  function showFields() {
    var comment = kind.value === 'comment';
    form.querySelectorAll('.field').forEach(function (field) {
      field.hidden = field.dataset.kinds.split(' ').indexOf(kind.value) < 0;
    });
    worded.forEach(function (el, i) { el.textContent = comment ? el.dataset.comment : usual[i]; });
    form.elements.note.maxLength = comment ? 1000 : 500;
    form.elements.note.rows = comment ? 4 : 3;
    // What a thumb is about, and a note, are asked once the thumb is in
    if (about) about.hidden = !(comment && ref);
    document.getElementById('note-group').hidden = form.querySelector('[type=submit]').hidden = comment && !ref;
  }

  // Each press sends by itself and adds to the same comment
  // The pass an earlier spam check left in this tab (designs/human.js), while a minute of it remains
  function pass() {
    try {
      var kept = sessionStorage.getItem('aflink-pass');
      return kept && Number(kept.slice(0, 13)) > Date.now() + 60000 ? kept : '';
    } catch (e) { return ''; }
  }
  // The spam check can still be working, or waiting for its box to be ticked: give it a minute
  function spamCheck(tries) {
    var token = window.turnstile && turnstileWidget !== null ? turnstile.getResponse(turnstileWidget) : '';
    if (token || tries <= 0) return Promise.resolve(token);
    if (tries % 10 === 0) say('Waiting for the spam check below. If it shows a box, tick it.');
    return new Promise(function (resolve) { setTimeout(resolve, 200); }).then(function () { return spamCheck(tries - 1); });
  }
  function sendComment(extra, done) {
    var token;
    // A token works once, so after a failure the next press needs a new one
    function failed(error) {
      if (token) turnstile.reset(turnstileWidget);
      say(error, true);
    }
    var proof = ref ? {} : pass() ? { pass: pass() } : null;
    return (proof ? Promise.resolve(proof) : spamCheck(300).then(function (token) { return { token: token }; })).then(function (proof) {
      token = proof.token;
      return fetch('/feedback/comment', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(Object.assign({ ref: ref || undefined, page: ref ? undefined : asked.get('from') || '' }, proof, extra))
      });
    }).then(function (res) { return res.json(); }).then(function (answer) {
      try {
        if (answer.pass) sessionStorage.setItem('aflink-pass', answer.pass);
        else if (!answer.ok && !ref) sessionStorage.removeItem('aflink-pass');
      } catch (e) {}
      if (!answer.ok) return failed(answer.error);
      ref = answer.ref;
      done(answer);
    }, function () {
      failed('That did not go through. Check your connection and try again.');
    });
  }
  form.addEventListener('click', function (event) {
    var button = event.target.closest('.vote');
    if (!button || button.getAttribute('aria-disabled') === 'true') return;
    // Not the disabled attribute, which would drop the keyboard focus
    button.setAttribute('aria-disabled', 'true');
    var pressed = function (b) { return b.getAttribute('aria-pressed') === 'true'; };
    var send;
    if (button.dataset.vote) {
      send = sendComment({ vote: button.dataset.vote }, function () {
        form.querySelectorAll('[data-vote]').forEach(function (b) { b.setAttribute('aria-pressed', b === button); });
        say('Thank you. Counted.');
        showFields();
      });
    } else {
      var now = Array.from(form.querySelectorAll('[data-about]')).filter(function (b) { return pressed(b) !== (b === button); });
      send = sendComment({ categories: now.map(function (b) { return b.dataset.about; }) }, function () {
        button.setAttribute('aria-pressed', !pressed(button));
        say('Thank you. Added.');
      });
    }
    send.then(function () { button.setAttribute('aria-disabled', 'false'); });
  });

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
  // What the homepage's question already took down
  if (ref) {
    form.querySelectorAll('[data-vote]').forEach(function (b) { b.setAttribute('aria-pressed', b.dataset.vote === asked.get('vote')); });
    var had = (asked.get('about') || '').split(',');
    form.querySelectorAll('[data-about]').forEach(function (b) { b.setAttribute('aria-pressed', had.indexOf(b.dataset.about) >= 0); });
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
    if (kind.value === 'comment') {
      if (!form.elements.note.value.trim()) return say('Nothing typed yet.', true);
      button.disabled = true;
      sendComment({ note: form.elements.note.value }, function (answer) { say(answer.message); }).then(function () { button.disabled = false; });
      return;
    }
    button.disabled = true;
    say('Sending…');
    fetch('/feedback/suggest', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        kind: kind.value,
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
