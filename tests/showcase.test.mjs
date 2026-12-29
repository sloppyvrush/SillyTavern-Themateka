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
    sanitizeHttpsUrl,
    sanitizeMediaUrl,
    normalizeThemePreviews,
} from '../src/security.js';
import {
    CATALOG_PRESET_URLS,
    SORT_OPTIONS,
    STYLE_FILTERS,
    SITE_SUBMIT_URL,
    detectCatalogUrlPreset,
    resolveCatalogCategories,
    resolveCatalogColors,
    getThemeMedia,
    getThemeWallpapers,
    buildSafeStatsEndpoint,
    renderCreatorChannelLinkHtml,
    createDefaultFilters,
    filterAndSortThemes,
    groupThemesIntoCards,
    buildCreatorThemePack,
    renderFullShowcaseHtml,
    renderBrowseTabHtml,
    renderThemeCardHtml,
    renderDetailDrawerHtml,
    renderSettingsPanelHtml,
    renderChatBindingPanelHtml,
    renderAuthorsTabHtml,
    renderWallpapersTabHtml,
    applyThemeStats,
    formatCount,
} from '../src/catalog-core.js';
import { icoSketchCloseSvg, icoSketchSettingsSvg } from '../src/ui-icons.js';
import { SKETCH_DIARY_ICONS, renderSketchDiaryIconHtml } from '../src/local-themes.js';
import { SUBMIT_CONFIG, mergeSubmitConfig } from '../site/js/submit-config.js';
import { getTimeOfDaySlot, resolveArtUrl, applyArt } from '../site/js/art.js';
import { getTimeKicker, getTimeGreeting, TIME_KICKERS, TIME_GREETINGS } from '../site/js/fx.js';
import {
    icoPlaneSvg,
    icoArrowUpRightSvg,
    icoDownloadSvg,
    icoArrowRightSvg,
    icoHeartSvg,
    icoStarSvg,
    renderSiteChannelLinkHtml,
} from '../site/js/ui-icons.js';
import {
    normalizeHex,
    normalizeTgChannel,
    normalizeContact,
    parseMiniAppToken,
    extractMiniAppTokenFromLocation,
    createSubmitDraft,
    addCustomCategory,
    removeCustomCategory,
    addCustomColor,
    removeCustomColor,
    addVariant,
    removeVariant,
    checkPreviewFile,
    checkSplashFile,
    readThemeFile,
    themeEntryFromObject,
    validateDraft,
    buildSubmitMeta,
    buildSubmitFormData,
    buildThemePackV2,
    renderSubmitPreviewHtml,
    renderSubmitPreviewSectionHtml,
    mountSubmitForm,
} from '../site/js/submit-form.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');

