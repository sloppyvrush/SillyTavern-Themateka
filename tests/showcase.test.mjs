// Автотесты расширения и веб-витрины SillyTavern-ThemeGallery:
// 1. 0 UTF-8 BOM во всех текстовых файлах (.js, .mjs, .css, .json, .html, .md)
// 2. Валидность manifest.json и site/catalog.json, физическое наличие всех ассетов тем и локальных шрифтов
// 3. Баланс фигурных скобок { } во всех CSS-файлах и custom_css всех 11 тем каталога
// 4. 0 внешних шрифтов Google Fonts CDN, 0 eval / new Function / document.write
// 5. Полный фаззинг XSS и схем (<img src=x onerror=PWN1>, javascript:alert(1), CSS-инъекции) во всех рендерах обоих скинов (dark и bloom)
// 6. Проверка фильтрации, группировки серии «Русская тоска · Потоскуем» и конструктора theme-pack.json (без технических галочек capabilities)

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
    DEFAULT_CATEGORIES,
    escapeHtml,
    sanitizeHexColor,
    sanitizeUrl,
    normalizeCreatorUrl,
    isTelegramUrl,
    extractTelegramChannelTitle,
    sanitizeThemeCss,
    sanitizeStThemeObject,
    checkCssBracesBalance,
    normalizeCatalog,
} from '../src/security.js';
import {
    CATALOG_PRESET_URLS,
    SORT_OPTIONS,
    STYLE_FILTERS,
    detectCatalogUrlPreset,
    resolveCatalogCategories,
    renderCreatorChannelLinkHtml,
    createDefaultFilters,
    filterAndSortThemes,
    groupThemesIntoCards,
    buildCreatorThemePack,
    renderFullShowcaseHtml,
    renderThemeCardHtml,
    applyThemeStats,
    formatCount,
} from '../src/catalog-core.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');

function walkFiles(dir, ignoreDirs = new Set(['.git', 'node_modules', 'server-and-bot'])) {
    const out = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (ignoreDirs.has(entry.name)) continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            out.push(...walkFiles(full, ignoreDirs));
        } else {
            out.push(full);
        }
    }
    return out;
}

let passed = 0;
function test(name, fn) {
    fn();
    passed++;
    console.log(`  ✓ ${name}`);
}

console.log('=== Тематека · Themateka (SillyTavern-Themateka): автотесты витрины и безопасности ===');

test('1. Все текстовые файлы расширения и site/ записаны строго в UTF-8 без BOM', () => {
    const textExts = new Set(['.js', '.mjs', '.css', '.json', '.html', '.md']);
    const files = walkFiles(REPO_ROOT).filter(f => textExts.has(path.extname(f).toLowerCase()));
    assert.ok(files.length >= 20, 'Должно быть найдено не менее 20 текстовых файлов');
    for (const f of files) {
        const buf = fs.readFileSync(f);
        if (buf.length >= 3) {
            const hasBom = buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf;
            assert.equal(hasBom, false, `Обнаружен UTF-8 BOM в файле: ${path.relative(REPO_ROOT, f)}`);
        }
    }
});

test('2. manifest.json валиден, брендинг «Тематека · Themateka», auto_update отключён, точки входа существуют', () => {
    const manifestPath = path.join(REPO_ROOT, 'manifest.json');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    assert.equal(manifest.display_name, 'Тематека · Themateka');
    assert.equal(manifest.homePage, 'https://github.com/sloppyvrush/SillyTavern-Themateka');
    assert.equal(manifest.js, 'index.js');
    assert.equal(manifest.css, 'style.css');
    assert.equal(manifest.auto_update, false);
    assert.ok(fs.existsSync(path.join(REPO_ROOT, manifest.js)));
    assert.ok(fs.existsSync(path.join(REPO_ROOT, manifest.css)));
});

test('3. Синхронность общих модулей src/ и site/lib/', () => {
    for (const mod of ['security.js', 'catalog-core.js']) {
        const a = fs.readFileSync(path.join(REPO_ROOT, 'src', mod), 'utf8');
        const b = fs.readFileSync(path.join(REPO_ROOT, 'site', 'lib', mod), 'utf8');
        assert.equal(a, b, `Файл site/lib/${mod} должен совпадать с src/${mod}`);
    }
});

