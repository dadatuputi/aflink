// The source buttons on /changes; an address ending in #Correction opens on
// that source. Hidden in the markup until this runs.
(function () {
  var bar = document.getElementById('change-filter');
  var buttons = Array.from(bar.querySelectorAll('button'));

  function show(source) {
    buttons.forEach(function (button) {
      var on = button.dataset.source === source;
      button.classList.toggle('active', on);
      button.setAttribute('aria-pressed', on);
    });
    document.querySelectorAll('.change-group').forEach(function (group) {
      group.hidden = !!source && group.dataset.source !== source;
    });
  }

  buttons.forEach(function (button) {
    button.addEventListener('click', function () { show(button.dataset.source); });
  });
  var asked = decodeURIComponent(window.location.hash.slice(1));
  if (buttons.some(function (button) { return button.dataset.source === asked; })) show(asked);
  bar.hidden = false;
})();