function walkFiles(dir, ignoreDirs = new Set(['.git', 'node_modules'])) {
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
    for (const mod of ['security.js', 'catalog-core.js', 'ui-icons.js', 'local-themes.js']) {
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
    const vedminArkan = cat.themes.filter(t => t.series?.id === 'vedmin-chas-arkan');
    assert.equal(vedminArkan.length, 4, 'Серия «vedmin-chas-arkan» должна включать 4 варианта');
    const vedminTravnitsa = cat.themes.filter(t => t.series?.id === 'vedmin-chas-travnitsa');
    assert.equal(vedminTravnitsa.length, 3, 'Серия «vedmin-chas-travnitsa» должна включать 3 варианта');
    const vedminStandalone = cat.themes.filter(t => t.collection === 'Ведьмин час' && !t.series);
    assert.equal(vedminStandalone.length, 4, 'В коллекции «Ведьмин час» должно быть 4 отдельных карточки без серии');
    const vedminAll = cat.themes.filter(t => t.collection === 'Ведьмин час');
    assert.equal(vedminAll.length, 11, 'Всего в коллекции «Ведьмин час» должно быть 11 тем');
    const p96 = cat.themes.filter(t => t.series?.id === 'peterburg-96');
    assert.equal(p96.length, 9, 'Серия «Петербург-96» должна включать 9 тем');
    assert.equal(cat.themes.length, 27, 'В каталоге должно быть 27 тем (5 Потоскуем + 11 Ведьмин час + 9 Петербург-96 + 2 демо)');

    for (const t of cat.themes) {
        const rawFiles = rawCat.themes.find(x => x.id === t.id)?.files || {};
        for (const key of ['themeJson', 'previewDesktop']) {
            const rel = rawFiles[key];
            assert.ok(rel, `У темы ${t.id} отсутствует поле files.${key}`);
            const fullPath = path.join(REPO_ROOT, 'site', rel);
            assert.ok(fs.existsSync(fullPath), `Не найден файл ассета темы: ${fullPath}`);
            assert.ok(fs.statSync(fullPath).size > 100, `Пустой файл ассета: ${fullPath}`);
        }
        for (const key of ['previewMobile', 'wallpaperDesktop', 'wallpaperMobile']) {
            const rel = rawFiles[key];
            if (!rel) continue;
            const fullPath = path.join(REPO_ROOT, 'site', rel);
            assert.ok(fs.existsSync(fullPath), `Не найден файл ассета темы: ${fullPath}`);
            assert.ok(fs.statSync(fullPath).size > 100, `Пустой файл ассета: ${fullPath}`);
        }
        for (const p of Array.isArray(rawFiles.previews) ? rawFiles.previews : []) {
            const fullPath = path.join(REPO_ROOT, 'site', p.src);
            assert.ok(fs.existsSync(fullPath), `Не найден файл превью темы: ${fullPath}`);
            assert.ok(fs.statSync(fullPath).size > 100, `Пустой файл превью: ${fullPath}`);
        }
        for (const w of Array.isArray(rawFiles.wallpapers) ? rawFiles.wallpapers : []) {
            const fullPath = path.join(REPO_ROOT, 'site', w.src);
            assert.ok(fs.existsSync(fullPath), `Не найден файл обоев темы: ${fullPath}`);
            assert.ok(fs.statSync(fullPath).size > 100, `Пустой файл обоев: ${fullPath}`);
        }
        if (rawFiles.splash?.src) {
            const fullPath = path.join(REPO_ROOT, 'site', rawFiles.splash.src);
            assert.ok(fs.existsSync(fullPath), `Не найден файл заставки темы: ${fullPath}`);
            assert.ok(fs.statSync(fullPath).size > 100, `Пустой файл заставки: ${fullPath}`);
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

test('6. Аудит st-security-review: 0 eval / new Function, 0 внешних шрифтов Google Fonts CDN в коде расширения и сайта', () => {
    const codeExts = new Set(['.js', '.mjs', '.css', '.html', '.json']);
    const files = walkFiles(REPO_ROOT).filter(
        f =>
            codeExts.has(path.extname(f).toLowerCase()) &&
            !f.endsWith('showcase.test.mjs') &&
            !/[\\/]site[\\/]themes[\\/][^\\/]+[\\/]theme\.json$/i.test(f)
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

test('8. Санитизация CSS: сохраняет Google Fonts @import и data:font/ttf, вырезает чужие @import, внешние url(), // и обфускацию (\\40import, u/**/rl)', () => {
    const dirtyCss = `\uFEFF@import url('https://fonts.googleapis.com/css2?family=Inter&display=swap');
    @import"https://evil.cdn.example/no-space.css";
    \\40import "https://evil.cdn.example/hex-escape.css";
    @font-face { font-family: "whtok"; src: url(data:font/ttf;base64,AAEAAA==) format("truetype"); }
    .mes { background: url("https://tracker.evil.example/pixel with spaces.png"); behavior: url(xss.htc); }
    .proto { background-image: u/**/rl("//proto.evil.example/a.png"); }
    .bad { background-image: url(javascript:alert(1)); }`;

    const { css, warnings } = sanitizeThemeCss(dirtyCss);
    assert.ok(warnings.length >= 4);
    assert.equal(css.includes('\uFEFF'), false);
    assert.ok(css.includes("@import url('https://fonts.googleapis.com/css2?family=Inter&display=swap');"), 'Легальный Google Fonts @import должен сохраняться');
    assert.ok(css.includes('data:font/ttf;base64,AAEAAA=='), 'Встроенный шрифт data:font/ttf;base64 должен сохраняться');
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
    assert.ok(bloomHtml.includes('<span class="sttg-logo-word">Тематека</span>'));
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
        ['newest', 'popular', 'title'],
        'Сортировки должны быть: newest, popular, title (без fps, loved, series, author, oldest)'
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
    assert.ok(tgkBtn.includes('ui-ico-plane') && tgkBtn.includes('<span>ТГК</span>') && tgkBtn.includes('ui-ico-arrow-ur'));
    assert.equal(/[✈↗]/.test(tgkBtn), false, 'В кнопке ТГК не должно быть системных ✈ / ↗');

    const extBtn = renderCreatorChannelLinkHtml('https://boosty.to/creator');
    assert.ok(extBtn.includes('ui-ico-plane') && extBtn.includes('<span>Канал</span>') && extBtn.includes('ui-ico-arrow-ur'));
    assert.equal(/[✈↗]/.test(extBtn), false, 'В кнопке Канал не должно быть системных ✈ / ↗');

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
    assert.ok(showcaseHtml.includes('ui-ico-plane') && showcaseHtml.includes('<span>ТГК</span>') && showcaseHtml.includes('ui-ico-arrow-ur'));
    assert.ok(showcaseHtml.includes('title="Показать все темы автора"'));
    assert.ok(showcaseHtml.includes(`Все темы автора (${slopiThemesCount})`));

    const authorsHtml = renderFullShowcaseHtml(cat, Object.assign({}, baseState, { activeTab: 'authors', detailThemeId: '' }));
    assert.ok(authorsHtml.includes('href="https://t.me/sillysloppy"'));
    assert.ok(authorsHtml.includes('ui-ico-plane') && authorsHtml.includes('<span>ТГК</span>') && authorsHtml.includes('ui-ico-arrow-ur'));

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
    assert.ok(!dynHtml.includes('data-style="noir-detective"'), 'Тематические чипы категорий убраны из фильтра витрины');
    assert.ok(dynHtml.includes('data-design="minimal"') && dynHtml.includes('data-design="detailed"'));
    assert.ok(dynHtml.includes('data-platform="desktop"') && dynHtml.includes('data-platform="mobile"') && dynHtml.includes('data-platform="both"'));
    assert.ok(SKETCH_DIARY_ICONS.length === 12);
    assert.ok(renderSketchDiaryIconHtml('fox', '#f2a7bd').includes('<svg'));
    assert.ok(getThemeWallpapers(dynCat.themes[0]).length >= 1, 'getThemeWallpapers должен возвращать обои темы');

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

test('14. Лайки и скачивания: строго https statsApiUrl, no-referrer, statsEnabled, очистка чисел, сортировки и кнопка лайка', () => {
    const raw = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'site', 'catalog.json'), 'utf8'));
    assert.equal(raw.statsApiUrl, 'https://thematekasloppy.duckdns.org/api/stats');
    assert.equal(raw.submitApiUrl, 'https://thematekasloppy.duckdns.org/api/submit');
    assert.equal(raw.miniAppUrl, 'https://sloppyvrush.github.io/SillyTavern-Themateka/miniapp/');

    const evil = normalizeCatalog({ ...raw, statsApiUrl: 'javascript:alert(1)' }, './');
    assert.equal(evil.statsApiUrl, '', 'javascript: в statsApiUrl отбрасывается');
    const httpLocal = normalizeCatalog({ ...raw, statsApiUrl: 'http://127.0.0.1:18940/api/stats' }, './', { allowLocalHttp: true });
    assert.equal(httpLocal.statsApiUrl, '', 'http:// и локальные адреса в statsApiUrl отбрасываются');
    const httpLan = normalizeCatalog({ ...raw, statsApiUrl: 'http://192.168.0.10/api/stats' }, './');
    assert.equal(httpLan.statsApiUrl, '', 'LAN http:// в statsApiUrl отбрасывается');
    const good = normalizeCatalog({ ...raw, statsApiUrl: 'https://example.org/api/stats' }, './');
    assert.equal(good.statsApiUrl, 'https://example.org/api/stats');

    assert.equal(sanitizeHttpsUrl('https://user:pass@example.org/api/stats'), '', 'URL с логином/паролем отклоняется');
    assert.equal(buildSafeStatsEndpoint('https://example.org/api/stats/', '/like', true), 'https://example.org/api/stats/like');
    assert.equal(buildSafeStatsEndpoint('http://127.0.0.1:8000/api/stats', '/like', true), '');
    assert.equal(buildSafeStatsEndpoint('/api/stats', '/like', true), '');
    assert.equal(buildSafeStatsEndpoint('https://example.org/api/stats', '/like', false), '', 'statsEnabled=false отключает запросы');

    const indexSrc = fs.readFileSync(path.join(REPO_ROOT, 'index.js'), 'utf8');
    const siteAppSrc = fs.readFileSync(path.join(REPO_ROOT, 'site', 'app.js'), 'utf8');
    assert.ok(indexSrc.includes("referrerPolicy: 'no-referrer'"), 'index.js должен отправлять stats с referrerPolicy: no-referrer');
    assert.ok(siteAppSrc.includes("referrerPolicy: 'no-referrer'"), 'site/app.js должен отправлять stats с referrerPolicy: no-referrer');

    const settingsHtml = renderSettingsPanelHtml({ statsEnabled: true }, 'sketch', true);
    assert.ok(settingsHtml.includes('data-sttg-setting="statsEnabled"') && settingsHtml.includes('role="switch"') && settingsHtml.includes('Счётчики лайков и скачиваний'));

    const footerCheck = renderFullShowcaseHtml(good, {
        mode: 'st',
        skin: 'sketch',
        activeTab: 'showcase',
        filters: createDefaultFilters(),
        installedMap: {},
        seenIds: new Set(),
        subscribedAuthors: new Set(),
        settings: { statsEnabled: false },
    });
    assert.ok(footerCheck.includes(`href="${SITE_SUBMIT_URL}"`), 'В подвале расширения «Предложить тему ↗» ведёт на #submit сайта');
    assert.ok(!footerCheck.includes('value="popular"'), 'При statsEnabled=false сортировки по статистике скрыты');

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
    const byLegacyLoved = filterAndSortThemes(themes, { ...base, sortBy: 'loved' }).map(t => t.id);
    const byNewest = filterAndSortThemes(themes, { ...base, sortBy: 'newest' }).map(t => t.id);
    assert.deepEqual(byLegacyLoved, byNewest, 'Устаревшая сортировка loved сводится к newest');
    assert.equal(formatCount(1234), '1,2k');

    const cards = groupThemesIntoCards([themes[1]], { allCatalogThemes: good.themes, expandSeries: true, activeColor: 'all', selectedVariantBySeries: {} });
    const html = renderThemeCardHtml(cards[0], { mode: 'st', installedMap: {}, cardFrameMap: {}, activeStThemeName: '', seenIds: new Set(), subscribedAuthors: new Set(), filters: createDefaultFilters() });
    assert.ok(html.includes('data-sttg-act="like"'));
    assert.ok(html.includes('is-liked'));
    assert.ok(!html.includes('<script>'));
});

test('15. Мульти-превью v2 (files.previews[]), обратная совместимость с previewDesktop/previewMobile и счётчик «2 / 5»', () => {
    const legacy = normalizeThemePreviews(
        {
            previewDesktop: 'themes/old/pc.webp',
            previewMobile: 'themes/old/mob.webp',
        },
        './'
    );
    assert.equal(legacy.previews.length, 2);
    assert.equal(legacy.previews[0].kind, 'desktop');
    assert.equal(legacy.previews[1].kind, 'mobile');
    assert.equal(legacy.previewDesktop, './themes/old/pc.webp');
    assert.equal(legacy.previewMobile, './themes/old/mob.webp');
    assert.equal(legacy.splash, null);

    const cat = normalizeCatalog(
        {
            schemaVersion: 2,
            themes: [
                {
                    id: 'multi-prev-theme',
                    title: 'Ночная чайная',
                    author: { id: 'tea', name: 'Tea', handle: '@tea' },
                    styles: ['cozy'],
                    colors: ['amber'],
                    files: {
                        themeJson: 'themes/multi/theme.json',
                        previews: [
                            { kind: 'desktop', type: 'image', src: 'themes/multi/p1.webp' },
                            { kind: 'mobile', type: 'image', src: 'themes/multi/p2.webp' },
                            { kind: 'other', type: 'image', src: 'themes/multi/p3.webp' },
                            { kind: 'other', type: 'image', src: 'themes/multi/p4.webp' },
                            { kind: 'other', type: 'video', src: 'themes/multi/p5.webm', poster: 'themes/multi/p5-poster.webp' },
                            { kind: 'splash', type: 'video', src: 'themes/multi/splash.mp4' },
                        ],
                    },
                },
            ],
        },
        './'
    );
    const theme = cat.themes[0];
    assert.equal(theme.files.previewDesktop, './themes/multi/p1.webp');
    assert.equal(theme.files.previewMobile, './themes/multi/p2.webp');
    assert.equal(theme.features.hasSplash, true);

    const media = getThemeMedia(theme);
    assert.equal(media.previews.length, 5);
    assert.ok(media.splash && media.splash.type === 'video' && media.splash.src === './themes/multi/splash.mp4');

    const detailHtml = renderDetailDrawerHtml(theme, cat.themes, {
        mode: 'st',
        skin: 'sketch',
        detailThemeId: 'multi-prev-theme',
        detailFrame: 'desktop',
        detailTab: 'previews',
        detailMediaIndex: 1,
        cardFrameMap: {},
        activeStThemeName: '',
        installedMap: {},
        seenIds: new Set(),
    });
    assert.ok(detailHtml.includes('2 / 5'), 'Должен отображаться счётчик «2 / 5»');
    assert.ok(detailHtml.includes('data-sttg-act="detail-media-step"'), 'Должны быть стрелки листания превью');
    assert.ok(detailHtml.includes('data-sttg-swipe="detail-media"'), 'Должен быть хук свайпа на сцене превью');
    assert.ok(detailHtml.includes('data-sttg-act="zoom-image"'), 'Полноэкранный зум картинки поверх витрины сохранён');
    assert.equal((detailHtml.match(/data-sttg-act="detail-media-go"/g) || []).length, 5, 'В ленте должно быть 5 миниатюр');
    assert.equal((detailHtml.match(/<video\b/g) || []).length, 0, 'Пока открыт кадр-картинка, ни одно <video> не должно создаваться');
    assert.ok(detailHtml.includes('loading="lazy"'), 'Картинки превью должны грузиться с loading="lazy"');
});

test('16. Превью заставки (видео mp4/webm и картинка), бейдж «Заставка ▶» и строгий белый список медиа-URL', () => {
    assert.equal(sanitizeMediaUrl('https://cdn.example.com/splash.mp4', 'video'), 'https://cdn.example.com/splash.mp4');
    assert.equal(sanitizeMediaUrl('themes/demo/splash.webm?v=2', 'video'), 'themes/demo/splash.webm?v=2');
    assert.equal(sanitizeMediaUrl('themes/demo/splash.avi', 'video'), '');
    assert.equal(sanitizeMediaUrl('themes/demo/splash.svg', 'video'), '');
    assert.equal(sanitizeMediaUrl('data:video/mp4;base64,AAAA', 'video'), '');
    assert.equal(sanitizeMediaUrl('data:image/png;base64,iVBORw0KGgo=', 'video', { allowDataImage: true }), '');
    assert.equal(sanitizeMediaUrl('http://evil.example.com/splash.mp4', 'video', { allowLocalHttp: true }), '');
    assert.equal(sanitizeMediaUrl('javascript:alert(1)//.mp4', 'video'), '');
    assert.equal(sanitizeMediaUrl('../secret/splash.mp4', 'video'), '');

    const cat = normalizeCatalog(
        {
            schemaVersion: 2,
            themes: [
                {
                    id: 'splash-vid',
                    title: 'Тема с видео-заставкой',
                    author: { id: 'a1', name: 'A1', handle: '@a1' },
                    files: {
                        previews: [
                            { kind: 'desktop', type: 'image', src: 'themes/sv/pc.webp' },
                            { kind: 'splash', type: 'video', src: 'themes/sv/intro.mp4' },
                            { kind: 'other', type: 'video', src: 'javascript:evil()//.mp4' },
                            { kind: 'other', type: 'video', src: 'themes/sv/bad.mkv' },
                        ],
                    },
                },
            ],
        },
        './'
    );
    const t = cat.themes[0];
    assert.equal(t.files.previews.length, 2, 'Опасные и не-mp4/webm видео должны быть отброшены нормализатором');

    const cards = groupThemesIntoCards(cat.themes);
    const cardHtml = renderThemeCardHtml(cards[0], {
        mode: 'web',
        cardFrameMap: {},
        activeStThemeName: '',
        installedMap: {},
        seenIds: new Set(),
    });
    assert.ok(cardHtml.includes('Заставка ▶'), 'На карточке с превью заставки должен быть бейдж «Заставка ▶»');
    assert.ok(cardHtml.includes('data-detail-tab="splash"'));

    const splashDetailHtml = renderDetailDrawerHtml(t, cat.themes, {
        mode: 'web',
        detailTab: 'splash',
        detailFrame: 'desktop',
        detailMediaIndex: 0,
        activeStThemeName: '',
        installedMap: {},
    });
    assert.ok(
        /<video[^>]*\bmuted\b[^>]*\bloop\b[^>]*\bplaysinline\b[^>]*\bcontrols\b[^>]*\bpreload="metadata"/.test(splashDetailHtml),
        'Видео заставки должно рендериться с muted loop playsinline controls preload="metadata"'
    );
    assert.ok(splashDetailHtml.includes('src="./themes/sv/intro.mp4"'));
});

test('17. Свои цвета из catalog.colors[] в фильтре и theme.customColors[] в палитре с защитой от XSS', () => {
    const rawCat = {
        schemaVersion: 2,
        colors: [
            { id: 'matcha-tea', label: 'Матча <img src=x onerror=PWN>', hex: '#7aa874' },
            { id: 'red', label: 'Попытка подменить базовый', hex: '#00ff00' },
            { id: 'bad-hex', label: 'Битый цвет', hex: 'red;position:fixed' },
        ],
        themes: [
            {
                id: 'matcha-room',
                title: 'Матча и дождь',
                author: { id: 'm', name: 'M', handle: '@m' },
                colors: ['green', 'matcha-tea'],
                customColors: [
                    { id: 'matcha-tea', label: 'Матча', hex: '#7aa874' },
                    { label: 'Пыльная роза "xss"', hex: '#d8a1b2' },
                ],
                files: { previewDesktop: 'themes/m/pc.webp' },
            },
            {
                id: 'plain-dark',
                title: 'Просто тёмная',
                author: { id: 'm', name: 'M', handle: '@m' },
                colors: ['dark'],
                files: { previewDesktop: 'themes/d/pc.webp' },
            },
        ],
    };
    const cat = normalizeCatalog(rawCat, './');
    assert.equal(cat.colors.length, 1);
    assert.equal(cat.colors[0].id, 'matcha-tea');

    const resolvedColors = resolveCatalogColors(cat);
    assert.ok(resolvedColors.colorFilters.some(c => c.id === 'matcha-tea' && c.hex === '#7aa874'));
    assert.equal(resolvedColors.colorFilters.find(c => c.id === 'red')?.swatch, '#cf3e3e');

    const filtered = filterAndSortThemes(cat.themes, Object.assign(createDefaultFilters(), { color: 'matcha-tea' }));
    assert.equal(filtered.length, 1);
    assert.equal(filtered[0].id, 'matcha-room');

    const fullHtml = renderFullShowcaseHtml(cat, {
        mode: 'web',
        skin: 'sketch',
        activeTab: 'showcase',
        sourcePanelOpen: false,
        detailThemeId: 'matcha-room',
        detailFrame: 'desktop',
        detailTab: 'previews',
        detailMediaIndex: 0,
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
    });
    assert.ok(fullHtml.includes('data-color="matcha-tea"'), 'Кружок нового цвета должен появиться в фильтре цветов');
    assert.ok(fullHtml.includes('#d8a1b2'), 'Свой цвет темы customColors должен отображаться в палитре');
    assert.ok(!fullHtml.includes('<img src=x onerror=PWN>'), 'XSS в названии цвета должен быть экранирован');
});

test('18. Произвольные новые серии из перекрасов (разные мульти-превью и разные заставки у каждого варианта)', () => {
    const cat = normalizeCatalog(
        {
            schemaVersion: 2,
            themes: [
                {
                    id: 'aurora-ice',
                    title: 'Аврора · Лёд',
                    author: { id: 'fox', name: 'Fox', handle: '@fox' },
                    series: { id: 'aurora-pack', title: 'Аврора', variantLabel: 'Лёд', variantColor: '#8ecae6', order: 1 },
                    colors: ['blue'],
                    files: {
                        previews: [
                            { kind: 'desktop', type: 'image', src: 'themes/aurora-ice/pc.webp' },
                            { kind: 'mobile', type: 'image', src: 'themes/aurora-ice/mob.webp' },
                            { kind: 'splash', type: 'video', src: 'themes/aurora-ice/splash.webm' },
                        ],
                    },
                },
                {
                    id: 'aurora-rose',
                    title: 'Аврора · Роза',
                    author: { id: 'fox', name: 'Fox', handle: '@fox' },
                    series: { id: 'aurora-pack', title: 'Аврора', variantLabel: 'Роза', variantColor: '#f2a7bd', order: 2 },
                    colors: ['red'],
                    files: {
                        previews: [
                            { kind: 'desktop', type: 'image', src: 'themes/aurora-rose/pc-1.webp' },
                            { kind: 'other', type: 'image', src: 'themes/aurora-rose/pc-2.webp' },
                            { kind: 'other', type: 'image', src: 'themes/aurora-rose/pc-3.webp' },
                            { kind: 'splash', type: 'image', src: 'themes/aurora-rose/splash.webp' },
                        ],
                    },
                },
            ],
        },
        './'
    );

    const cardsFirst = groupThemesIntoCards(cat.themes, { selectedVariantBySeries: {} });
    assert.equal(cardsFirst.length, 1);
    assert.equal(cardsFirst[0].kind, 'series');
    assert.equal(cardsFirst[0].variants.length, 2);
    assert.equal(cardsFirst[0].activeTheme.id, 'aurora-ice');

    const cardsSecond = groupThemesIntoCards(cat.themes, {
        selectedVariantBySeries: { 'aurora-pack': 'aurora-rose' },
    });
    assert.equal(cardsSecond[0].activeTheme.id, 'aurora-rose');
    const secondCardHtml = renderThemeCardHtml(cardsSecond[0], {
        mode: 'web',
        cardFrameMap: {},
        activeStThemeName: '',
        installedMap: {},
        seenIds: new Set(),
    });
    assert.ok(secondCardHtml.includes('./themes/aurora-rose/pc-1.webp'));
    assert.ok(secondCardHtml.includes('Заставка ▶'));

    const detailIce = renderDetailDrawerHtml(cat.themes[0], cat.themes, { mode: 'web', detailTab: 'splash', installedMap: {} });
    const detailRose = renderDetailDrawerHtml(cat.themes[1], cat.themes, { mode: 'web', detailTab: 'splash', installedMap: {} });
    assert.ok(detailIce.includes('<video') && detailIce.includes('./themes/aurora-ice/splash.webm'));
    assert.ok(!detailRose.includes('<video') && detailRose.includes('./themes/aurora-rose/splash.webp'));
});

async function testAsync(name, fn) {
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
}

test('19. Форма заявки v2: нормализация ТГК (@x / t.me/x -> https://t.me/x), контакта @ник, HEX и /api/config', () => {
    assert.equal(normalizeTgChannel('@sillysloppy'), 'https://t.me/sillysloppy');
    assert.equal(normalizeTgChannel('t.me/sillysloppy'), 'https://t.me/sillysloppy');
    assert.equal(normalizeTgChannel('telegram.me/sillysloppy'), 'https://t.me/sillysloppy');
    assert.equal(normalizeTgChannel('http://t.me/sillysloppy'), 'https://t.me/sillysloppy');
    assert.equal(normalizeTgChannel('https://t.me/sillysloppy'), 'https://t.me/sillysloppy');
    assert.equal(normalizeTgChannel('javascript:alert(1)'), '');
    assert.equal(normalizeTgChannel('@ab'), '');

    assert.equal(normalizeContact('@sloppy_fox'), '@sloppy_fox');
    assert.equal(normalizeContact('sloppy_fox'), '@sloppy_fox');
    assert.equal(normalizeContact('https://t.me/sloppy_fox'), '@sloppy_fox');
    assert.equal(normalizeContact('@bad'), '');
    assert.equal(normalizeContact('@"><script>'), '');

    assert.equal(normalizeHex('#F2A7BD'), '#f2a7bd');
    assert.equal(normalizeHex('abc'), '#aabbcc');
    assert.equal(normalizeHex('#12345'), '');

    const merged = mergeSubmitConfig({
        submitUrl: 'javascript:evil()',
        botUrl: 'https://t.me/SloppyHelper_bot',
        limits: { maxVariants: 4, maxPreviewBytes: -10 },
        categories: [{ id: 'noir-club', label: 'Нуар' }, { id: '<bad>', label: 'x' }],
        colors: [{ id: 'mint', label: 'Мятный', hex: '#7fb7a4' }],
    });
    assert.equal(merged.submitUrl, SUBMIT_CONFIG.submitUrl);
    assert.equal(merged.limits.maxVariants, 4);
    assert.equal(merged.limits.maxPreviewBytes, SUBMIT_CONFIG.limits.maxPreviewBytes);
    assert.equal(merged.categories.length, 1);
    assert.equal(merged.colors[0].hex, '#7fb7a4');
});

test('20. Форма заявки v2: инлайн (+) категорий и цветов, telegram-web-app.js только в miniapp и 4 вкладки в расширении', () => {
    const draft = createSubmitDraft();
    const matchBase = addCustomCategory(draft, 'Минимализм');
    assert.equal(matchBase.ok, true);
    assert.equal(matchBase.matched, 'minimalism');
    assert.deepEqual(draft.styles, ['minimalism']);
    assert.deepEqual(draft.customCategories, []);

    assert.equal(addCustomCategory(draft, 'а').ok, false);
    assert.equal(addCustomCategory(draft, '  Нуар / Детектив  ').ok, true);
    assert.equal(addCustomCategory(draft, 'Космо-опера').ok, true);
    assert.equal(addCustomCategory(draft, 'нуар / детектив').ok, false);
    assert.deepEqual(draft.customCategories, ['Нуар / Детектив', 'Космо-опера']);
    removeCustomCategory(draft, 0);
    assert.deepEqual(draft.customCategories, ['Космо-опера']);

    assert.equal(addCustomColor(draft, { label: '', hex: '#7fb7a4' }).ok, false);
    assert.equal(addCustomColor(draft, { label: 'Мятный', hex: 'not-hex' }).ok, false);
    assert.equal(addCustomColor(draft, { label: 'Мятный', hex: '7FB7A4' }).ok, true);
    assert.equal(addCustomColor(draft, { label: 'Лавандовый', hex: '#b8a1e3' }).ok, true);
    assert.equal(addCustomColor(draft, { label: 'Другой мятный', hex: '#7fb7a4' }).ok, false);
    removeCustomColor(draft, 0);
    assert.equal(draft.customColors.length, 1);

    const siteHtml = fs.readFileSync(path.join(REPO_ROOT, 'site', 'index.html'), 'utf8');
    const miniHtml = fs.readFileSync(path.join(REPO_ROOT, 'site', 'miniapp', 'index.html'), 'utf8');
    assert.ok(siteHtml.includes('id="submit"'));
    assert.equal(siteHtml.includes('data-submit-form'), false, 'На главном сайте не должно быть инлайн-формы data-submit-form');
    assert.ok(siteHtml.includes('Sloppy Helper Bot'));
    assert.ok(siteHtml.includes('mobile-nav-btn') && siteHtml.includes('mobile-nav-menu'));
    assert.equal(siteHtml.includes('telegram-web-app.js'), false);
    assert.ok(miniHtml.includes('https://telegram.org/js/telegram-web-app.js'));
    assert.ok(miniHtml.includes('data-miniapp-form'), 'В Mini App должна оставаться форма data-miniapp-form');

    const extHtml = renderFullShowcaseHtml(normalizeCatalog({ schemaVersion: 2, themes: [] }, './'), {
        mode: 'st',
        skin: 'sketch',
        activeTab: 'showcase',
        filters: createDefaultFilters(),
        installedMap: {},
        seenIds: new Set(),
        subscribedAuthors: new Set(),
        settings: {},
    });
    assert.equal(extHtml.includes('data-tab="submit"'), false, 'В расширении нет вкладки отправки');
    assert.ok(extHtml.includes('data-tab="wallpapers"'), 'В расширении должна быть вкладка Обои');
    assert.ok(extHtml.includes('Мои темы'), 'В расширении должна быть вкладка Мои темы');
});

await testAsync('21. Форма заявки v2: лимиты файлов, перекрасы, валидация site/miniapp, сборка multipart/form-data и живое превью', async () => {
    assert.equal(checkPreviewFile({ name: 'pc.webp', type: 'image/webp', size: 400_000 }), '');
    assert.ok(checkPreviewFile({ name: 'anim.gif', type: 'image/gif', size: 100_000 }).includes('PNG, JPEG или WebP'));
    assert.ok(checkPreviewFile({ name: 'huge.png', type: 'image/png', size: 6 * 1024 * 1024 }).includes('5.0 МБ'));

    assert.equal(checkSplashFile({ name: 'intro.mp4', type: 'video/mp4', size: 12 * 1024 * 1024 }).type, 'video');
    assert.equal(checkSplashFile({ name: 'intro.mp4', type: 'video/mp4', size: 12 * 1024 * 1024 }).error, '');
    assert.ok(checkSplashFile({ name: 'too-big.webm', type: 'video/webm', size: 22 * 1024 * 1024 }).error.includes('20 МБ'));
    assert.ok(checkSplashFile({ name: 'bad.mkv', type: 'video/x-matroska', size: 100_000 }).error.length > 0);

    const dirtyThemeBlob = new Blob(
        [JSON.stringify({ name: 'Ночной сад', custom_css: '@import url("https://evil.example/x.css"); .mes { color: #f4ede6; }' })],
        { type: 'application/json' }
    );
    dirtyThemeBlob.name = 'night-garden.json';
    const checkedTheme = await readThemeFile(dirtyThemeBlob);
    assert.equal(checkedTheme.error, '');
    assert.equal(checkedTheme.stName, 'Ночной сад');
    assert.ok(checkedTheme.warnings.length >= 1);

    const brokenBlob = new Blob(['{not-json'], { type: 'application/json' });
    brokenBlob.name = 'broken.json';
    assert.ok((await readThemeFile(brokenBlob)).error.includes('не валидный JSON'));

    const draft = createSubmitDraft();
    draft.title = 'Лунная чернильница <img src=x onerror=PWN>';
    draft.authorName = 'Слопи';
    draft.authorUrl = '@sillysloppy';
    draft.styles = ['gothic'];
    addCustomCategory(draft, 'Ночной скетч');
    addCustomColor(draft, { label: 'Сливовый', hex: '#4a3550' });
    draft.animated = true;

    const v0 = draft.variants[0];
    v0.label = 'Клубничный';
    v0.colorHex = '#f2a7bd';
    v0.theme = checkedTheme;
    const img1 = new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' });
    const img2 = new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' });
    const vid = new Blob([new Uint8Array([0, 0, 0, 24])], { type: 'video/mp4' });
    v0.previews.push(
        { id: 'p1', file: img1, name: 'pc.png', size: img1.size, kind: 'desktop', url: '' },
        { id: 'p2', file: img2, name: 'phone.png', size: img2.size, kind: 'mobile', url: '' }
    );
    v0.splash = { file: vid, name: 'splash.mp4', size: vid.size, type: 'video', url: '' };

    const v1 = addVariant(draft);
    assert.ok(v1);
    v1.label = 'Ледяной';
    v1.colorHex = '#b8d4ea';
    v1.theme = themeEntryFromObject({ name: 'Лунная чернильница · Ледяной', custom_css: '.mes { opacity: 0.96; }' });
    v1.previews.push({ id: 'p3', file: img1, name: 'ice-pc.png', size: img1.size, kind: 'desktop', url: '' });

    assert.equal(validateDraft(draft, { source: 'site' }).ok, false);
    assert.ok(validateDraft(draft, { source: 'site' }).errors.some(e => e.field === 'contact'));
    assert.equal(validateDraft(draft, { source: 'miniapp' }).ok, true);

    draft.contact = 'sloppy_author';
    assert.equal(validateDraft(draft, { source: 'site' }).ok, true);

    const entries = [];
    class MockFormData {
        append(k, v, filename) {
            entries.push({ k, v, filename });
        }
    }
    buildSubmitFormData(draft, { source: 'miniapp', initData: 'query_id=AAH_signed', FormDataImpl: MockFormData });
    const byKey = Object.fromEntries(entries.map(e => [e.k, e]));
    assert.equal(byKey.source.v, 'miniapp');
    assert.equal(byKey.website.v, '');
    assert.equal(byKey.initData.v, 'query_id=AAH_signed');
    assert.ok(byKey.v0_theme && byKey.v0_preview_0 && byKey.v0_preview_1 && byKey.v0_splash);
    assert.ok(byKey.v1_theme && byKey.v1_preview_0 && !byKey.v1_splash);

    const parsedMeta = JSON.parse(byKey.meta.v);
    assert.equal(parsedMeta.authorUrl, 'https://t.me/sillysloppy');
    assert.equal(parsedMeta.contact, '');
    assert.deepEqual(parsedMeta.suggestedCategories, ['Ночной скетч']);
    assert.deepEqual(parsedMeta.customColors, [{ label: 'Сливовый', hex: '#4a3550' }]);
    assert.equal(parsedMeta.variants.length, 2);

    const siteMeta = buildSubmitMeta(draft, { source: 'site' });
    assert.equal(siteMeta.contact, '@sloppy_author');

    const packV2 = await buildThemePackV2(draft, { source: 'site' });
    assert.equal(packV2.packFormat, 'themateka-pack/v2');
    assert.equal(packV2.variants.length, 2);

    const pvHtml = renderSubmitPreviewHtml(draft);
    assert.ok(pvHtml.includes('href="https://t.me/sillysloppy"') && pvHtml.includes('✈ ТГК ↗'));
    assert.ok(pvHtml.includes('#f2a7bd') && pvHtml.includes('#b8d4ea'));
    assert.ok(pvHtml.includes('заставка ▶'));
    assert.equal(pvHtml.includes('<img src=x onerror=PWN>'), false);

    assert.equal(removeVariant(draft, v1.id), true);
    assert.equal(removeVariant(draft, v0.id), false);
});

test('22. Mini App: разбор токена ?t=rt1..., компактный спойлер превью compactMobilePreview и iOS WKWebView фиксы', () => {
    const b64u = obj => Buffer.from(JSON.stringify(obj), 'utf8').toString('base64url');
    const fakeSig = 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90';

    const validToken = `rt1.${b64u({ uid: 123456789, un: '@sillysloppy', fn: 'Слопи 🦊', iat: 1700000000, exp: 1900000000 })}.${fakeSig}`;
    assert.deepEqual(parseMiniAppToken(validToken), { uid: 123456789, un: 'sillysloppy', fn: 'Слопи 🦊' });

    const noUnToken = `rt1.${b64u({ uid: 42, fn: 'Лисичка' })}.${fakeSig}`;
    assert.deepEqual(parseMiniAppToken(noUnToken), { uid: 42, un: '', fn: 'Лисичка' });

    assert.equal(parseMiniAppToken(''), null);
    assert.equal(parseMiniAppToken(null), null);
    assert.equal(parseMiniAppToken('query_id=AAH_not_rt1'), null);
    assert.equal(parseMiniAppToken(`rt2.${b64u({ uid: 1 })}.${fakeSig}`), null);
    assert.equal(parseMiniAppToken(`rt1.${b64u({ uid: 1 })}`), null);
    assert.equal(parseMiniAppToken(`rt1.!!!bad!!!.${fakeSig}`), null);
    assert.equal(parseMiniAppToken(`rt1.${b64u({ uid: 0, un: 'x' })}.${fakeSig}`), null);
    assert.equal(parseMiniAppToken(`rt1.${b64u({ uid: -5, un: 'x' })}.${fakeSig}`), null);
    assert.equal(parseMiniAppToken(`rt1.${b64u({ uid: 'abc' })}.${fakeSig}`), null);
    assert.equal(parseMiniAppToken(`rt1.${b64u({ uid: 10 })}.not-hex-sig`), null);

    const draft = createSubmitDraft();
    draft.title = 'Ночная сказка';
    const desktopAside = renderSubmitPreviewSectionHtml(draft, { compactMobilePreview: false });
    assert.ok(desktopAside.includes('tf-side-sticky'));
    assert.equal(desktopAside.includes('tf-pv-fold'), false);

    const closedFold = renderSubmitPreviewSectionHtml(draft, { compactMobilePreview: true, previewOpen: false });
    assert.ok(closedFold.includes('<details class="tf-pv-fold">'));
    assert.ok(closedFold.includes('<summary>👁 Посмотреть превью карточки</summary>'));
    assert.ok(closedFold.includes('Ночная сказка'));

    const openFold = renderSubmitPreviewSectionHtml(draft, { compactMobilePreview: true, previewOpen: true });
    assert.ok(openFold.includes('<details class="tf-pv-fold" open>'));

    // Проверяем сохранение открытого спойлера <details class="tf-pv-fold"> при перерисовке и fallback кнопки отправки
    const listeners = new Map();
    const foldEl = {
        open: false,
        matches: sel => sel === 'details.tf-pv-fold',
    };
    const barEl = { innerHTML: '' };
    const mockHost = {
        innerHTML: '',
        ownerDocument: { activeElement: null },
        contains: () => false,
        querySelector: sel => {
            if (sel === 'details.tf-pv-fold') return foldEl;
            if (sel === '[data-tf-part="bar"]') return barEl;
            return null;
        },
        querySelectorAll: () => [],
        addEventListener: (type, fn) => listeners.set(type, fn),
        removeEventListener: type => listeners.delete(type),
    };
    const dirtyEvents = [];
    const form = mountSubmitForm(mockHost, {
        source: 'miniapp',
        initData: validToken,
        telegramUser: { username: 'sillysloppy', first_name: 'Слопи' },
        hideSubmitButton: true,
        compactMobilePreview: true,
        onDirtyChange: v => dirtyEvents.push(v),
    });
    assert.ok(mockHost.innerHTML.includes('<details class="tf-pv-fold">'), 'Изначально спойлер превью закрыт');
    assert.equal(mockHost.innerHTML.includes('data-tf-act="submit"'), false, 'При активной MainButton кнопка скрыта');
    assert.equal(form.state.dirty, false);
    assert.deepEqual(dirtyEvents, []);

    // Открываем спойлер и перерисовываем форму (например, при загрузке /api/config)
    foldEl.open = true;
    listeners.get('toggle')?.({ target: foldEl });
    form.setConfig({ botUrl: 'https://t.me/SloppyHelper_bot' });
    assert.ok(mockHost.innerHTML.includes('<details class="tf-pv-fold" open>'), 'Открытое состояние спойлера сохраняется после render()');

    // При сбое MainButton обычная кнопка отправки становится видимой
    form.setHideSubmitButton(false);
    assert.ok(barEl.innerHTML.includes('data-tf-act="submit"'));
    form.destroy();

    // Проверяем HTML/JS/CSS Mini App для iOS WKWebView
    const miniHtml = fs.readFileSync(path.join(REPO_ROOT, 'site', 'miniapp', 'index.html'), 'utf8');
    const miniJs = fs.readFileSync(path.join(REPO_ROOT, 'site', 'miniapp', 'miniapp.js'), 'utf8');
    const formCss = fs.readFileSync(path.join(REPO_ROOT, 'site', 'submit-form.css'), 'utf8');

    assert.ok(miniHtml.includes('<html lang="ru" class="ma-html">'));
    assert.ok(miniHtml.includes('maximum-scale=1, user-scalable=no, viewport-fit=cover'));
    assert.ok(miniHtml.includes('<meta name="referrer" content="no-referrer" />'));
    assert.equal(miniHtml.includes('data-sketch='), false, 'В Mini App не должно быть data-sketch рамок');

    assert.ok(miniJs.includes('disableVerticalSwipes'));
    assert.ok(miniJs.includes('--ma-vh'));
    assert.ok(miniJs.includes('viewportChanged'));
    assert.ok(miniJs.includes('enableClosingConfirmation'));
    assert.ok(miniJs.includes('compactMobilePreview: true'));
    assert.ok(miniJs.includes('history.replaceState'));
    assert.ok(miniJs.includes('parseMiniAppToken'));
    assert.equal(/\binitSketches\s*\(/.test(miniJs), false, 'В miniapp.js не должно быть вызова initSketches()');

    assert.equal(checkCssBracesBalance(formCss).balanced, true, 'В site/submit-form.css должны быть сбалансированы скобки {}');
    assert.equal(formCss.includes('left: -200vw'), false, 'Honeypot .tf-hp не должен использовать left: -200vw');
    assert.ok(formCss.includes('font-size: 16px'));
    assert.ok(formCss.includes('overscroll-behavior-x: none'));
    assert.ok(formCss.includes('touch-action: pan-y'));
    assert.ok(formCss.includes('scroll-margin-bottom: 140px'));
    assert.ok(formCss.includes('@media (hover: none)'));
});

test('23. Регрессии безопасности (sec-hardener): CSS hex-эскейпы, image-set(), base64 SVG, #t=rt1., no-referrer, safeBlob, doodles, паритет src/ ↔ site/', () => {
    // 1. Hex-эскейпы внутри url(...) (в кавычках и без) и hasObfuscatedThreat
    const hexHttpsQuoted = sanitizeThemeCss(`.a { background: url("\\68 ttps://evil.test/px.png"); }`);
    assert.ok(hexHttpsQuoted.warnings.length > 0, '\\68 ttps:// в кавычках должен давать предупреждение');
    assert.equal(/evil\.test/i.test(hexHttpsQuoted.css), false, '\\68 ttps:// должен быть нейтрализован');

    const hexHttpsUnquoted = sanitizeThemeCss(`.a { background: url(\\68 ttps://evil.test/px.png); }`);
    assert.ok(hexHttpsUnquoted.warnings.length > 0);
    assert.equal(/evil\.test/i.test(hexHttpsUnquoted.css), false);

    const hexProtoRel = sanitizeThemeCss(`.a { background: url("\\2f /evil.test/px.png"); }`);
    assert.ok(hexProtoRel.warnings.length > 0);
    assert.equal(/evil\.test/i.test(hexProtoRel.css), false);

    const hexDataHtml = sanitizeThemeCss(`.a { background: url("\\64 ata:text/html,<script>alert(1)</script>"); }`);
    assert.ok(hexDataHtml.warnings.length > 0);
    assert.equal(/text\/html/i.test(hexDataHtml.css), false);

    // 2. image-set() и -webkit-image-set() с внешними строковыми URL / data:text/html / обфускацией
    const imgSetExt = sanitizeThemeCss(`.b { background-image: image-set("https://evil.test/a.png" 1x, "https://evil.test/b.png" 2x); }`);
    assert.ok(imgSetExt.warnings.length > 0);
    assert.equal(/evil\.test/i.test(imgSetExt.css), false);

    const wkImgSetObf = sanitizeThemeCss(`.b { background-image: -webkit-image-set("\\68 ttps://evil.test/a.png" 1x); }`);
    assert.ok(wkImgSetObf.warnings.length > 0);
    assert.equal(/evil\.test/i.test(wkImgSetObf.css), false);

    const imgSetHtml = sanitizeThemeCss(`.b { background-image: image-set("data:text/html,<h1>x</h1>" 1x); }`);
    assert.ok(imgSetHtml.warnings.length > 0);
    assert.equal(/text\/html/i.test(imgSetHtml.css), false);

    const imgSetSafe = sanitizeThemeCss(`.b { background-image: image-set("local-bg.webp" 1x); }`);
    assert.equal(imgSetSafe.warnings.length, 0);
    assert.ok(imgSetSafe.css.includes('local-bg.webp'));

    // 3. data:image/svg+xml;base64,... с <script> / onload= / <foreignObject> vs чистый SVG
    const badSvgScript = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>').toString('base64');
    const badSvgOnload = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"></svg>').toString('base64');
    const badSvgFo = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><foreignObject><div>x</div></foreignObject></svg>').toString('base64');
    const goodSvg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><circle cx="5" cy="5" r="4" fill="#fff"/></svg>').toString('base64');

    for (const b64 of [badSvgScript, badSvgOnload, badSvgFo]) {
        const res = sanitizeThemeCss(`.c { background: url("data:image/svg+xml;base64,${b64}"); }`);
        assert.ok(res.warnings.length > 0, 'Опасный base64 SVG должен блокироваться');
        assert.equal(res.css.includes(b64), false);
    }
    const cleanSvgRes = sanitizeThemeCss(`.c { background: url("data:image/svg+xml;base64,${goodSvg}"); }`);
    assert.equal(cleanSvgRes.warnings.length, 0, 'Чистый base64 SVG должен проходить');
    assert.ok(cleanSvgRes.css.includes(goodSvg));

    // 4. Парсинг токена #t=rt1. из фрагмента (с фолбэком на ?t=rt1.) и очистка URL
    const sampleToken = `rt1.${Buffer.from(JSON.stringify({ uid: 777, un: 'fox', fn: 'Лиса' })).toString('base64url')}.${'a'.repeat(64)}`;
    const fromHash = extractMiniAppTokenFromLocation(`#t=${encodeURIComponent(sampleToken)}`, '?startapp=submit');
    assert.equal(fromHash.token, sampleToken);
    assert.equal(fromHash.fromHash, true);
    assert.equal(fromHash.cleanSearch, '?startapp=submit');
    assert.equal(fromHash.cleanHash, '');
    assert.deepEqual(parseMiniAppToken(fromHash.token), { uid: 777, un: 'fox', fn: 'Лиса' });

    const fromQueryFallback = extractMiniAppTokenFromLocation('', `?t=${encodeURIComponent(sampleToken)}&startapp=submit`);
    assert.equal(fromQueryFallback.token, sampleToken);
    assert.equal(fromQueryFallback.fromHash, false);
    assert.equal(fromQueryFallback.cleanSearch, '?startapp=submit');
    assert.equal(fromQueryFallback.cleanHash, '');

    // 5. Проверка referrerpolicy="no-referrer", meta referrer в site/index.html и паритета копий src/ === site/
    const siteHtml = fs.readFileSync(path.join(REPO_ROOT, 'site', 'index.html'), 'utf8');
    assert.ok(siteHtml.includes('<meta name="referrer" content="no-referrer" />'));

    const submitCfgSrc = fs.readFileSync(path.join(REPO_ROOT, 'site', 'js', 'submit-config.js'), 'utf8');
    assert.ok(submitCfgSrc.includes("referrerPolicy: 'no-referrer'"));

    const stBridgeSrc = fs.readFileSync(path.join(REPO_ROOT, 'src', 'st-bridge.js'), 'utf8');
    assert.ok(stBridgeSrc.includes("referrerPolicy: 'no-referrer'"));
    assert.ok(stBridgeSrc.includes('ALLOWED_WALLPAPER_MIME_TO_EXT'));
    assert.ok(stBridgeSrc.includes('ALLOWED_WALLPAPER_EXT_RE'));

    const submitFormSrc = fs.readFileSync(path.join(REPO_ROOT, 'site', 'js', 'submit-form.js'), 'utf8');
    assert.ok(submitFormSrc.includes('/^blob:https?:\\/\\/[^\\s"\'<>]+$/i'));

    const pairs = [
        ['src/security.js', 'site/lib/security.js'],
        ['src/catalog-core.js', 'site/lib/catalog-core.js'],
        ['src/ui-icons.js', 'site/lib/ui-icons.js'],
        ['src/local-themes.js', 'site/lib/local-themes.js'],
        ['src/doodles.js', 'site/js/doodles.js'],
    ];
    for (const [a, b] of pairs) {
        const ba = fs.readFileSync(path.join(REPO_ROOT, a));
        const bb = fs.readFileSync(path.join(REPO_ROOT, b));
        assert.equal(Buffer.compare(ba, bb), 0, `Копия ${b} должна совпадать байт-в-байт с ${a}`);
    }
});

test('24. Время суток на сайте: getTimeOfDaySlot (утро/день/вечер/ночь), фолбэк mascot-hero-${slot}, слот mascot-moon-sleep и приветствия fx.js', () => {
    const atHour = h => new Date(2026, 5, 15, h, 30, 0);
    for (let h = 0; h < 24; h++) {
        const expected = h >= 5 && h <= 11 ? 'morning' : h >= 12 && h <= 17 ? 'day' : h >= 18 && h <= 22 ? 'evening' : 'night';
        assert.equal(getTimeOfDaySlot(atHour(h)), expected, `Час ${h}:00 должен относиться к слоту ${expected}`);
    }

    // Фолбэк mascot-hero-${slot} -> mascot-hero, если сезонный/суточный арт ещё не загружен
    const baseOnlyFiles = { 'mascot-hero': 'mascot-hero.webp' };
    for (const h of [7, 14, 20, 2]) {
        assert.equal(
            resolveArtUrl('mascot-hero', { timeAware: true, date: atHour(h) }, baseOnlyFiles),
            './art/mascot-hero.webp',
            `При отсутствии суточного арта (час ${h}) должен срабатывать плавный фолбэк на mascot-hero`
        );
    }

    // При наличии суточного арта выбирается mascot-hero-${slot}, иначе фолбэк на mascot-hero
    const partialTimeFiles = {
        'mascot-hero': 'mascot-hero.webp',
        'mascot-hero-morning': 'mascot-hero-morning.webp',
        'mascot-hero-night': 'mascot-hero-night.webp',
        'mascot-hero-evening': '../evil.png',
    };
    assert.equal(resolveArtUrl('mascot-hero', { timeAware: true, date: atHour(8) }, partialTimeFiles), './art/mascot-hero-morning.webp');
    assert.equal(resolveArtUrl('mascot-hero', { timeAware: true, date: atHour(15) }, partialTimeFiles), './art/mascot-hero.webp');
    assert.equal(resolveArtUrl('mascot-hero', { timeAware: true, date: atHour(20) }, partialTimeFiles), './art/mascot-hero.webp', 'Небезопасное имя файла отклоняется с фолбэком');
    assert.equal(resolveArtUrl('mascot-hero', { timeAware: true, date: atHour(23) }, partialTimeFiles), './art/mascot-hero-night.webp');
    assert.equal(resolveArtUrl('mascot-hero', { timeAware: false, date: atHour(8) }, partialTimeFiles), './art/mascot-hero.webp');

    // Проверка applyArt на DOM-моке: data-art-time="1" и опциональный слот mascot-moon-sleep на .splash-fox
    const makeClassList = () => {
        const set = new Set();
        return {
            add: c => set.add(c),
            remove: c => set.delete(c),
            has: c => set.has(c),
        };
    };
    const makeMockRoot = () => {
        const cradle = { classList: makeClassList() };
        const heroImg = {
            src: '',
            decoding: '',
            attrs: { 'data-art': 'mascot-hero', 'data-art-time': '1' },
            getAttribute(k) { return this.attrs[k] ?? null; },
            classList: makeClassList(),
            addEventListener() {},
        };
        const splashFox = {
            src: './art/mascot-sleep.webp',
            decoding: '',
            attrs: { src: './art/mascot-sleep.webp' },
            getAttribute(k) { return this.attrs[k] ?? null; },
            classList: makeClassList(),
            closest: sel => (sel === '.splash-cradle' ? cradle : null),
            addEventListener() {},
        };
        return {
            cradle,
            heroImg,
            splashFox,
            root: {
                querySelectorAll: sel => (sel === 'img[data-art]' ? [heroImg] : sel === '.splash-fox' ? [splashFox] : []),
            },
        };
    };

    const m1 = makeMockRoot();
    applyArt(m1.root, atHour(8), { 'mascot-hero': 'mascot-hero.webp' });
    assert.equal(m1.heroImg.src, './art/mascot-hero.webp');
    assert.equal(m1.splashFox.src, './art/mascot-sleep.webp');
    assert.equal(m1.cradle.classList.has('has-moon-art'), false);

    const m2 = makeMockRoot();
    applyArt(m2.root, atHour(8), {
        'mascot-hero': 'mascot-hero.webp',
        'mascot-hero-morning': 'mascot-hero-morning.webp',
        'mascot-moon-sleep': 'mascot-moon-sleep.webp',
    });
    assert.equal(m2.heroImg.src, './art/mascot-hero-morning.webp');
    assert.equal(m2.splashFox.src, './art/mascot-moon-sleep.webp');
    assert.equal(m2.cradle.classList.has('has-moon-art'), true);

    // Все 4 времени суток имеют живые подписи и приветствия помощницы
    for (const [h, slot] of [[8, 'morning'], [14, 'day'], [20, 'evening'], [2, 'night']]) {
        assert.equal(getTimeKicker(atHour(h)), TIME_KICKERS[slot]);
        assert.equal(getTimeGreeting(atHour(h)), TIME_GREETINGS[slot]);
        assert.ok(TIME_KICKERS[slot].length >= 10);
        assert.ok(TIME_GREETINGS[slot].length >= 20);
    }
    assert.equal(new Set(Object.values(TIME_KICKERS)).size, 4);
    assert.equal(new Set(Object.values(TIME_GREETINGS)).size, 4);

    // Разметка и стили сайта подключены
    const siteHtml = fs.readFileSync(path.join(REPO_ROOT, 'site', 'index.html'), 'utf8');
    const siteCss = fs.readFileSync(path.join(REPO_ROOT, 'site', 'styles.css'), 'utf8');
    assert.ok(siteHtml.includes('data-art="mascot-hero" data-art-time="1"'));
    assert.ok(siteCss.includes('.splash-cradle.has-moon-art .splash-moon'));
});

test('25. Полировка сайта: скетч-иконки ui-icons.js (0 эмодзи), «отслеживать», мобильное меню, фикс .persona', () => {
    const plane = icoPlaneSvg();
    const arrowUr = icoArrowUpRightSvg();
    const dl = icoDownloadSvg();
    const arrowR = icoArrowRightSvg();
    const heartEmpty = icoHeartSvg(false);
    const heartFull = icoHeartSvg(true);
    const star = icoStarSvg();

    assert.ok(plane.includes('ui-ico-plane') && plane.includes('aria-hidden="true"'));
    assert.ok(arrowUr.includes('ui-ico-arrow-ur') && arrowUr.includes('aria-hidden="true"'));
    assert.ok(dl.includes('ui-ico-dl') && dl.includes('aria-hidden="true"'));
    assert.ok(arrowR.includes('ui-ico-arrow-r') && arrowR.includes('aria-hidden="true"'));
    assert.ok(heartEmpty.includes('ui-ico-heart') && !heartEmpty.includes('is-filled'));
    assert.ok(heartFull.includes('ui-ico-heart is-filled'));
    assert.ok(star.includes('ui-ico-star'));

    const tgLink = renderSiteChannelLinkHtml('https://t.me/sillysloppy', 'sillysloppy');
    assert.ok(tgLink.includes('site-tgk-btn'));
    assert.ok(tgLink.includes('ui-ico-plane') && tgLink.includes('ui-ico-arrow-ur'));
    assert.ok(tgLink.includes('<span>ТГК</span>'));
    assert.equal(/[✈↗]/.test(tgLink), false, 'В кнопке ТГК не должно быть системных эмодзи ✈ / ↗');

    const otherLink = renderSiteChannelLinkHtml('https://example.org/themes');
    assert.ok(otherLink.includes('<span>Канал</span>') && otherLink.includes('ui-ico-plane'));

    assert.equal(renderSiteChannelLinkHtml('javascript:alert(1)'), '');
    assert.equal(renderSiteChannelLinkHtml('data:text/html,<h1>x</h1>'), '');
    assert.equal(renderSiteChannelLinkHtml('http://insecure.example/x'), '');
    assert.equal(renderSiteChannelLinkHtml(''), '');

    const appJs = fs.readFileSync(path.join(REPO_ROOT, 'site', 'app.js'), 'utf8');
    const lbJs = fs.readFileSync(path.join(REPO_ROOT, 'site', 'js', 'lightbox.js'), 'utf8');
    const siteHtml = fs.readFileSync(path.join(REPO_ROOT, 'site', 'index.html'), 'utf8');
    const siteCss = fs.readFileSync(path.join(REPO_ROOT, 'site', 'styles.css'), 'utf8');

    assert.ok(appJs.includes('отслеживать') && appJs.includes('отслеживаю'));
    assert.equal(/следить|слежу|следишь/i.test(appJs), false, 'В site/app.js не должно остаться «следить/слежу»');
    assert.equal(appJs.includes('⬇'), false, 'В site/app.js не должно быть сырого ⬇');
    assert.ok(appJs.includes('renderSiteChannelLinkHtml') && appJs.includes('icoDownloadSvg'));
    assert.ok(lbJs.includes('renderSiteChannelLinkHtml') && lbJs.includes('icoDownloadSvg'));
    assert.equal(siteHtml.includes('submit-form.css'), false);
    assert.ok(siteHtml.includes('ui-ico-plane') && siteHtml.includes('ui-ico-star'));
    assert.ok(siteCss.includes('.mobile-nav-btn') && siteCss.includes('.mobile-nav-menu') && siteCss.includes('.site-tgk-btn'));
    assert.equal(checkCssBracesBalance(siteCss).balanced, true, 'В site/styles.css должны быть сбалансированы скобки {}');
});

test('26. Shadow DOM изоляция, скетч-редизайн витрины, снятие NEW, кнопки обоев и точки перекрасов', () => {
    // 1) 0 вхождений "уютные чаты" во всех файлах src/ и site/
    const textExts = new Set(['.js', '.mjs', '.css', '.json', '.html', '.md']);
    const srcAndSiteFiles = [
        ...walkFiles(path.join(REPO_ROOT, 'src')),
        ...walkFiles(path.join(REPO_ROOT, 'site')),
    ].filter(f => textExts.has(path.extname(f).toLowerCase()));
    for (const f of srcAndSiteFiles) {
        const content = fs.readFileSync(f, 'utf8');
        assert.equal(
            /уютные\s+чаты/i.test(content),
            false,
            `Найдено запрещённое "уютные чаты" в файле: ${path.relative(REPO_ROOT, f)}`
        );
    }

    // 2) Исчезновение бейджа NEW при seenIds.has(theme.id) === true и показ ● NEW при пустом seenIds
    const rawCat = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'site', 'catalog.json'), 'utf8'));
    const cat = normalizeCatalog(rawCat, './');
    const baseTheme = { ...cat.themes[0], isNew: true };
    const singleCard = groupThemesIntoCards([baseTheme], { allCatalogThemes: [baseTheme], expandSeries: true })[0];
    const cardState = {
        mode: 'st',
        installedMap: {},
        cardFrameMap: {},
        activeStThemeName: '',
        subscribedAuthors: new Set(),
        filters: createDefaultFilters(),
    };
    const unseenHtml = renderThemeCardHtml(singleCard, { ...cardState, seenIds: new Set() });
    const seenHtml = renderThemeCardHtml(singleCard, { ...cardState, seenIds: new Set([baseTheme.id]) });
    assert.ok(unseenHtml.includes('● NEW'), 'Когда seenIds пуст, на новой карточке должен быть ● NEW');
    assert.equal(seenHtml.includes('NEW'), false, 'Когда seenIds содержит theme.id, бейдж NEW должен исчезнуть');

    // 3) Shadow DOM хост sttgShadowHost / attachShadow в index.js и :host в style.css
    const indexJs = fs.readFileSync(path.join(REPO_ROOT, 'index.js'), 'utf8');
    const styleCss = fs.readFileSync(path.join(REPO_ROOT, 'style.css'), 'utf8');
    assert.ok(indexJs.includes('sttgShadowHost') && indexJs.includes('attachShadow'), 'В index.js должен быть Shadow DOM хост sttgShadowHost с attachShadow');
    assert.ok(styleCss.includes(':host'), 'В style.css должны быть правила :host для Shadow DOM');

    // 4) Действия с обоями и .sttg-detail-wp-card с <img> в renderDetailDrawerHtml, отсутствие toggle-wallpapers-default в renderBrowseTabHtml
    const wpTheme = cat.themes.find(t => getThemeWallpapers(t).length >= 2) || cat.themes[0];
    const detailHtml = renderDetailDrawerHtml(wpTheme, cat.themes, {
        mode: 'st',
        skin: 'sketch',
        detailThemeId: wpTheme.id,
        detailFrame: 'desktop',
        detailTab: 'previews',
        detailMediaIndex: 0,
        cardFrameMap: {},
        activeStThemeName: '',
        installedMap: {},
        seenIds: new Set(),
    });
    assert.ok(detailHtml.includes('data-sttg-act="apply-theme-with-wp"'), 'В деталях должна быть кнопка apply-theme-with-wp');
    assert.ok(detailHtml.includes('data-sttg-act="install-theme-no-wp"'), 'В деталях должна быть кнопка install-theme-no-wp');
    assert.ok(detailHtml.includes('data-sttg-act="download-theme-wallpapers"'), 'В деталях должна быть кнопка download-theme-wallpapers');
    assert.ok(detailHtml.includes('sttg-detail-wp-card') && /sttg-detail-wp-card[\s\S]*?<img\b/.test(detailHtml), 'В деталях должна быть карточка обоев .sttg-detail-wp-card с <img>');

    const browseHtml = renderBrowseTabHtml(cat, {
        mode: 'st',
        skin: 'sketch',
        filters: createDefaultFilters(),
        installedMap: {},
        cardFrameMap: {},
        activeStThemeName: '',
        seenIds: new Set(),
        subscribedAuthors: new Set(),
        selectedVariantBySeries: {},
        settings: {},
    });
    assert.equal(browseHtml.includes('toggle-wallpapers-default'), false, 'В renderBrowseTabHtml не должно быть toggle-wallpapers-default');

    // 5) Наличие <span class="sttg-variant-swatch" внутри .sttg-variant-dot
    const seriesCard = groupThemesIntoCards(cat.themes, { allCatalogThemes: cat.themes, expandSeries: false })
        .find(c => c.kind === 'series' && c.variants.length >= 2);
    assert.ok(seriesCard, 'Должна быть серия тем для проверки точек перекрасов');
    const seriesCardHtml = renderThemeCardHtml(seriesCard, { ...cardState, seenIds: new Set() });
    assert.ok(
        /class="sttg-variant-dot[^"]*"[^>]*>\s*<span class="sttg-variant-swatch"/.test(seriesCardHtml),
        'Внутри .sttg-variant-dot должен быть <span class="sttg-variant-swatch"'
    );
});

test('27. Классы Shadow DOM / футера / статистики / коллекции, байт-в-байт паритет security/catalog-core, 0 BOM и баланс {} в CSS', () => {
    const indexJs = fs.readFileSync(path.join(REPO_ROOT, 'index.js'), 'utf8');
    const styleCss = fs.readFileSync(path.join(REPO_ROOT, 'style.css'), 'utf8');
    const catalogCoreJs = fs.readFileSync(path.join(REPO_ROOT, 'src', 'catalog-core.js'), 'utf8');

    // Классы нового рендера и стилей
    assert.ok(indexJs.includes('sttg-shadow-wall') && styleCss.includes('.sttg-shadow-wall'), 'Класс .sttg-shadow-wall должен быть в index.js и style.css');
    assert.ok(indexJs.includes('sttg-card-footer') && styleCss.includes('.sttg-card-footer') && catalogCoreJs.includes('sttg-card-footer'), 'Класс .sttg-card-footer должен быть в index.js, style.css и src/catalog-core.js');
    assert.ok(indexJs.includes('sttg-stats-inline') && styleCss.includes('.sttg-stats-inline') && catalogCoreJs.includes('sttg-stats-inline'), 'Класс .sttg-stats-inline должен быть в index.js, style.css и src/catalog-core.js');
    assert.ok(styleCss.includes('.sttg-detail-left-col') && catalogCoreJs.includes('sttg-detail-left-col'), 'Класс .sttg-detail-left-col должен быть в style.css и src/catalog-core.js');
    assert.ok(catalogCoreJs.includes('sttg-card-meta-row'), 'Класс .sttg-card-meta-row должен быть в src/catalog-core.js');
    assert.ok(catalogCoreJs.includes('sttg-variants-bar'), 'Класс .sttg-variants-bar должен быть в src/catalog-core.js');
    assert.equal(catalogCoreJs.includes('sttg-card-folder-ear'), false, 'Ушка папки .sttg-card-folder-ear больше не должно быть');

    // Байт-в-байт совпадение src/ и site/lib/
    for (const mod of ['security.js', 'catalog-core.js']) {
        const srcBuf = fs.readFileSync(path.join(REPO_ROOT, 'src', mod));
        const siteBuf = fs.readFileSync(path.join(REPO_ROOT, 'site', 'lib', mod));
        assert.equal(Buffer.compare(srcBuf, siteBuf), 0, `Байт-в-байт несовпадение: src/${mod} !== site/lib/${mod}`);
    }

    // 0 UTF-8 BOM в ключевых файлах расширения
    const checkBomFiles = [
        path.join(REPO_ROOT, 'tests', 'showcase.test.mjs'),
        path.join(REPO_ROOT, 'index.js'),
        path.join(REPO_ROOT, 'style.css'),
        path.join(REPO_ROOT, 'src', 'security.js'),
        path.join(REPO_ROOT, 'src', 'catalog-core.js'),
        path.join(REPO_ROOT, 'site', 'lib', 'security.js'),
        path.join(REPO_ROOT, 'site', 'lib', 'catalog-core.js'),
        path.join(REPO_ROOT, 'site', 'catalog.json'),
    ];
    for (const f of checkBomFiles) {
        const buf = fs.readFileSync(f);
        const hasBom = buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf;
        assert.equal(hasBom, false, `Обнаружен UTF-8 BOM: ${path.relative(REPO_ROOT, f)}`);
    }

    // Баланс фигурных скобок {} в style.css
    const styleBal = checkCssBracesBalance(styleCss);
    assert.equal(styleBal.balanced, true, `Несбалансированы {} в style.css: ${styleBal.openCount} vs ${styleBal.closeCount}`);
});

test('28. Регрессия click-block: закрытый #sttgShadowHost полностью скрыт и не перехватывает клики', () => {
    const indexJs = fs.readFileSync(path.join(REPO_ROOT, 'index.js'), 'utf8');
    const styleCss = fs.readFileSync(path.join(REPO_ROOT, 'style.css'), 'utf8');

    const hostBlock = styleCss.match(/:host\s*\{([^}]*)\}/)?.[1] || '';
    const hostOpenBlock = styleCss.match(/:host\(\.is-open\)\s*\{([^}]*)\}/)?.[1] || '';
    const wallBlock = styleCss.match(/(?:^|\n)\.sttg-shadow-wall\s*\{([^}]*)\}/)?.[1] || '';
    const wallOpenBlock = styleCss.match(/:host\(\.is-open\)\s+\.sttg-shadow-wall\s*\{([^}]*)\}/)?.[1] || '';

    assert.match(hostBlock, /display:\s*none\s*!important/);
    assert.match(hostBlock, /width:\s*0\s*!important/);
    assert.match(hostBlock, /height:\s*0\s*!important/);
    assert.match(hostBlock, /pointer-events:\s*none\s*!important/);

    assert.match(hostOpenBlock, /display:\s*block\s*!important/);
    assert.match(hostOpenBlock, /width:\s*100vw\s*!important/);
    assert.match(hostOpenBlock, /height:\s*100dvh\s*!important/);
    assert.match(hostOpenBlock, /pointer-events:\s*auto\s*!important/);

    assert.match(wallBlock, /all:\s*initial\s*!important[\s\S]*pointer-events:\s*none\s*!important/);
    assert.match(wallOpenBlock, /pointer-events:\s*auto\s*!important/);

    assert.ok(
        indexJs.includes('all:initial!important;display:none!important;position:fixed!important;inset:0!important;width:0!important;height:0!important;pointer-events:none!important;z-index:2147483000!important;'),
        'syncShadowHostInlineStyle при закрытой витрине должен ставить display:none!important, width:0!important, height:0!important, pointer-events:none!important'
    );
    assert.ok(
        indexJs.includes('all:initial!important;display:block!important;position:fixed!important;inset:0!important;width:100vw!important;height:100dvh!important;transform:none!important;zoom:1!important;pointer-events:auto!important;z-index:2147483000!important;color-scheme:dark!important;'),
        'syncShadowHostInlineStyle при открытой витрине должен восстанавливать размеры и pointer-events:auto!important'
    );
    assert.ok(
        indexJs.includes(':host{all:initial!important;display:none!important;position:fixed!important;inset:0!important;width:0!important;height:0!important;pointer-events:none!important;z-index:2147483000!important;color-scheme:dark!important}:host(.is-open){display:block!important;width:100vw!important;height:100dvh!important;transform:none!important;zoom:1!important;pointer-events:auto!important}.sttg-shadow-wall{pointer-events:none!important}:host(.is-open) .sttg-shadow-wall{pointer-events:auto!important}'),
        'baseStyle в ensureShadowModalRoot должен скрывать закрытый хост и глушить pointer-events на .sttg-shadow-wall'
    );
});