test('4. site/catalog.json валиден, содержит все 5 вариантов «Русская тоска · Потоскуем», все файлы и обои на месте', () => {
    const catPath = path.join(REPO_ROOT, 'site', 'catalog.json');
    const rawCat = JSON.parse(fs.readFileSync(catPath, 'utf8'));
    const cat = normalizeCatalog(rawCat, './');
    assert.equal(cat.schemaVersion, 1);
    assert.ok(cat.themes.length >= 10, 'В стартовом каталоге должно быть не менее 10 тем');
    assert.ok(cat.authors.length >= 3, 'В каталоге должны быть профили Слоппи и демо-авторов');

    const potoskuem = cat.themes.filter(t => t.series?.id === 'potoskuem');
    assert.equal(potoskuem.length, 5, 'Серия «Русская тоска · Потоскуем» должна включать все 5 перекрасов');

    for (const t of cat.themes) {
        for (const key of ['themeJson', 'previewDesktop', 'previewMobile', 'wallpaperDesktop', 'wallpaperMobile']) {
            const rel = rawCat.themes.find(x => x.id === t.id)?.files?.[key];
            assert.ok(rel, `У темы ${t.id} отсутствует поле files.${key}`);
            const fullPath = path.join(REPO_ROOT, 'site', rel);
            assert.ok(fs.existsSync(fullPath), `Не найден файл ассета темы: ${fullPath}`);
            assert.ok(fs.statSync(fullPath).size > 100, `Пустой файл ассета: ${fullPath}`);
        }
    }
});

test('5. Баланс фигурных скобок {} в style.css, site/styles.css, site/fonts/fonts.css и во всех theme.json', () => {
    const cssFiles = [
        path.join(REPO_ROOT, 'style.css'),
        path.join(REPO_ROOT, 'site', 'styles.css'),
        path.join(REPO_ROOT, 'site', 'fonts', 'fonts.css'),
    ];
    for (const cf of cssFiles) {
        const res = checkCssBracesBalance(fs.readFileSync(cf, 'utf8'));
        assert.equal(res.balanced, true, `Несбалансированы скобки {} в ${cf}: ${res.openCount} vs ${res.closeCount}`);
        assert.ok(res.openCount > 15);
    }

    const rawCat = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'site', 'catalog.json'), 'utf8'));
    for (const t of rawCat.themes) {
        const themeObj = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'site', t.files.themeJson), 'utf8'));
        assert.ok(themeObj.name, `У темы ${t.id} отсутствует name в theme.json`);
        const res = checkCssBracesBalance(themeObj.custom_css || '');
        assert.equal(
            res.balanced,
            true,
            `Несбалансированы скобки {} в custom_css темы ${t.id}: ${res.openCount} vs ${res.closeCount}`
        );
    }
});

