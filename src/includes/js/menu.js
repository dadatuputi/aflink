// Opens and closes the navbar menu on narrow screens
(function () {
  var button = document.querySelector('.navbar-toggler');
  var menu = document.getElementById(button.getAttribute('aria-controls'));
  button.addEventListener('click', function () {
    button.setAttribute('aria-expanded', menu.classList.toggle('show'));
  });
})();