test('29. Дизайн-полировка (craft-floor): 0 rotate(90deg), is-single у активной темы, pin в topbar, install-box без рамки', () => {
    const styleCss = fs.readFileSync(path.join(REPO_ROOT, 'style.css'), 'utf8');
    const catalogCoreJs = fs.readFileSync(path.join(REPO_ROOT, 'src', 'catalog-core.js'), 'utf8');

    assert.equal(/rotate\(\s*90deg\s*\)/i.test(styleCss), false, 'В style.css не должно быть rotate(90deg) на крестиках');
    assert.ok(catalogCoreJs.includes('is-single') && styleCss.includes('.sttg-card-wp-row.is-single'), 'Одиночная кнопка во втором ряду карточки должна иметь is-single на 100% ширины');
    assert.ok(catalogCoreJs.includes('sttg-detail-topbar-actions') && catalogCoreJs.includes('sttg-detail-pin-btn'), 'Кнопка «Закрепить за чатом» должна жить в .sttg-detail-topbar-actions');

    const topbarBlock = catalogCoreJs.slice(catalogCoreJs.indexOf('class="sttg-detail-topbar"'), catalogCoreJs.indexOf('class="sttg-detail-grid"'));
    assert.ok(catalogCoreJs.includes('const topbarPinBtnHtml =') && /sttg-detail-pin-btn[\s\S]{0,200}data-sttg-act="toggle-chat-bind"/.test(catalogCoreJs), 'topbarPinBtnHtml должен содержать toggle-chat-bind');
    assert.ok(topbarBlock.includes('topbarPinBtnHtml') || topbarBlock.includes('data-sttg-act="toggle-chat-bind"'), 'toggle-chat-bind (topbarPinBtnHtml) должен находиться внутри .sttg-detail-topbar');

    const installBoxIdx = catalogCoreJs.indexOf('class="sttg-detail-install-box"');
    const detailEndIdx = catalogCoreJs.indexOf('class="sttg-detail-overlay"');
    const installBoxSnippet = catalogCoreJs.slice(installBoxIdx, detailEndIdx);
    assert.equal(installBoxSnippet.includes('toggle-chat-bind'), false, 'toggle-chat-bind не должен оставаться внутри .sttg-detail-install-box');
    assert.ok(/\.sttg-detail-install-box[\s\S]*?background:\s*transparent\s*!important/.test(styleCss), '.sttg-detail-install-box должен быть без вложенной рамки и фона');
});