test('6. Аудит st-security-review: 0 eval / new Function, 0 внешних шрифтов Google Fonts CDN', () => {
    const codeExts = new Set(['.js', '.mjs', '.css', '.html', '.json']);
    const files = walkFiles(REPO_ROOT).filter(
        f => codeExts.has(path.extname(f).toLowerCase()) && !f.endsWith('showcase.test.mjs')
    );

    for (const f of files) {
        const content = fs.readFileSync(f, 'utf8');
        const rel = path.relative(REPO_ROOT, f);

        assert.equal(
            /fonts\.googleapis\.com|fonts\.gstatic\.com/i.test(content),
            false,
            `Обнаружена утечка IP на Google Fonts CDN в файле: ${rel}`
        );

        if (f.endsWith('.js') || f.endsWith('.mjs')) {
            assert.equal(/\beval\s*\(/.test(content), false, `Запрещённый eval() в ${rel}`);
            assert.equal(/\bnew\s+Function\s*\(/.test(content), false, `Запрещённый new Function() в ${rel}`);
            assert.equal(/\bdocument\.write\s*\(/.test(content), false, `Запрещённый document.write() в ${rel}`);
        }
    }
});

test('7. Защита от XSS, javascript: схем и CSS-инъекций во всех полях catalog.json (оба скина dark и bloom)', () => {
    assert.equal(
        escapeHtml(`<img src=x onerror="PWN1">'&`),
        '&lt;img src=x onerror=&quot;PWN1&quot;&gt;&#39;&amp;'
    );
    assert.equal(sanitizeUrl('javascript:alert(1)'), '');
    assert.equal(sanitizeUrl('  JaVaScRiPt:PWN2() '), '');
    assert.equal(sanitizeUrl('data:text/html,<script>PWN3()</script>'), '');
    assert.equal(sanitizeUrl('data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9UFdOND4='), '');
    assert.equal(sanitizeUrl('//evil.example.com/steal.js'), '');
    assert.equal(sanitizeUrl('../../etc/passwd'), '');
    assert.equal(sanitizeUrl('https://github.com/sloppyvrush/SillyTavern-Themateka'), 'https://github.com/sloppyvrush/SillyTavern-Themateka');
    assert.equal(sanitizeHexColor('#eb5e91; background:url(https://evil.com)'), '#8a8f9e');

    const maliciousRawCatalog = {
        schemaVersion: 1,
        title: '<img src=x onerror=PWN_TITLE>',
        botUrl: 'javascript:PWN_BOT()',
        repoUrl: 'vbscript:PWN_REPO()',
        categories: [
            { id: '"><script>PWN_CAT_ID</script>', label: '<img src=x onerror=PWN_CAT_BAD>' },
            { id: 'noir-custom', label: '<svg onload=PWN_CAT_LBL>' },
        ],
        authors: [
            {
                id: 'attacker"><script>PWN_ID()</script>',
                name: '<img src=x onerror=PWN_ANAME>',
                handle: '@"><svg onload=PWN_HANDLE>',
                bio: '\' onmouseover=PWN_BIO x=\'',
                url: 'javascript:alert(1)',
                channelTitle: '"><img src=x onerror=PWN_CHTITLE>',
                accentColor: 'red; background-image:url(https://evil.com/leak)',
            },
        ],
        themes: [
            {
                id: 'xss-theme',
                slug: 'xss-theme',
                title: '<img src=x onerror=PWN_THEME>',
                description: '</style><script>PWN_DESC()</script>',
                version: '1.0.0" onclick="PWN_VER',
                isNew: true,
                author: { id: 'attacker"><script>PWN_ID()</script>', name: '<b onload=PWN_B>', handle: '@pwn' },
                series: {
                    id: 'ser',
                    title: '"><img src=x onerror=PWN_SER>',
                    variantLabel: '<svg onload=PWN_VAR>',
                    variantColor: '#123456; behavior:url(evil.htc)',
                    order: 1,
                },
                styles: ['minimalism', '<script>PWN_STYLE</script>'],
                colors: ['red', 'onclick=PWN_COL'],
                palette: ['#ff0000', '"><script>PWN_PAL</script>'],
                tags: ['<img src=x onerror=PWN_TAG>'],
                features: { animated: false },
                files: {
                    themeJson: 'javascript:PWN_JSON()',
                    previewDesktop: 'javascript:PWN_PREV()',
                    previewMobile: 'data:text/html,<script>PWN_MOB()</script>',
                    wallpaperDesktop: '//evil.com/bg.jpg',
                },
            },
        ],
    };

    const norm = normalizeCatalog(maliciousRawCatalog, './');
    for (const skin of ['dark', 'bloom']) {
        for (const activeTab of ['showcase', 'whatsnew', 'authors', 'installed', 'submit']) {
            const html = renderFullShowcaseHtml(norm, {
                mode: 'st',
                skin,
                activeTab,
                sourcePanelOpen: true,
                detailThemeId: 'xss-theme',
                detailFrame: 'desktop',
                installWallpapers: true,
                filters: createDefaultFilters(),
                selectedVariantBySeries: {},
                cardFrameMap: {},
                activeStThemeName: '',
                installedMap: { 'xss-theme': { version: '0.9.0', stThemeName: 'xss' } },
                seenIds: new Set(),
                subscribedAuthors: new Set(),
                settings: { primaryCatalogUrl: '"><script>PWN_SET</script>', notifyMode: 'all' },
                statusBanner: { kind: 'info" onload="PWN_BANNER', text: '<img src=x onerror=PWN_TOAST>' },
                submitDraft: {
                    title: '<img src=x onerror=PWN_DRAFT>',
                    description: '"><svg onload=PWN_DDESC>',
                    authorHandle: '@"><script>PWN_DH</script>',
                    authorUrl: 'javascript:PWN_DURL()',
                    suggestedCategory: '"><img src=x onerror=PWN_SUGG>',
                    styles: ['art', 'noir-custom'],
                    colors: ['red'],
                },
            });

            // Убираем валидные закавыченные значения атрибутов ="[^"<>]*" (внутри которых гарантированно нет ", < и >).
            // Если где-то забыт escapeHtml в атрибуте или теле тега — тег/атрибут останется снаружи и тест упадёт!
            const tagsWithoutSafeQuotedValues = html.replace(/="[^"<>]*"/g, '=""');
            assert.equal(/<script/i.test(html), false, `Обнаружен <script> в рендере (${skin}/${activeTab})`);
            assert.equal(/<[^>]*PWN/i.test(tagsWithoutSafeQuotedValues), false, `XSS-вектор прорвался в HTML-тег или атрибут (${skin}/${activeTab})`);
            assert.equal(/<[^>]*\bon[a-z]+\s*=/i.test(tagsWithoutSafeQuotedValues), false, `Обнаружен inline on*-обработчик (${skin}/${activeTab})`);
            assert.equal(/javascript:PWN/i.test(html), false, `Пропущена javascript: схема (${skin}/${activeTab})`);
            assert.equal(/evil\.com/i.test(html), false, `Пропущен внешний CSS/URL инжект (${skin}/${activeTab})`);
            assert.ok(html.includes('&lt;img src=x onerror=PWN_THEME&gt;') || activeTab === 'authors' || activeTab === 'submit');
        }
    }
});

test('8. Санитизация CSS и объекта темы SillyTavern вырезает @import, внешние url(), // и обфускацию (\\40import, u/**/rl)', () => {
    const dirtyCss = `\uFEFF@import url('https://fonts.googleapis.com/css2?family=Inter');
    @import"https://evil.cdn.example/no-space.css";
    \\40import "https://evil.cdn.example/hex-escape.css";
    .mes { background: url("https://tracker.evil.example/pixel with spaces.png"); behavior: url(xss.htc); }
    .proto { background-image: u/**/rl("//proto.evil.example/a.png"); }
    .bad { background-image: url(javascript:alert(1)); }`;

    const { css, warnings } = sanitizeThemeCss(dirtyCss);
    assert.ok(warnings.length >= 4);
    assert.equal(css.includes('\uFEFF'), false);
    assert.equal(/fonts\.googleapis\.com/i.test(css), false);
    assert.equal(/evil\.cdn\.example/i.test(css), false);
    assert.equal(/tracker\.evil\.example/i.test(css), false);
    assert.equal(/proto\.evil\.example/i.test(css), false);
    assert.equal(/javascript:/i.test(css), false);

    const { theme } = sanitizeStThemeObject({
        name: 'Test Theme',
        custom_css: dirtyCss,
        __proto_pollute__: 'evil',
        arbitraryScript: 'alert(1)',
    });
    assert.equal('arbitraryScript' in theme, false);
    assert.equal(theme.name, 'Test Theme');
});

test('9. Фильтрация по цветам, группировка серии «Потоскуем» и конструктор theme-pack.json', () => {
    const rawCat = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'site', 'catalog.json'), 'utf8'));
    const cat = normalizeCatalog(rawCat, './');

    // В сгруппированном режиме 5 тем «Потоскуем» сворачиваются в 1 карточку серии с 5 точками
    const allCards = groupThemesIntoCards(cat.themes, { allCatalogThemes: cat.themes, expandSeries: false });
    const potoskuemCard = allCards.find(c => c.seriesId === 'potoskuem');
    assert.ok(potoskuemCard);
    assert.equal(potoskuemCard.kind, 'series');
    assert.equal(potoskuemCard.variants.length, 5);

    // При включении фильтра «Голубой» карточка серии автоматически выбирает голубой вариант
    const blueFilters = Object.assign(createDefaultFilters(), { color: 'blue' });
    const blueFiltered = filterAndSortThemes(cat.themes, blueFilters);
    const blueCards = groupThemesIntoCards(blueFiltered, {
        allCatalogThemes: cat.themes,
        expandSeries: false,
        activeColor: 'blue',
    });
    const bluePotoskuem = blueCards.find(c => c.seriesId === 'potoskuem');
    assert.ok(bluePotoskuem);
    assert.equal(bluePotoskuem.activeTheme.id, 'potoskuem-blue');

    // Фильтр «Без анимаций (Static)» возвращает только статичные темы
    const staticFiltered = filterAndSortThemes(
        cat.themes,
        Object.assign(createDefaultFilters(), { animMode: 'static' })
    );
    assert.ok(staticFiltered.length >= 3);
    assert.ok(staticFiltered.every(t => t.features.animated === false));

    // Экспорт пакета автора theme-pack.json не содержит чужих capabilities
    const { pack } = buildCreatorThemePack({
        title: 'Уютный вечер',
        description: 'Чистая тема',
        authorName: 'Тест',
        authorHandle: 'tester',
        styles: ['minimalism'],
        colors: ['amber'],
        animated: false,
        minimalism: true,
        stTheme: { name: 'Уютный вечер', custom_css: '.mes { border-radius: 12px; }' },
    });
    assert.equal(pack.packFormat, 'st-theme-gallery-pack/v1');
    assert.equal(pack.meta.author.handle, '@tester');
    assert.deepEqual(pack.meta.capabilities, {});
});

