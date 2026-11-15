// Landing page behaviour: mobile menu, active-section highlight, header shadow, scroll reveal.
// Everything is progressive enhancement: with JavaScript off the page is fully readable and the navigation stays visible.
(function () {
  document.documentElement.classList.add('js');

  document.addEventListener('DOMContentLoaded', function () {
    var header = document.getElementById('site-header');
    var toggle = document.getElementById('nav-toggle');
    var nav = document.getElementById('site-nav');
    var mobile = window.matchMedia('(max-width: 899px)');

    // ----- mobile menu (disclosure pattern) -----
    function setMenu(open, returnFocus) {
      nav.classList.toggle('is-open', open);
      toggle.setAttribute('aria-expanded', String(open));
      if (!open && returnFocus) toggle.focus();
    }
    toggle.addEventListener('click', function () { setMenu(!nav.classList.contains('is-open')); });
    nav.addEventListener('click', function (e) { if (e.target.closest('a') && mobile.matches) setMenu(false); });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && nav.classList.contains('is-open')) { setMenu(false, true); }
    });
    document.addEventListener('click', function (e) {
      if (mobile.matches && nav.classList.contains('is-open') && !header.contains(e.target)) setMenu(false);
    });
    var onChange = function () { if (!mobile.matches) setMenu(false); };
    if (mobile.addEventListener) mobile.addEventListener('change', onChange); else mobile.addListener(onChange);

    // ----- header shadow once scrolled -----
    function onScroll() { header.classList.toggle('is-scrolled', window.scrollY > 8); }
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();

    // ----- highlight the nav link for the section in view -----
    var links = Array.prototype.slice.call(nav.querySelectorAll('ul a[href^="#"]'));
    var map = {};
    links.forEach(function (a) { map[a.getAttribute('href').slice(1)] = a; });
    function mark(id) {
      links.forEach(function (a) { if (a === map[id]) a.setAttribute('aria-current', 'true'); else a.removeAttribute('aria-current'); });
    }
    if ('IntersectionObserver' in window) {
      var spy = new IntersectionObserver(function (entries) {
        entries.forEach(function (en) { if (en.isIntersecting && map[en.target.id]) mark(en.target.id); });
      }, { rootMargin: '-35% 0px -60% 0px' });
      ['home', 'about', 'features', 'how-it-works', 'contact'].forEach(function (id) { var s = document.getElementById(id); if (s) spy.observe(s); });
    }
    mark('home');

    // ----- reveal on scroll (CSS only hides these when reduced motion is NOT requested) -----
    var items = document.querySelectorAll('.reveal');
    if ('IntersectionObserver' in window) {
      var io = new IntersectionObserver(function (entries) {
        entries.forEach(function (en) { if (en.isIntersecting) { en.target.classList.add('is-visible'); io.unobserve(en.target); } });
      }, { rootMargin: '0px 0px -8% 0px', threshold: 0.08 });
      items.forEach(function (el) { io.observe(el); });
    } else {
      items.forEach(function (el) { el.classList.add('is-visible'); });
    }
  });
})();