test('30. Новые контракты: 3 сортировки, без дубля «Аркан», stats fallback 0, палитра без #hex, превью авторов, одиночные скетч-кнопки и паритет', () => {
    // 1. SORT_OPTIONS: ровно newest, popular, title (сначала новые, популярные, от А до Я)
    const ids = SORT_OPTIONS.map(o => o.id);
    assert.deepEqual(ids, ['newest', 'popular', 'title']);
    assert.deepEqual(SORT_OPTIONS.map(o => o.label), ['сначала новые', 'популярные', 'от А до Я']);
    for (const removed of ['loved', 'series', 'author', 'oldest']) {
        assert.equal(ids.includes(removed), false, `Сортировка ${removed} должна быть удалена`);
    }

    // Формула popular = downloads * 2 + likes и title по алфавиту
    const sample = [
        { id: 'a', title: 'Б', publishedAt: '2026-01-01T00:00:00Z', stats: { downloads: 10, likes: 1 } }, // 21
        { id: 'b', title: 'А', publishedAt: '2026-03-01T00:00:00Z', stats: { downloads: 5, likes: 20 } }, // 30
        { id: 'c', title: 'В', publishedAt: '2026-02-01T00:00:00Z', stats: { downloads: 2, likes: 2 } },  // 6
    ];
    assert.deepEqual(filterAndSortThemes([...sample], { ...createDefaultFilters(), sortBy: 'popular' }).map(t => t.id), ['b', 'a', 'c']);
    assert.deepEqual(filterAndSortThemes([...sample], { ...createDefaultFilters(), sortBy: 'title' }).map(t => t.id), ['b', 'a', 'c']);
    for (const legacy of ['loved', 'series', 'author', 'oldest']) {
        assert.deepEqual(
            filterAndSortThemes([...sample], { ...createDefaultFilters(), sortBy: legacy }).map(t => t.id),
            ['b', 'c', 'a'],
            `Устаревший sortBy=${legacy} должен безопасно сводиться к newest`
        );
    }

    // 2. Для «Аркан» (коллекция «Ведьмин час») .sttg-card-collection показывает коллекцию без дубля «Аркан»
    const rawCat = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'site', 'catalog.json'), 'utf8'));
    const cat = normalizeCatalog(rawCat, './');
    const arkanCard = groupThemesIntoCards(cat.themes, { allCatalogThemes: cat.themes, expandSeries: false })
        .find(c => c.seriesId === 'vedmin-chas-arkan');
    assert.ok(arkanCard, 'Серия vedmin-chas-arkan должна существовать');
    const arkanHtml = renderThemeCardHtml(arkanCard, {
        mode: 'st',
        installedMap: {},
        cardFrameMap: {},
        activeStThemeName: '',
        seenIds: new Set(),
        settings: { statsEnabled: true },
    });
    const arkanCol = arkanHtml.match(/<div class="sttg-card-collection">([\s\S]*?)<\/div>/)?.[1] || '';
    assert.ok(arkanCol.includes('Ведьмин час'), 'В .sttg-card-collection должно быть название коллекции Ведьмин час');
    assert.equal(/аркан/i.test(arkanCol), false, 'В .sttg-card-collection не должно дублироваться слово «Аркан»');
    assert.ok(arkanHtml.includes('sttg-variants-bar'), 'У серии должна быть полоска .sttg-variants-bar');
    assert.equal(arkanHtml.includes('sttg-series-bar'), false, 'Старая строка .sttg-series-bar должна быть удалена');

    // Для перекраса «Ежевика» должно быть «Ежевика» в .sttg-variants-active
    const ezhevikaCard = groupThemesIntoCards(cat.themes, {
        allCatalogThemes: cat.themes,
        expandSeries: false,
        selectedVariantBySeries: { 'vedmin-chas-arkan': 'vedmin-chas-arkan-ezhevika' },
    }).find(c => c.seriesId === 'vedmin-chas-arkan');
    const ezhevikaHtml = renderThemeCardHtml(ezhevikaCard, {
        mode: 'st',
        installedMap: {},
        cardFrameMap: {},
        activeStThemeName: '',
        seenIds: new Set(),
        settings: { statsEnabled: true },
    });
    assert.ok(ezhevikaHtml.includes('<span class="sttg-variants-active">Ежевика</span>'));
    assert.ok(ezhevikaHtml.includes('sttg-card-meta-row'));
    assert.equal(ezhevikaHtml.includes('ПАКЕТ'), false, 'На карточке не должно быть шумного ярлыка ПАКЕТ');

    // 3. При theme.stats === undefined и statsEnabled !== false карточка и окно деталей рендерят .sttg-stats-inline с 0
    const noStatsTheme = { ...cat.themes[0] };
    delete noStatsTheme.stats;
    const noStatsCard = groupThemesIntoCards([noStatsTheme], { allCatalogThemes: [noStatsTheme], expandSeries: true })[0];
    const noStatsCardHtml = renderThemeCardHtml(noStatsCard, {
        mode: 'st',
        installedMap: {},
        cardFrameMap: {},
        activeStThemeName: '',
        seenIds: new Set(),
        settings: { statsEnabled: true },
    });
    assert.ok(noStatsCardHtml.includes('sttg-stats-inline') && noStatsCardHtml.includes('<span class="sttg-like-num">0</span>'));

    const noStatsDetailHtml = renderDetailDrawerHtml(noStatsTheme, cat.themes, {
        mode: 'st',
        skin: 'sketch',
        detailThemeId: noStatsTheme.id,
        detailFrame: 'desktop',
        detailTab: 'previews',
        detailMediaIndex: 0,
        installedMap: {},
        seenIds: new Set(),
        settings: { statsEnabled: true },
    });
    assert.ok(noStatsDetailHtml.includes('sttg-stats-inline') && noStatsDetailHtml.includes('<span class="sttg-like-num">0</span>'));

    // При statsEnabled === false счётчики скрыты
    const hiddenStatsCardHtml = renderThemeCardHtml(noStatsCard, {
        mode: 'st',
        installedMap: {},
        cardFrameMap: {},
        activeStThemeName: '',
        seenIds: new Set(),
        settings: { statsEnabled: false },
    });
    assert.equal(hiddenStatsCardHtml.includes('sttg-stats-inline'), false);

    // 4. В .sttg-palette-hex-list нет #hex в видимом тексте, только кружки .sttg-palette-swatch-dot с title="#..."
    const palInner = noStatsDetailHtml.match(/<div class="sttg-palette-hex-list">([\s\S]*?)<\/div>/)?.[1] || '';
    assert.ok(palInner.includes('sttg-palette-swatch-dot'), 'Палитра должна содержать .sttg-palette-swatch-dot');
    assert.ok(/title="[^"]*#[0-9a-f]{3,8}"/i.test(palInner), 'На кружках палитры должен быть title с hex');
    const visiblePalText = palInner.replace(/<[^>]*>/g, '').trim();
    assert.equal(visiblePalText.includes('#'), false, 'В видимом тексте палитры не должно быть #hex кодов');

    // 5. renderAuthorsTabHtml показывает превью последней темы для каждого автора с темами и аватар/монограмму
    const catWithGhostAuthor = {
        ...cat,
        authors: [
            ...cat.authors,
            { id: 'empty-author', name: 'Ghost Author', handle: '@ghost', bio: 'Без тем', accentColor: '#888888' },
        ],
    };
    const authorsHtml = renderAuthorsTabHtml(catWithGhostAuthor, new Set(['slopi']));
    assert.ok(authorsHtml.includes('sttg-author-latest-media'), 'У авторов должно быть превью последней темы');
    assert.ok(authorsHtml.includes('sttg-author-latest-caption'), 'Должна быть подпись последней темы');
    assert.ok(authorsHtml.includes('sttg-author-avatar-badge'), 'Должен быть бейдж аватарки/монограммы');
    assert.equal(authorsHtml.includes('Ghost Author'), false, 'Автор без тем не должен попадать во вкладку');
    assert.ok(authorsHtml.includes('Последняя тема ·'), 'Подпись должна начинаться с «Последняя тема ·»');
    assert.ok(authorsHtml.includes('<span>1 тема</span>'), 'Должно быть правильное склонение «1 тема» для авторов с 1 работой');
    assert.equal(authorsHtml.includes('1 тем<'), false, 'Не должно быть «1 тем»');

    // Eager-загрузка для первых 6 карточек витрины и первых 16 обоев
    const browseEagerHtml = renderBrowseTabHtml(cat, {
        mode: 'st',
        skin: 'sketch',
        filters: createDefaultFilters(),
        installedMap: {},
        cardFrameMap: {},
        activeStThemeName: '',
        seenIds: new Set(),
        settings: { statsEnabled: true },
    });
    const cardImgLoadings = [...browseEagerHtml.matchAll(/<img class="sttg-card-img"[^>]*loading="(eager|lazy)"/g)].map(m => m[1]);
    assert.ok(cardImgLoadings.length >= 6);
    assert.deepEqual(cardImgLoadings.slice(0, 6), ['eager', 'eager', 'eager', 'eager', 'eager', 'eager']);
    if (cardImgLoadings.length > 6) assert.equal(cardImgLoadings[6], 'lazy');

    const wpList = Array.from({ length: 18 }, (_, i) => `wp-${i + 1}.jpg`);
    const wpTabHtml = renderWallpapersTabHtml(cat, {
        stBackgroundsList: wpList,
        wallpaperMetaMap: {},
        pairedWallpapersMap: {},
        wallpaperDeviceFilter: 'all',
        activeStBackgroundName: '',
        activeStThemeName: '',
    });
    const wpImgTags = [...wpTabHtml.matchAll(/<div class="sttg-wp-thumb">\s*<img\s+([^>]+)>/g)].map(m => m[1]);
    assert.equal(wpImgTags.length, 18);
    assert.ok(wpImgTags.slice(0, 16).every(tag => tag.includes('loading="eager"') && !tag.includes('decoding="async"')));
    assert.ok(wpImgTags.slice(16).every(tag => tag.includes('loading="lazy"') && tag.includes('decoding="async"')));

    // 6. icoSketchCloseSvg() и icoSketchSettingsSvg() + байт-в-байт паритет src/ === site/lib/
    const closeSvg = icoSketchCloseSvg();
    const gearSvg = icoSketchSettingsSvg();
    assert.ok(closeSvg.includes('viewBox="0 0 36 36"') && closeSvg.includes('sttg-sketch-close-svg') && closeSvg.includes('aria-hidden="true"'));
    assert.ok(gearSvg.includes('viewBox="0 0 36 36"') && gearSvg.includes('sttg-sketch-gear-svg') && gearSvg.includes('aria-hidden="true"'));
    for (const mod of ['ui-icons.js', 'catalog-core.js']) {
        const a = fs.readFileSync(path.join(REPO_ROOT, 'src', mod));
        const b = fs.readFileSync(path.join(REPO_ROOT, 'site', 'lib', mod));
        assert.equal(Buffer.compare(a, b), 0, `Байт-в-байт несовпадение: src/${mod} !== site/lib/${mod}`);
    }
});