test('10. Брендинг «Тематека · Themateka», 0 иконок в #top-settings-holder, 3 нативных входа с fa-palette и автодеплой GitHub Pages', () => {
    const indexJs = fs.readFileSync(path.join(REPO_ROOT, 'index.js'), 'utf8');
    const styleCss = fs.readFileSync(path.join(REPO_ROOT, 'style.css'), 'utf8');
    const siteCss = fs.readFileSync(path.join(REPO_ROOT, 'site', 'styles.css'), 'utf8');
    const pagesYmlPath = path.join(REPO_ROOT, '.github', 'workflows', 'pages.yml');

    // В CSS больше нет никаких кастомных правил под 10-ю кнопку в #top-settings-holder
    for (const [label, css] of [
        ['style.css', styleCss],
        ['site/styles.css', siteCss],
    ]) {
        assert.equal(/#sttg-topbar-icon|#sttg-topbar-drawer|#top-settings-holder/i.test(css), false, `В ${label} остались правила топбара`);
    }

    // В index.js нет вставки в #top-settings-holder, но есть все 3 родных места ST с fa-solid fa-palette, бейджем новинок и брендингом «Тематека»
    assert.equal(indexJs.includes("getElementById('top-settings-holder')"), false);
    assert.ok(indexJs.includes("btn.id = 'sttg-theme-ui-btn'"));
    assert.ok(indexJs.includes("item.id = 'sttg-wand-btn'"));
    assert.ok(indexJs.includes('id="sttg_extensions_panel"'));
    assert.ok(indexJs.includes('fa-solid fa-palette extensionsMenuExtensionButton'));
    assert.ok(indexJs.includes('data-sttg-unread-badge'));
    assert.ok(indexJs.includes('Тематека (Витрина тем)'));
    assert.ok(indexJs.includes('Тематека · Themateka'));
    assert.ok(indexJs.includes('Открыть Тематеку (Витрина тем)'));

    // Брендинг шапки в обоих скинах (Dark -> Тематека, Bloom -> ретро-лого Themateka + штамп THEMATEKA • ТЕМАТЕКА)
    const cat = normalizeCatalog(JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'site', 'catalog.json'), 'utf8')), './');
    assert.equal(cat.repoUrl, 'https://github.com/sloppyvrush/SillyTavern-Themateka');
    const baseState = {
        mode: 'st',
        activeTab: 'showcase',
        sourcePanelOpen: false,
        detailThemeId: '',
        detailFrame: 'desktop',
        installWallpapers: true,
        filters: createDefaultFilters(),
        selectedVariantBySeries: {},
        cardFrameMap: {},
        activeStThemeName: '',
        installedMap: {},
        seenIds: new Set(),
        subscribedAuthors: new Set(),
        settings: {},
        statusBanner: null,
        submitDraft: { styles: ['art'], colors: ['red'] },
    };
    const darkHtml = renderFullShowcaseHtml(cat, Object.assign({}, baseState, { skin: 'dark' }));
    const bloomHtml = renderFullShowcaseHtml(cat, Object.assign({}, baseState, { skin: 'bloom' }));
    assert.equal(cat.botUrl, 'https://t.me/SloppyHelper_bot');
    assert.ok(darkHtml.includes('<span class="sttg-logo-word">Тематека</span>'));
    assert.ok(darkHtml.includes('Баг-репорт ↗'), 'В подвале — ссылка «Баг-репорт ↗» на бота');
    assert.ok(darkHtml.includes('Предложить тему ↗'), 'В подвале — «Предложить тему ↗» на бота');
    assert.ok(darkHtml.includes('Слоппи ↗') && darkHtml.includes('href="https://t.me/sillysloppy"'), 'В подвале — канал Слоппи');
    assert.ok(!darkHtml.includes('data-tab="submit"'), 'Вкладки отправки темы в расширении больше нет');
    assert.ok(!darkHtml.includes('Предпросмотр'), 'Кнопки «Предпросмотр» больше нет: клик по карточке открывает подробности');
    assert.ok(darkHtml.includes('data-sttg-act="zoom-image"'), 'Клик по превью открывает его на весь экран');
    assert.ok(bloomHtml.includes('<span class="sttg-logo-word">Themateka</span>'));
    assert.ok(bloomHtml.includes('THEMATEKA • ТЕМАТЕКА • SILLYTAVERN •'));
    assert.ok(bloomHtml.includes('https://t.me/SloppyHelper_bot'));
    assert.ok(indexJs.includes('primaryCatalogUrl: CATALOG_PRESET_URLS.githubRaw'));
    assert.ok(indexJs.includes('fallbackCatalogUrl: CATALOG_PRESET_URLS.githubPages'));

    // Пресеты URL каталога под GitHub Pages и raw.githubusercontent.com для SillyTavern-Themateka
    assert.equal(
        CATALOG_PRESET_URLS.githubPages,
        'https://sloppyvrush.github.io/SillyTavern-Themateka/catalog.json'
    );
    assert.equal(
        CATALOG_PRESET_URLS.githubRaw,
        'https://raw.githubusercontent.com/sloppyvrush/SillyTavern-Themateka/main/site/catalog.json'
    );
    assert.equal(detectCatalogUrlPreset(''), 'local');
    assert.equal(detectCatalogUrlPreset(CATALOG_PRESET_URLS.githubPages), 'github_pages');
    assert.equal(detectCatalogUrlPreset(CATALOG_PRESET_URLS.githubRaw), 'github_raw');
    assert.equal(detectCatalogUrlPreset('https://themes.example.com/catalog.json'), 'custom');

    // Workflow автодеплоя папки site/ в ветку gh-pages
    assert.ok(fs.existsSync(pagesYmlPath), 'Должен существовать .github/workflows/pages.yml');
    const pagesYml = fs.readFileSync(pagesYmlPath, 'utf8');
    assert.ok(pagesYml.includes('gh-pages'));
    assert.ok(fs.existsSync(path.join(REPO_ROOT, 'site', '.nojekyll')));
});

