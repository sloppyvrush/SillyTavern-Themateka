// Заставка показывается при каждом открытии и обновлении страницы. Тем, кто в системе попросил
// меньше движения, она показывается спокойной и короткой. Отдельным файлом, а не инлайном:
// сервер бота отдаёт сайт со строгим CSP (script-src 'self').
(function () {
    var root = document.documentElement;
    root.classList.add('splash-on');
    try {
        if (matchMedia('(prefers-reduced-motion: reduce)').matches) root.classList.add('splash-calm');
    } catch (e) {
        /* старый браузер — обычная заставка */
    }
})();