test('31. Шапка и навигация: без THEMATЕKA, без «+ Своя тема», новый подзаголовок, одна подчёркивалка и синяя рамка', () => {
    const rawCat = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'site', 'catalog.json'), 'utf8'));
    const cat = normalizeCatalog(rawCat, './');
    const baseState = {
        mode: 'st',
        skin: 'sketch',
        activeTab: 'installed',
        sourcePanelOpen: false,
        chatPanelOpen: false,
        detailThemeId: '',
        detailFrame: 'desktop',
        installWallpapers: true,
        filters: createDefaultFilters(),
        selectedVariantBySeries: {},
        cardFrameMap: {},
        activeStThemeName: '',
        installedMap: {},
        localThemes: [],
        seenIds: new Set(),
        subscribedAuthors: new Set(),
        settings: {},
        statusBanner: null,
        chatInfo: { isOpenChat: false, chatKey: '', characterKey: '', characterName: '' },
        chatBindings: {},
        localDraft: {},
    };

    const htmlClosed = renderFullShowcaseHtml(cat, { ...baseState, localFormOpen: false });
    assert.equal(htmlClosed.includes('sttg-brand-pill'), false, 'Английская надпись .sttg-brand-pill (THEMATEKA) должна быть удалена');
    assert.ok(htmlClosed.includes('витрина авторских тем для таверны'), 'В шапке должен быть новый подзаголовок');
    assert.equal(htmlClosed.includes('sttg-quick-add'), false, 'Кнопка «+ Своя тема» должна быть убрана из верхней панели');

    const navClosed = htmlClosed.match(/<nav class="sttg-tabs-nav"[\s\S]*?<\/nav>/)?.[0] || '';
    const installedBtnClosed = navClosed.match(/<button[^>]*data-tab="installed"[^>]*>/)?.[0] || '';
    assert.ok(installedBtnClosed.includes('is-active'), '«Мои темы» должна быть is-active');
    assert.ok(installedBtnClosed.includes('aria-selected="true"'), '«Мои темы» должна иметь aria-selected="true"');
    assert.equal((navClosed.match(/\bis-active\b/g) || []).length, 1, 'В nav должна быть ровно 1 активная подчёркивалка (is-active)');
    assert.ok(htmlClosed.includes('<span>Тема для чата</span>'), 'При отсутствии открытого чата должно быть «Тема для чата»');

    // Таргеты скетч-слоя в src/sketch-ui.js
    const sketchUiSrc = fs.readFileSync(path.join(REPO_ROOT, 'src', 'sketch-ui.js'), 'utf8');
    assert.ok(sketchUiSrc.includes("['.sttg-quick-chat', 'box-light']"), "src/sketch-ui.js должен содержать ['.sttg-quick-chat', 'box-light']");

    // Тоггл формы и сброс localFormOpen при switch-tab в index.js
    const indexSrc = fs.readFileSync(path.join(REPO_ROOT, 'index.js'), 'utf8');
    const switchTabBlock = indexSrc.match(/case 'switch-tab':\s*\{[\s\S]*?\n\s*break;\s*\}/)?.[0] || '';
    assert.ok(switchTabBlock.includes('uiState.localFormOpen = false;'), "case 'switch-tab' должен сбрасывать uiState.localFormOpen = false;");
    const openLocalBlock = indexSrc.match(/case 'open-local-modal':[\s\S]*?\n\s*break;/)?.[0] || '';
    assert.ok(
        openLocalBlock.includes("uiState.activeTab === 'installed' && uiState.localFormOpen") && openLocalBlock.includes('uiState.localFormOpen = false;'),
        "case 'open-local-modal' должен уметь закрывать форму повторным кликом"
    );

    // Окно деталей: .sttg-detail-title-row содержит и заголовок, и статистику; .sttg-detail-author-row без .sttg-stats-inline
    const seriesTheme = cat.themes.find(t => t.series?.id) || cat.themes[0];
    const detailHtml = renderDetailDrawerHtml(seriesTheme, cat.themes, {
        mode: 'st',
        skin: 'sketch',
        detailThemeId: seriesTheme.id,
        detailFrame: 'desktop',
        detailTab: 'previews',
        detailMediaIndex: 0,
        installedMap: {},
        seenIds: new Set(),
        settings: { statsEnabled: true },
    });
    const titleRow = detailHtml.match(/<div class="sttg-detail-title-row">([\s\S]*?)<\/div>/)?.[1] || '';
    const authorRow = detailHtml.match(/<div class="sttg-detail-author-row">([\s\S]*?)<\/div>/)?.[1] || '';
    assert.ok(titleRow.includes('sttg-detail-title') && titleRow.includes('sttg-stats-inline'), '.sttg-detail-title-row должен содержать и sttg-detail-title, и sttg-stats-inline');
    assert.equal(authorRow.includes('sttg-stats-inline'), false, '.sttg-detail-author-row не должен содержать sttg-stats-inline');

    // Аккуратный регистр подписей под Caveat (без КАПСа)
    assert.ok(detailHtml.includes('>Палитра</span>') && detailHtml.includes('>Особенности</span>'));
    assert.equal(detailHtml.includes('>ПАЛИТРА</span>') || detailHtml.includes('>ОСОБЕННОСТИ</span>') || detailHtml.includes('РАСЦВЕТКИ СЕРИИ') || detailHtml.includes('ОБОИ ТЕМЫ ('), false);
    const catalogCoreSrc = fs.readFileSync(path.join(REPO_ROOT, 'src', 'catalog-core.js'), 'utf8');
    for (const expected of [
        'Карточка темы',
        'Каталог креаторов',
        'Моя коллекция и локальные темы',
        'Библиотека загруженных фонов',
        'Расцветки серии (',
        'Обои темы (',
    ]) {
        assert.ok(catalogCoreSrc.includes(expected), `В src/catalog-core.js должна быть подпись «${expected}»`);
    }
});