test('11. Полное отсутствие упоминаний FPS / fpsRating в каталоге, сортировках, пакетах и во всех рендерах UI', () => {
    const rawCatText = fs.readFileSync(path.join(REPO_ROOT, 'site', 'catalog.json'), 'utf8');
    assert.equal(/fps/i.test(rawCatText), false, 'В site/catalog.json не должно оставаться упоминаний FPS или fpsRating');

    assert.deepEqual(
        SORT_OPTIONS.map(o => o.id),
        ['newest', 'popular', 'loved', 'series', 'author', 'title'],
        'Сортировки должны быть: newest, popular, loved, series, author, title (без fps)'
    );
    assert.equal(SORT_OPTIONS.some(o => /fps/i.test(o.id) || /fps/i.test(o.label)), false);

    const cat = normalizeCatalog(JSON.parse(rawCatText), './');
    for (const t of cat.themes) {
        assert.equal('fpsRating' in t.features, false, `У темы ${t.id} не должно быть поля fpsRating`);
    }

    // Проверка сортировки «По названию»
    const byTitle = filterAndSortThemes(cat.themes, Object.assign(createDefaultFilters(), { sortBy: 'title' }));
    assert.equal(byTitle.length, cat.themes.length);
    for (let i = 1; i < byTitle.length; i++) {
        assert.ok(byTitle[i - 1].title.localeCompare(byTitle[i].title, 'ru') <= 0);
    }

    for (const skin of ['dark', 'bloom']) {
        for (const activeTab of ['showcase', 'whatsnew', 'authors', 'installed', 'submit']) {
            const html = renderFullShowcaseHtml(cat, {
                mode: 'st',
                skin,
                activeTab,
                sourcePanelOpen: false,
                detailThemeId: cat.themes[0].id,
                detailFrame: 'desktop',
                installWallpapers: true,
                filters: createDefaultFilters(),
                selectedVariantBySeries: {},
                cardFrameMap: {},
                activeStThemeName: '',
                installedMap: { [cat.themes[0].id]: { version: '1.0.0', stThemeName: cat.themes[0].stThemeName } },
                seenIds: new Set(),
                subscribedAuthors: new Set(['slopi']),
                settings: {},
                statusBanner: null,
                submitDraft: {
                    title: 'Тестовая тема',
                    authorName: '@Sloppy',
                    authorUrl: '@sillysloppy',
                    styles: ['art'],
                    colors: ['dark'],
                    animated: true,
                },
            });
            assert.equal(/fps/i.test(html), false, `Обнаружено упоминание FPS в рендере (${skin}/${activeTab})`);
        }
    }
});

