// The light/dark/auto buttons: saves the choice and has head.pug's inline
// script apply it. Hidden in the markup until this runs.
(function () {
  var toggle = document.getElementById('theme-toggle');

  function setActiveButton() {
    toggle.querySelectorAll('button').forEach(function (btn) {
      var on = btn.getAttribute('data-theme-choice') === themeChoice;
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-pressed', on);
    });
  }

  toggle.addEventListener('click', function (e) {
    var btn = e.target.closest('button[data-theme-choice]');
    if (!btn) return;
    themeChoice = btn.getAttribute('data-theme-choice');
    // Storage can be blocked; the choice then lasts until the page is left
    try { localStorage.setItem('aflink-theme', themeChoice); } catch (e) {}
    applyTheme();
    setActiveButton();
  });

  // The Back button can restore this page as it was before a choice made on another
  window.addEventListener('pageshow', function (e) {
    if (!e.persisted) return;
    readTheme();
    applyTheme();
    setActiveButton();
  });

  setActiveButton();
  toggle.hidden = false;
})();
