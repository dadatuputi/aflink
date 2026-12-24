// Opens and closes the navbar menu on narrow screens
(function () {
  var button = document.querySelector('.navbar-toggler');
  var menu = document.getElementById(button.getAttribute('aria-controls'));
  button.addEventListener('click', function () {
    button.setAttribute('aria-expanded', menu.classList.toggle('show'));
  });
  // A link to a section on this page would otherwise land under the open menu
  menu.addEventListener('click', function (event) {
    if (!event.target.closest('a')) return;
    menu.classList.remove('show');
    button.setAttribute('aria-expanded', false);
  });
})();