test('12. Ссылка на ТГ-канал креатора (ТГК), нормализация @channel -> https://t.me/channel и переход ко всем темам автора', () => {
    assert.equal(normalizeCreatorUrl('@sillysloppy'), 'https://t.me/sillysloppy');
    assert.equal(normalizeCreatorUrl('  @my_channel_2026  '), 'https://t.me/my_channel_2026');
    assert.equal(normalizeCreatorUrl('t.me/sillysloppy'), 'https://t.me/sillysloppy');
    assert.equal(normalizeCreatorUrl('telegram.me/sillysloppy'), 'https://t.me/sillysloppy');
    assert.equal(normalizeCreatorUrl('https://t.me/sillysloppy'), 'https://t.me/sillysloppy');
    assert.equal(normalizeCreatorUrl('https://boosty.to/creator'), 'https://boosty.to/creator');

    // Опасные и битые ссылки должны резаться в пустую строку
    assert.equal(normalizeCreatorUrl('javascript:alert(1)'), '');
    assert.equal(normalizeCreatorUrl('http://t.me/sillysloppy'), '');
    assert.equal(normalizeCreatorUrl('@"><script>alert(1)</script>'), '');
    assert.equal(normalizeCreatorUrl('relative/path'), '');
    assert.equal(normalizeCreatorUrl('https://t.me/'), '');

    assert.equal(isTelegramUrl('https://t.me/sillysloppy'), true);
    assert.equal(isTelegramUrl('https://boosty.to/creator'), false);
    assert.equal(extractTelegramChannelTitle('https://t.me/sillysloppy'), 'sillysloppy');

    const tgkBtn = renderCreatorChannelLinkHtml('@sillysloppy');
    assert.ok(tgkBtn.includes('href="https://t.me/sillysloppy"'));
    assert.ok(tgkBtn.includes('target="_blank" rel="noopener noreferrer"'));
    assert.ok(tgkBtn.includes('✈ ТГК ↗'));

    const extBtn = renderCreatorChannelLinkHtml('https://boosty.to/creator');
    assert.ok(extBtn.includes('✈ Канал ↗'));

    // Проверяем профиль Слоппи в site/catalog.json и кнопки в рендере карточек, модалки, вкладки Авторы и живого превью конструктора
    const cat = normalizeCatalog(JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'site', 'catalog.json'), 'utf8')), './');
    const slopi = cat.authors.find(a => a.id === 'slopi');
    assert.ok(slopi);
    assert.equal(slopi.url, 'https://t.me/sillysloppy');
    assert.equal(slopi.channelTitle, 'sillysloppy');
    const slopiThemesCount = cat.themes.filter(t => t.author.id === 'slopi').length;
    assert.ok(slopiThemesCount >= 8);

    const baseState = {
        mode: 'st',
        skin: 'dark',
        sourcePanelOpen: false,
        detailThemeId: 'potoskuem-red',
        detailFrame: 'desktop',
        installWallpapers: true,
        filters: createDefaultFilters(),
        selectedVariantBySeries: {},
        cardFrameMap: {},
        activeStThemeName: '',
        installedMap: {},
        seenIds: new Set(),
        subscribedAuthors: new Set(['slopi']),
        settings: {},
        statusBanner: null,
        submitDraft: {
            title: 'Рассвет',
            authorName: '@new_author',
            authorUrl: '@new_author_tgk',
            styles: ['cozy'],
            colors: ['light'],
        },
    };

    const showcaseHtml = renderFullShowcaseHtml(cat, Object.assign({}, baseState, { activeTab: 'showcase' }));
    assert.ok(showcaseHtml.includes('href="https://t.me/sillysloppy"'));
    assert.ok(showcaseHtml.includes('✈ ТГК ↗'));
    assert.ok(showcaseHtml.includes('title="Показать все темы автора"'));
    assert.ok(showcaseHtml.includes(`Все темы автора (${slopiThemesCount})`));

    const authorsHtml = renderFullShowcaseHtml(cat, Object.assign({}, baseState, { activeTab: 'authors', detailThemeId: '' }));
    assert.ok(authorsHtml.includes('href="https://t.me/sillysloppy"'));
    assert.ok(authorsHtml.includes('✈ ТГК ↗'));

    const submitHtml = renderFullShowcaseHtml(cat, Object.assign({}, baseState, { activeTab: 'submit', detailThemeId: '' }));
    assert.ok(submitHtml.includes('class="sttg-cards-grid"'), 'Старая вкладка «submit» открывает витрину');
    assert.ok(!submitHtml.includes('sttg-submit-form'), 'Формы отправки темы в расширении нет');
});

