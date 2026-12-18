// Заставка показывается один раз за визит и не показывается тем, кто попросил меньше движения.
// Отдельным файлом, а не инлайном: сервер бота отдаёт сайт со строгим CSP (script-src 'self').
(function () {
    var root = document.documentElement;
    try {
        if (sessionStorage.getItem('themateka.splash') || matchMedia('(prefers-reduced-motion: reduce)').matches) root.classList.add('no-splash');
        else sessionStorage.setItem('themateka.splash', '1');
    } catch (e) {
        root.classList.add('no-splash');
    }
})();