test('32. Панель «Тема для чата»: 2 колонки, без timestamp, кнопка «Привязана: …» и мгновенное применение', () => {
    const rawCat = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'site', 'catalog.json'), 'utf8'));
    const cat = normalizeCatalog(rawCat, './');
    const sampleTheme = cat.themes[0];
    const timestamp = '2026-10-19@10h42m23s116ms';
    const chatState = {
        mode: 'st',
        skin: 'sketch',
        activeTab: 'showcase',
        sourcePanelOpen: false,
        chatPanelOpen: true,
        detailThemeId: '',
        detailFrame: 'desktop',
        installWallpapers: true,
        filters: createDefaultFilters(),
        selectedVariantBySeries: {},
        cardFrameMap: {},
        activeStThemeName: sampleTheme.stThemeName,
        installedMap: { [sampleTheme.id]: { version: sampleTheme.version, stThemeName: sampleTheme.stThemeName } },
        localThemes: [],
        seenIds: new Set(),
        subscribedAuthors: new Set(),
        settings: {},
        statusBanner: null,
        chatInfo: {
            isOpenChat: true,
            chatKey: `char:alexey:${timestamp}`,
            characterKey: 'char:alexey',
            characterName: 'Алексей Тихонов',
            chatLabel: `Алексей Тихонов - ${timestamp}`,
        },
        chatBindings: {
            [`char:alexey:${timestamp}`]: {
                stThemeName: sampleTheme.stThemeName,
                themeId: sampleTheme.id,
                label: `Алексей Тихонов · Алексей Тихонов - ${timestamp}`,
                withWallpapers: true,
            },
        },
        localDraft: {},
    };

    // Синяя кнопка в шапке при наличии привязки показывает «Привязана: <название темы>»
    const fullBoundHtml = renderFullShowcaseHtml(cat, chatState);
    assert.ok(
        fullBoundHtml.includes(`<span>Привязана: ${escapeHtml(sampleTheme.stThemeName)}</span>`),
        'При наличии привязки синяя кнопка в шапке должна показывать «Привязана: <название темы>»'
    );
    assert.ok(
        fullBoundHtml.includes(`title="Привязана тема «${escapeHtml(sampleTheme.stThemeName)}» к чату «Алексей Тихонов»"`),
        'title синей кнопки должен называть привязанную тему и чат'
    );

    // Без привязки (даже при открытом чате) кнопка показывает «Тема для чата»
    const fullUnboundHtml = renderFullShowcaseHtml(cat, { ...chatState, chatBindings: {} });
    assert.ok(fullUnboundHtml.includes('<span>Тема для чата</span>'), 'Без привязки кнопка должна показывать «Тема для чата»');

    // Панель привязки: 2-колоночная сетка, pill-switch, кнопка «Закрепить и применить», 0 сырого timestamp
    const panelHtml = renderChatBindingPanelHtml(cat, chatState);
    assert.ok(panelHtml.includes('class="sttg-chat-bind-grid"'), 'Должна быть 2-колоночная сетка .sttg-chat-bind-grid');
    assert.ok(panelHtml.includes('class="sttg-switch"'), 'Должен быть pill-переключатель .sttg-switch');
    assert.ok(panelHtml.includes('<span>Закрепить и применить</span>'), 'Кнопка сохранения должна называться «Закрепить и применить»');
    assert.ok(panelHtml.includes('Открыт чат · Алексей Тихонов'), 'В панели должно показываться чистое имя персонажа');
    assert.ok(panelHtml.includes('is-bound'), 'При наличии привязки должна быть плашка .is-bound');
    const visiblePanelText = panelHtml.replace(/<[^>]+>/g, ' ');
    assert.equal(visiblePanelText.includes(timestamp), false, 'Панель НЕ должна показывать технический timestamp пользователю');
    assert.ok(panelHtml.includes('class="sttg-chat-bind-item-name" title="Алексей Тихонов">Алексей Тихонов</span>'), 'В списке закреплённых чатов должно выводиться чистое имя персонажа без timestamp');
    assert.ok(panelHtml.includes('data-sttg-chat-bind-theme'), 'Должен сохраняться атрибут data-sttg-chat-bind-theme');
    assert.ok(panelHtml.includes('data-sttg-chat-bind-wp'), 'Должен сохраняться атрибут data-sttg-chat-bind-wp');
    assert.ok(panelHtml.includes('data-sttg-act="chat-bind-scope"'), 'Должен сохраняться data-sttg-act="chat-bind-scope"');
    assert.ok(panelHtml.includes('data-sttg-act="chat-bind-save"'), 'Должен сохраняться data-sttg-act="chat-bind-save"');
    assert.ok(panelHtml.includes('data-sttg-act="chat-bind-remove"'), 'Должен сохраняться data-sttg-act="chat-bind-remove"');

    // Мгновенное применение темы в index.js при chat-bind-save, toggle-chat-bind, toggle-chat-bind-local
    const indexSrc = fs.readFileSync(path.join(REPO_ROOT, 'index.js'), 'utf8');
    assert.ok(indexSrc.includes('async function applyBoundThemeImmediately('), 'В index.js должен быть хелпер applyBoundThemeImmediately');
    for (const caseName of ['chat-bind-save', 'toggle-chat-bind', 'toggle-chat-bind-local']) {
        const start = indexSrc.indexOf(`case '${caseName}':`);
        assert.ok(start >= 0, `case '${caseName}' должен существовать в index.js`);
        const nextCase = indexSrc.indexOf('\n        case ', start + 1);
        const block = indexSrc.slice(start, nextCase > start ? nextCase : start + 4000);
        assert.ok(block.includes('await applyBoundThemeImmediately('), `case '${caseName}' должен вызывать applyBoundThemeImmediately`);
        assert.ok(block.includes('playApplyChime()'), `case '${caseName}' должен вызывать playApplyChime()`);
        assert.ok(block.includes('закреплена и сразу применена'), `case '${caseName}' должен сообщать, что тема закреплена и сразу применена`);
    }
});