test('13. 12 базовых категорий + динамическое подхватывание catalog.categories[] + поле meta.suggestedCategory', () => {
    const expectedIds = [
        'minimalism',
        'art',
        'custom-layout',
        'doomer',
        'fantasy',
        'gothic',
        'scifi',
        'retro',
        'cozy',
        'anime',
        'fandom',
        'holiday',
    ];
    assert.deepEqual(DEFAULT_CATEGORIES.map(c => c.id), expectedIds);
    assert.equal(STYLE_FILTERS.length, 13); // 'all' + 12 базовых категорий

    // Проверяем динамическое подхватывание новой одобренной категории из catalog.categories[] и незнакомого theme.styles[]
    const rawWithDynamic = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'site', 'catalog.json'), 'utf8'));
    rawWithDynamic.categories = [
        ...(rawWithDynamic.categories || []),
        { id: 'noir-detective', label: 'Нуар / Детектив' },
    ];
    rawWithDynamic.themes[0].styles = ['noir-detective', 'steampunk-world'];

    const dynCat = normalizeCatalog(rawWithDynamic, './');
    const resolved = resolveCatalogCategories(dynCat);
    assert.ok(resolved.categories.some(c => c.id === 'noir-detective' && c.label === 'Нуар / Детектив'));
    assert.ok(resolved.categories.some(c => c.id === 'steampunk-world'));

    const dynHtml = renderFullShowcaseHtml(dynCat, {
        mode: 'web',
        skin: 'bloom',
        activeTab: 'showcase',
        sourcePanelOpen: false,
        detailThemeId: '',
        detailFrame: 'desktop',
        installWallpapers: true,
        filters: Object.assign(createDefaultFilters(), { style: 'noir-detective' }),
        selectedVariantBySeries: {},
        cardFrameMap: {},
        activeStThemeName: '',
        installedMap: {},
        seenIds: new Set(),
        subscribedAuthors: new Set(),
        settings: {},
        statusBanner: null,
        submitDraft: { styles: ['art'], colors: ['dark'] },
    });
    assert.ok(dynHtml.includes('data-style="noir-detective"'), 'Динамическая категория должна появиться чипсом фильтра');
    assert.ok(dynHtml.includes('Нуар / Детектив'));

    // Проверяем экспорт meta.suggestedCategory и нормализацию @channel в buildCreatorThemePack
    const { pack } = buildCreatorThemePack({
        title: 'Детективный вечер',
        description: 'Дождь и неоновая вывеска',
        authorName: '@noir_maker',
        authorUrl: '@noir_maker_channel',
        styles: ['gothic', 'noir-detective'],
        suggestedCategory: '   Нуар / Детектив   ',
        colors: ['dark'],
        animated: false,
        minimalism: false,
        stTheme: { name: 'Детективный вечер', custom_css: '.mes { opacity: 0.98; }' },
    });
    assert.equal(pack.meta.author.handle, '@noir_maker');
    assert.equal(pack.meta.author.name, 'noir_maker');
    assert.equal(pack.meta.author.url, 'https://t.me/noir_maker_channel');
    assert.equal(pack.meta.author.channelTitle, 'noir_maker_channel');
    assert.equal(pack.meta.suggestedCategory, 'Нуар / Детектив');
    assert.deepEqual(pack.meta.styles, ['gothic', 'noir-detective']);
    assert.equal('fpsRating' in pack.meta.features, false);
});

