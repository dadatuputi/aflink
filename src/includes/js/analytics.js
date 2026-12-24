// The date range buttons on /analytics: each shows its range's numbers and
// hides the others. Hidden in the markup until this runs.
(function () {
  var presets = document.getElementById('range-presets');
  if (!presets) return;
  var buttons = presets.querySelectorAll('button');
  presets.addEventListener('click', function (e) {
    var chosen = e.target.closest('button');
    if (!chosen) return;
    buttons.forEach(function (btn) {
      var on = btn === chosen;
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-pressed', on);
      document.getElementById('usage-' + btn.getAttribute('data-range')).hidden = !on;
    });
  });
  presets.hidden = false;
})();