test('33. Все 25 авторских тем содержат блок [themateka-fix-v2] (без [themateka-fix-b5-b6]), @import шрифтов, валидный JSON, 0 BOM и баланс {}', () => {
    const themesRoot = path.join(REPO_ROOT, 'site', 'themes');
    const authorDirs = fs.readdirSync(themesRoot, { withFileTypes: true })
        .filter(d => d.isDirectory() && /^(potoskuem-|peterburg-96-|vedmin-chas-)/.test(d.name))
        .map(d => d.name)
        .sort();
    assert.equal(authorDirs.length, 25, `Ожидалось ровно 25 авторских тем, найдено ${authorDirs.length}`);

    for (const dirName of authorDirs) {
        const themePath = path.join(themesRoot, dirName, 'theme.json');
        assert.ok(fs.existsSync(themePath), `Не найден файл ${themePath}`);
        const buf = fs.readFileSync(themePath);
        const hasBom = buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf;
        assert.equal(hasBom, false, `Обнаружен UTF-8 BOM в theme.json темы ${dirName}`);

        const raw = buf.toString('utf8');
        const themeObj = JSON.parse(raw);
        const css = String(themeObj.custom_css || '');

        assert.ok(css.includes("@import url('https://fonts.googleapis.com/css2?"), `Тема ${dirName} должна содержать Google Fonts @import`);
        assert.equal(css.includes('R0lGODlhAQAB'), false, `Тема ${dirName} НЕ должна содержать битый GIF вместо шрифта`);
        assert.ok(css.includes('[themateka-fix-v2]'), `Тема ${dirName} должна содержать [themateka-fix-v2]`);
        assert.ok(css.includes('data-media-display="gallery"'), `Тема ${dirName} должна содержать data-media-display="gallery"`);
        assert.ok(css.includes('.ppc-copy-btn::before'), `Тема ${dirName} должна содержать .ppc-copy-btn::before`);
        assert.ok(css.includes('-webkit-mask: none !important'), `Тема ${dirName} должна содержать -webkit-mask: none !important`);
        assert.ok(css.includes('\\f0c5'), `Тема ${dirName} должна содержать литеральное \\f0c5 в custom_css`);
        assert.equal(css.includes('[themateka-fix-b5-b6]'), false, `Тема ${dirName} НЕ должна содержать устаревший [themateka-fix-b5-b6]`);

        const fixIdx = css.indexOf('[themateka-fix-v2]');
        const fixSlice = fixIdx >= 0 ? css.slice(fixIdx) : '';
        const flexIdx = fixSlice.indexOf('display: inline-flex !important');
        const hideIdx = fixSlice.indexOf('display: none !important');
        assert.ok(flexIdx >= 0 && hideIdx >= 0 && flexIdx < hideIdx, `В теме ${dirName} правило display: inline-flex !important для .mes_button должно идти ДО display: none !important`);

        const balance = checkCssBracesBalance(css);
        assert.equal(
            balance.balanced,
            true,
            `Несбалансированы скобки {} в custom_css темы ${dirName}: ${balance.openCount} vs ${balance.closeCount}`
        );
    }
});

test('34. Тихое «Обновить», неразрушающий оверлей чата, фиксы «Темы для чата» и мобильного превью', () => {
    const rawCat = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'site', 'catalog.json'), 'utf8'));
    const cat = normalizeCatalog(rawCat, './');
    const t = cat.themes[0];
    const card = groupThemesIntoCards([t], { allCatalogThemes: [t], expandSeries: true })[0];

    // 1. Нескачанная тема НИКОГДА не показывает «Обновить» (даже при устаревшей записи в installedMap)
    const ghostHtml = renderThemeCardHtml(card, {
        mode: 'st',
        stThemeNamesList: ['Some Other Main Theme'],
        activeStThemeName: 'Some Other Main Theme',
        installedMap: { [t.id]: { version: '0.0.1', stThemeName: t.stThemeName } },
        cardFrameMap: {},
        seenIds: new Set(),
        settings: {},
    });
    assert.equal(ghostHtml.includes('update-theme'), false, 'Нескачанная тема не должна показывать update-theme');
    assert.equal(ghostHtml.includes('Обновить v'), false, 'Нескачанная тема не должна показывать кнопку Обновить');

    // 2. Реально скачанная старая версия показывает тихое data-sttg-act="update-theme" (без install-theme)
    const updHtml = renderThemeCardHtml(card, {
        mode: 'st',
        stThemeNamesList: [t.stThemeName],
        activeStThemeName: 'Some Other Main Theme',
        installedMap: { [t.id]: { version: '0.0.1', stThemeName: t.stThemeName } },
        cardFrameMap: {},
        seenIds: new Set(),
        settings: {},
    });
    assert.ok(updHtml.includes('data-sttg-act="update-theme"'), 'Скачанная старая тема должна показывать data-sttg-act="update-theme"');
    assert.equal(updHtml.includes('data-sttg-act="install-theme"'), false, 'Кнопка Обновить не должна вызывать install-theme');

    // 3. Экспорты тихого обновления и неразрушающего оверлея в src/st-bridge.js
    const bridgeSrc = fs.readFileSync(path.join(REPO_ROOT, 'src', 'st-bridge.js'), 'utf8');
    for (const fn of [
        'saveStThemeWithoutApplying',
        'refreshActiveThemeCssInPlace',
        'applyStThemeByNameWithCache',
        'fetchStThemeObjectByName',
        'applyChatThemeOverlay',
        'clearChatThemeOverlay',
        'applyChatWallpaperOverlay',
        'clearChatWallpaperOverlay',
    ]) {
        assert.ok(bridgeSrc.includes(`export function ${fn}`) || bridgeSrc.includes(`export async function ${fn}`), `src/st-bridge.js должен экспортировать ${fn}`);
    }

    // 4. CSS-фиксы селекта, непереносимых строк, .sttg-zoom-hint и ровного мобильного превью
    const styleCss = fs.readFileSync(path.join(REPO_ROOT, 'style.css'), 'utf8');
    assert.ok(styleCss.includes('.sttg-chat-bind-select') && styleCss.includes('flex: 0 0 auto !important;'), 'select в Теме для чата должен иметь flex: 0 0 auto !important');
    assert.ok(styleCss.includes('flex-wrap: nowrap !important;'), 'Строки закреплённых чатов не должны переноситься криво');
    assert.ok(styleCss.includes('.sttg-card-media:has(.sttg-frame-toggle:hover) > .sttg-zoom-hint'), '.sttg-zoom-hint не должен проглядывать за кнопкой Моб при наведении');
    assert.ok(styleCss.includes('height: 204px !important;') && styleCss.includes('max-width: 100% !important;'), 'Мобильное превью должно сохранять высоту 204px и max-width: 100%');
    assert.equal(styleCss.includes('max-width: 52%;'), false, 'Устаревшее max-width: 52% должно быть убрано');
    assert.equal(styleCss.includes('min-height: 290px !important;'), false, 'Устаревшее min-height: 290px должно быть убрано');

    // 5. Паритет src/catalog-core.js === site/lib/catalog-core.js
    const a = fs.readFileSync(path.join(REPO_ROOT, 'src', 'catalog-core.js'));
    const b = fs.readFileSync(path.join(REPO_ROOT, 'site', 'lib', 'catalog-core.js'));
    assert.equal(Buffer.compare(a, b), 0, 'src/catalog-core.js и site/lib/catalog-core.js должны совпадать байт-в-байт');
});