test('14. Лайки и скачивания: безопасный statsApiUrl, очистка чисел, сортировки «популярные/любимые» и кнопка лайка в карточке', () => {
    const raw = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'site', 'catalog.json'), 'utf8'));
    const evil = normalizeCatalog({ ...raw, statsApiUrl: 'javascript:alert(1)' }, './');
    assert.equal(evil.statsApiUrl, '', 'javascript: в statsApiUrl отбрасывается');
    const good = normalizeCatalog({ ...raw, statsApiUrl: 'https://example.org/api/stats' }, './');
    assert.equal(good.statsApiUrl, 'https://example.org/api/stats');

    const themes = good.themes.slice(0, 3);
    applyThemeStats(themes, {
        [themes[0].id]: { likes: 2, downloads: 50 },
        [themes[1].id]: { likes: '9', downloads: -5 },
        [themes[2].id]: { likes: 'NaN<script>', downloads: 1e20 },
        __proto__: { likes: 999 },
    }, [themes[1].id]);
    assert.deepEqual(themes[0].stats, { likes: 2, downloads: 50, liked: false });
    assert.deepEqual(themes[1].stats, { likes: 9, downloads: 0, liked: true });
    assert.equal(themes[2].stats.likes, 0);
    assert.equal(themes[2].stats.downloads, 1e9);

    const base = { ...createDefaultFilters() };
    const byPopular = filterAndSortThemes(themes, { ...base, sortBy: 'popular' }).map(t => t.id);
    assert.equal(byPopular[0], themes[2].id);
    const byLoved = filterAndSortThemes(themes, { ...base, sortBy: 'loved' }).map(t => t.id);
    assert.equal(byLoved[0], themes[1].id);
    assert.equal(formatCount(1234), '1,2k');

    const cards = groupThemesIntoCards([themes[1]], { allCatalogThemes: good.themes, expandSeries: true, activeColor: 'all', selectedVariantBySeries: {} });
    const html = renderThemeCardHtml(cards[0], { mode: 'st', installedMap: {}, cardFrameMap: {}, activeStThemeName: '', seenIds: new Set(), subscribedAuthors: new Set(), filters: createDefaultFilters() });
    assert.ok(html.includes('data-sttg-act="like"'));
    assert.ok(html.includes('is-liked'));
    assert.ok(!html.includes('<script>'));
});

console.log(`\nВСЕ ТЕСТЫ ПРОЙДЕНЫ УСПЕШНО: ${passed}/${passed}!`);