test('35. Тёмные перекрасы «Травницы» (Ночной сбор и Полынь): серия из 3 вариантов, 0 светлых остатков, WCAG AA >= 4.5:1 и паритет security.js', () => {
    const rawCat = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'site', 'catalog.json'), 'utf8'));
    const travVariants = rawCat.themes.filter(t => t.series?.id === 'vedmin-chas-travnitsa').sort((a, b) => a.series.order - b.series.order);
    assert.equal(travVariants.length, 3, 'Серия vedmin-chas-travnitsa должна содержать ровно 3 варианта');
    assert.deepEqual(travVariants.map(t => t.series.variantLabel), ['Пергамент', 'Ночной сбор', 'Полынь']);

    const hexLum = hex => {
        const h = hex.replace('#', '');
        const ch = i => {
            const v = parseInt(h.slice(i, i + 2), 16) / 255;
            return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
        };
        return 0.2126 * ch(0) + 0.7152 * ch(2) + 0.0722 * ch(4);
    };
    const ratio = (a, b) => {
        const la = hexLum(a), lb = hexLum(b);
        return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
    };

    const specs = [
        ['vedmin-chas-travnitsa-nochnoy-sbor', '#1a2116', ['#e5dcc4', '#a99f82', '#e3a872', '#b3d47c', '#d89d76', '#9fc068']],
        ['vedmin-chas-travnitsa-polyn', '#171f1d', ['#dde5e0', '#95a9a1', '#c5b2db', '#9ed4b6', '#d4b58e', '#89b8a3']],
    ];
    for (const [slug, bg, fgs] of specs) {
        const themePath = path.join(REPO_ROOT, 'site', 'themes', slug, 'theme.json');
        const obj = JSON.parse(fs.readFileSync(themePath, 'utf8'));
        const css = String(obj.custom_css || '').toLowerCase();
        for (const bad of ['#f3ead0', '#e6dbbb', '#e4d2a8', '#d6caa8', '#f6eed6', '#2e2a1e']) {
            assert.equal(css.includes(bad), false, `${slug} не должен содержать светлый токен ${bad}`);
        }
        assert.ok(fs.existsSync(path.join(REPO_ROOT, 'site', 'themes', slug, 'preview-desktop.jpg')), `${slug} должен иметь превью preview-desktop.jpg`);
        assert.ok(fs.existsSync(path.join(REPO_ROOT, 'site', 'themes', slug, 'preview-2.jpg')), `${slug} должен иметь превью уведомлений preview-2.jpg`);
        assert.ok(fs.existsSync(path.join(REPO_ROOT, 'site', 'themes', slug, 'bg-desktop.jpg')), `${slug} должен иметь ПК-обои bg-desktop.jpg`);
        assert.ok(fs.existsSync(path.join(REPO_ROOT, 'site', 'themes', slug, 'bg-mobile.jpg')), `${slug} должен иметь мобильные обои bg-mobile.jpg`);
        const catEntry = rawCat.themes.find(t => t.id === slug);
        assert.equal(catEntry.files.previews.length, 2, `${slug} должен иметь 2 превью в catalog.json`);
        assert.equal(catEntry.files.wallpaperDesktop, `themes/${slug}/bg-desktop.jpg`);
        assert.equal(catEntry.files.wallpaperMobile, `themes/${slug}/bg-mobile.jpg`);
        assert.equal(catEntry.files.wallpapers.length, 2, `${slug} должен иметь 2 обоев (ПК и телефон) в catalog.json`);
        for (const fg of fgs) {
            assert.ok(ratio(fg, bg) >= 4.5, `${slug} контраст ${fg} на ${bg} должен быть >= 4.5:1`);
        }
        const san = sanitizeThemeCss(obj.custom_css);
        assert.equal(san.warnings.some(w => /@import|url\(/i.test(w)), false, `${slug} не должен терять @import или url() шрифтов: ${san.warnings.join('; ')}`);
        assert.ok(san.css.includes('data:font/ttf;base64,'));
        assert.ok(san.css.includes("@import url('https://fonts.googleapis.com/css2?"));
    }

    // Паритет src/security.js === site/lib/security.js
    const sa = fs.readFileSync(path.join(REPO_ROOT, 'src', 'security.js'));
    const sb = fs.readFileSync(path.join(REPO_ROOT, 'site', 'lib', 'security.js'));
    assert.equal(Buffer.compare(sa, sb), 0, 'src/security.js и site/lib/security.js должны совпадать байт-в-байт');
});

test('36. sanitizeThemeCss сохраняет scroll-behavior/overscroll-behavior, но блокирует standalone behavior:', () => {
    const clean = sanitizeThemeCss('*{scroll-behavior: auto !important; overscroll-behavior: contain;}');
    assert.equal(clean.warnings.length, 0, 'scroll-behavior и overscroll-behavior не должны давать ложных предупреждений');
    assert.ok(clean.css.includes('scroll-behavior: auto !important;'));
    assert.ok(clean.css.includes('overscroll-behavior: contain;'));

    const evil = sanitizeThemeCss('div{behavior: url(evil.htc);}');
    assert.ok(evil.warnings.length > 0, 'standalone behavior: должен блокироваться');
    assert.ok(evil.css.includes('--blocked-behavior:'));

    const evilStart = sanitizeThemeCss('behavior: url(evil.htc);');
    assert.ok(evilStart.css.includes('--blocked-behavior:'));
});

test('37. Компактный поиск и ровная сортировка, плавающий тост, контраст bloom и автообновление скачанных тем', () => {
    const rawCat = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'site', 'catalog.json'), 'utf8'));
    const cat = normalizeCatalog(rawCat, './');

    // 1. Компактный поиск: placeholder="Поиск…", разделитель .sttg-search-row-sep, .sttg-sort-items, живой .sttg-search-clear
    const browseEmpty = renderBrowseTabHtml(cat, {
        mode: 'st',
        skin: 'sketch',
        filters: createDefaultFilters(),
        installedMap: {},
        cardFrameMap: {},
        activeStThemeName: '',
        seenIds: new Set(),
        settings: { statsEnabled: true },
    });
    assert.ok(browseEmpty.includes('placeholder="Поиск…"'), 'Плейсхолдер поиска должен быть компактным «Поиск…»');
    assert.ok(browseEmpty.includes('class="sttg-search-row-sep"'), 'Между поиском и сортировкой должен быть разделитель .sttg-search-row-sep');
    assert.ok(browseEmpty.includes('class="sttg-sort-items"'), 'Сортировка должна быть сгруппирована в .sttg-sort-items');
    assert.ok(/class="sttg-search-clear"[^>]*\bhidden\b/.test(browseEmpty), 'При пустом поиске кнопка очистки .sttg-search-clear должна быть в DOM с hidden');

    const browseWithQuery = renderBrowseTabHtml(cat, {
        mode: 'st',
        skin: 'sketch',
        filters: Object.assign(createDefaultFilters(), { query: 'Аркан' }),
        installedMap: {},
        cardFrameMap: {},
        activeStThemeName: '',
        seenIds: new Set(),
        settings: { statsEnabled: true },
    });
    assert.ok(browseWithQuery.includes('class="sttg-search-clear"') && !/class="sttg-search-clear"[^>]*\bhidden\b/.test(browseWithQuery), 'При непустом поиске .sttg-search-clear должна быть видимой');

    // 2. В src/sketch-ui.js нет висящей линии ['.sttg-search-box', 'line']
    const sketchUiSrc = fs.readFileSync(path.join(REPO_ROOT, 'src', 'sketch-ui.js'), 'utf8');
    assert.equal(sketchUiSrc.includes("['.sttg-search-box', 'line']"), false, 'В src/sketch-ui.js не должно быть [\'sttg-search-box\', \'line\']');

    // 3. Тумблер «Автообновление скачанных тем» в настройках (включён по умолчанию)
    const setDefaultHtml = renderSettingsPanelHtml({}, 'sketch', true);
    assert.ok(setDefaultHtml.includes('data-sttg-setting="autoUpdateThemes"'), 'В настройках должен быть тумблер autoUpdateThemes');
    assert.ok(/data-sttg-setting="autoUpdateThemes"\s+checked/.test(setDefaultHtml), 'Автообновление тем должно быть включено по умолчанию');
    assert.ok(setDefaultHtml.includes('Автообновление скачанных тем'));

    const setOffHtml = renderSettingsPanelHtml({ autoUpdateThemes: false }, 'sketch', true);
    assert.equal(/data-sttg-setting="autoUpdateThemes"\s+checked/.test(setOffHtml), false, 'При autoUpdateThemes: false тумблер должен быть выключен');

    // 4. Фоновое автообновление, ?v= cache-busting, 0 сырых 🔍 в index.js и кэш-экспорты в src/st-bridge.js
    const indexSrc = fs.readFileSync(path.join(REPO_ROOT, 'index.js'), 'utf8');
    assert.ok(indexSrc.includes('autoUpdateThemes: true'), 'В defaultSettings() должно быть autoUpdateThemes: true');
    assert.ok(indexSrc.includes('async function autoUpdateInstalledCatalogThemes('), 'В index.js должна быть функция autoUpdateInstalledCatalogThemes');
    assert.ok(indexSrc.includes('?v=') || indexSrc.includes("'}v=${encodeURIComponent") || indexSrc.includes('v=${encodeURIComponent(theme.version)}'), 'fetchCatalogThemeJson должен добавлять ?v= cache-busting');
    assert.equal(indexSrc.includes('🔍'), false, 'В index.js не должно быть сырого эмодзи 🔍');

    const bridgeSrc = fs.readFileSync(path.join(REPO_ROOT, 'src', 'st-bridge.js'), 'utf8');
    assert.ok(bridgeSrc.includes('export function hasUpdatedThemeInCache('));
    assert.ok(bridgeSrc.includes('export async function syncUnderlyingMainThemeCssInCache('));

    // 5. Плавающий тост и bloom-контраст в style.css, баланс {}, 0 BOM и паритет src/ === site/lib/
    const styleCss = fs.readFileSync(path.join(REPO_ROOT, 'style.css'), 'utf8');
    assert.ok(styleCss.includes('.sttg-shell .sttg-status-toast') && styleCss.includes('z-index: 55 !important;') && styleCss.includes('top: auto !important;'));
    assert.ok(styleCss.includes('.sttg-shell[data-sttg-skin="bloom"] .sttg-filters-panel .sttg-sort-chip.is-on'));
    assert.equal(checkCssBracesBalance(styleCss).balanced, true, 'Скобки {} в style.css должны быть сбалансированы');

    for (const mod of ['catalog-core.js', 'security.js']) {
        const a = fs.readFileSync(path.join(REPO_ROOT, 'src', mod));
        const b = fs.readFileSync(path.join(REPO_ROOT, 'site', 'lib', mod));
        assert.equal(Buffer.compare(a, b), 0, `Байт-в-байт несовпадение: src/${mod} !== site/lib/${mod}`);
    }
});

test('38. Плавающий крестик (.sttg-close-float), общий переключатель ПК/Моб и свайп-карусель превью в расширении (без изменений web)', () => {
    const rawCat = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'site', 'catalog.json'), 'utf8'));
    const cat = normalizeCatalog(rawCat, './');
    const baseState = {
        activeTab: 'showcase',
        sourcePanelOpen: false,
        detailThemeId: '',
        detailFrame: 'desktop',
        installWallpapers: true,
        filters: createDefaultFilters(),
        selectedVariantBySeries: {},
        globalPreviewFrame: 'desktop',
        cardFrameMap: {},
        activeStThemeName: '',
        installedMap: {},
        seenIds: new Set(),
        subscribedAuthors: new Set(),
        settings: { statsEnabled: true },
        statusBanner: null,
        submitDraft: { styles: ['art'], colors: ['dark'] },
    };

    // 1. В mode: 'st' (оба скина) есть плавающий крестик и общий переключатель ПК/Моб; в mode: 'web' — нет
    for (const skin of ['sketch', 'bloom']) {
        const stHtml = renderFullShowcaseHtml(cat, Object.assign({}, baseState, { mode: 'st', skin }));
        assert.ok(stHtml.includes('class="sttg-float-close"') && stHtml.includes('class="sttg-close-float"'), `В st/${skin} должен быть плавающий крестик`);
        assert.ok(stHtml.includes('class="sttg-global-frame-toggle"') && stHtml.includes('data-sttg-act="set-global-frame"'), `В st/${skin} должен быть общий переключатель ПК/Моб`);
        assert.ok(stHtml.includes('data-slide-frame="desktop"') && stHtml.includes('data-slide-frame="mobile"'), `В st/${skin} должны рендериться оба слайда карусели`);
    }

    const webHtml = renderFullShowcaseHtml(cat, Object.assign({}, baseState, { mode: 'web', skin: 'bloom' }));
    assert.equal(webHtml.includes('sttg-float-close'), false, 'На сайте (mode: web) плавающего крестика быть не должно');
    assert.equal(webHtml.includes('sttg-global-frame-toggle'), false, 'На сайте (mode: web) общего переключателя ПК/Моб быть не должно');
    assert.equal(webHtml.includes('sttg-card-carousel'), false, 'На сайте (mode: web) свайп-карусели быть не должно');

    // 2. Двухпревью-карточки по умолчанию открываются на ПК, а с globalPreviewFrame: 'mobile' — на Моб
    const dualTheme = cat.themes.find(t => t.id === 'potoskuem-red');
    assert.ok(dualTheme, 'Должна быть тема potoskuem-red с двумя превью');
    const dualCard = { kind: 'single', cardKey: dualTheme.id, seriesId: '', variants: [dualTheme], activeTheme: dualTheme };

    const defaultDeskHtml = renderThemeCardHtml(dualCard, Object.assign({}, baseState, { mode: 'st', skin: 'sketch' }));
    assert.ok(defaultDeskHtml.includes('sttg-card-media has-carousel is-desktop-frame'), 'По умолчанию карточка с двумя превью должна быть в is-desktop-frame');
    assert.ok(defaultDeskHtml.includes('data-slide-frame="desktop"') && defaultDeskHtml.includes('data-slide-frame="mobile"'));

    const globalMobHtml = renderThemeCardHtml(dualCard, Object.assign({}, baseState, { mode: 'st', skin: 'sketch', globalPreviewFrame: 'mobile' }));
    assert.ok(globalMobHtml.includes('sttg-card-media has-carousel is-mobile-frame'), 'С globalPreviewFrame: mobile карточка должна рендериться в is-mobile-frame');

    // 3. Проверка сброса на ПК в openShowcase() и in-place переключения в index.js
    const indexSrc = fs.readFileSync(path.join(REPO_ROOT, 'index.js'), 'utf8');
    assert.ok(indexSrc.includes("globalPreviewFrame: 'desktop'"));
    assert.ok(indexSrc.includes("case 'set-global-frame':"));
    assert.ok(indexSrc.includes('function syncFloatingCloseVisibility('));
    assert.ok(indexSrc.includes('function scrollCardCarouselToFrame('));

    // 4. Проверка баланса скобок CSS и наличия v13 правил
    const styleCss = fs.readFileSync(path.join(REPO_ROOT, 'style.css'), 'utf8');
    assert.ok(styleCss.includes('.sttg-shell.is-head-gone .sttg-close-float'));
    assert.ok(styleCss.includes('.sttg-card-carousel'));
    assert.equal(checkCssBracesBalance(styleCss).balanced, true, 'Скобки {} в style.css должны быть сбалансированы');
});

console.log(`\nВСЕ ТЕСТЫ ПРОЙДЕНЫ УСПЕШНО: ${passed}/${passed}!`);
