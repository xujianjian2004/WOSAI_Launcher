const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const contract = require('../electron/ipc-contract.cjs');
const { THEMES, buildTokens } = require('../services/theme.ts');

/**
 * The glass layer is a contract between four places that can each silently
 * drift: the CSS matrix, the material tokens, the IPC surface and the i18n
 * copy. These checks pin the contract down where runtime testing would not
 * see a regression (a dropped media query looks identical until a high-
 * contrast user files it).
 */

const root = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const glass = read('styles/glass.css');
const indexCss = read('index.css');

test('glass.css is imported and stays outside every cascade layer', () => {
    assert.ok(indexCss.includes("@import './styles/glass.css'"), 'index.css must import styles/glass.css');
    const codeOnly = glass.replace(/\/\*[\s\S]*?\*\//g, '');
    assert.ok(
        !/@layer/.test(codeOnly),
        'layered rules would lose to Tailwind utilities; glass.css must stay unlayered'
    );
});

test('the native-material flip drives shell + chrome bands from one class', () => {
    for (const needle of [
        'html.native-material body',
        'html.native-material .app-shell',
        'html.native-material .mat-chrome',
        '.mat-chrome {',
        '--mat-chrome-fill',
        '--mat-chrome-alpha'
    ]) {
        assert.ok(glass.includes(needle), `glass.css missing "${needle}"`);
    }
});

test('the rail never paints an edge line into the title-bar seam', () => {
    // The user-visible bug: a 1px highlight at the rail's top edge read as a
    // stray horizontal line under the title bar in every material mode.
    assert.ok(glass.includes('html.native-material .mat-rail'), 'plain material must flatten the rail edge');
    assert.ok(glass.includes('html.liquid-glass .mat-rail'), 'liquid must flatten the rail edge');
    assert.ok(read('components/AppSidebar.tsx').includes('mat-rail'), 'the rail must carry its seam class');
    // And the shell keeps a tinted wash so the card margins are the same glass.
    assert.match(
        glass,
        /html\.native-material \.app-shell\s*\{[^}]*rgb\(var\(--gray-900\)/,
        'shell needs a wash, not raw backdrop'
    );
});

test('the liquid title bar ring stops at the content seam', () => {
    // Second report: mica/acrylic were clean but liquid still drew a line under
    // the title bar — the full inset ring + bottom shade. The ring must cover
    // only top/left/right, and the title bar needs its own seam class.
    assert.ok(
        read('components/AppTitleBar.tsx').includes('mat-titlebar'),
        'title bar must carry its seam class'
    );
    const rule = glass.slice(glass.indexOf('html.liquid-glass .mat-titlebar'));
    const body = rule.slice(0, rule.indexOf('}') + 1);
    assert.ok(body.includes('inset 0 1px 0'), 'the top rim stays');
    assert.ok(body.includes('inset 1px 0 0') && body.includes('inset -1px 0 0'), 'side rims stay');
    assert.ok(!body.includes('inset 0 -1px 0'), 'no bottom line into the content seam');
    assert.ok(!body.includes('inset 0 0 0 1px'), 'no four-sided ring on the title bar');
});

test('the liquid body ships its signature layers and its own veto', () => {
    for (const needle of [
        'html.liquid-glass .mat-chrome {',
        'html.liquid-glass .mat-chrome::before',
        '@keyframes mat-sheen',
        'html.liquid-glass .glass-panel {'
    ]) {
        assert.ok(glass.includes(needle), `glass.css missing liquid layer "${needle}"`);
    }
    // Degradation must reach the liquid rules too (same-specificity tie relies
    // on the fallback block coming later in the file).
    const fallback = glass.slice(glass.indexOf('prefers-reduced-transparency'));
    assert.ok(
        fallback.includes('html.liquid-glass .mat-chrome'),
        'reduced transparency must flatten liquid chrome'
    );
    assert.ok(fallback.includes('html.liquid-glass .mat-chrome::before'), 'the sheen must be vetoable too');
});

test('the sheen band sweeps without hard edge cuts', () => {
    // The old sweep clipped against the rail: stops measured along a gradient
    // line far longer than the rail meant the band never fit inside the band,
    // so both side edges sheared it. Pin the softer geometry instead.
    const rule = glass.slice(glass.indexOf('html.liquid-glass .mat-chrome::before'));
    const body = rule.slice(0, rule.indexOf('}') + 1);
    assert.ok(body.includes('inset: 0 -100%'), 'sheen pseudo must be 3x the band width');
    assert.ok(/linear-gradient\(\s*100deg,\s*transparent 44%/.test(body), 'ramp starts transparent');
    assert.ok(/transparent 56%\s*\)/.test(body), 'ramp ends transparent');
    const frames = glass.slice(glass.indexOf('@keyframes mat-sheen'));
    const frameBody = frames.slice(0, frames.indexOf('}') + 1);
    assert.ok(
        frameBody.includes('translateX(-40%)'),
        'sweep starts just off-band (slow crossing, not a flash)'
    );
    assert.ok(frames.includes('translateX(40%)'), 'sweep ends just past the band');
    // The band must also fade out before the overflow clip can shear it.
    assert.ok(frameBody.includes('opacity: 0'), 'sweep starts/ends transparent');
    assert.ok(frames.includes('opacity: 1'), 'sweep reaches full glow mid-band');
});

test('the crash banner tells restored apart from downgraded', () => {
    // After the user pins the pre-crash mode back, escalatedFrom === mode and
    // "downgraded from auto to auto" is a lie — it must read as restored.
    const page = read('components/RenderGuardSection.tsx');
    assert.ok(page.includes('renderRestored'), 'restored branch must exist');
    assert.ok(
        page.includes('guard.escalatedFrom === guard.mode'),
        'the branch keys off escalatedFrom vs the live mode'
    );
    for (const locale of ['zh', 'en', 'zh-TW']) {
        const json = JSON.parse(read(path.join('i18n', locale, 'settings.json')));
        assert.ok(json.appearance.renderRestored, `i18n/${locale} missing renderRestored`);
    }
});

test('the renderer flips the liquid class only on an active liquid style', () => {
    const service = read('services/windowMaterial.ts');
    assert.ok(service.includes("'liquid-glass'"), 'windowMaterial must toggle the liquid class');
    assert.ok(
        service.includes("info.style === 'liquid'"),
        'the class follows the resolved style, not the request'
    );
});

test('a render-guard veto survives later material changes', () => {
    // Regression: after the guard vetoed the class, dragging the opacity slider
    // or picking a mode replaced `current` with main's raw active answer and
    // re-added native-material on a render-safe session.
    const service = read('services/windowMaterial.ts');
    assert.ok(service.includes('renderSafeVeto'), 'service must remember the render-guard veto');
    const normalized = (service.match(/current = normalize\(/g) || []).length;
    assert.ok(normalized >= 3, 'refresh, choose and strength must all pass through the veto');
    assert.ok(!/current\s*=\s*info\b/.test(service), 'no path may assign raw main info over the veto');
});

test('the glass four-piece degradation matrix ships in full', () => {
    assert.ok(
        glass.includes('prefers-reduced-transparency: reduce'),
        'reduced transparency must force solids'
    );
    assert.ok(glass.includes('prefers-contrast: more'), 'high contrast must force solids');
    assert.ok(glass.includes('forced-colors: active'), 'forced colours must fall back to Canvas');
    // render-safe kills blur/transitions globally in base.css — pin that the
    // contract still lives there (glass.css deliberately does not re-declare it).
    assert.ok(read('styles/base.css').includes('.render-safe'), 'render-safe veto must exist');
});

test('every theme exports parseable material fill/edge tokens', () => {
    for (const theme of THEMES) {
        const tokens = buildTokens(theme);
        assert.match(
            String(tokens['--mat-chrome-fill']),
            /^\d+ \d+ \d+$/,
            `${theme.id}: --mat-chrome-fill must be an rgb triplet`
        );
        assert.match(
            String(tokens['--mat-edge-fill']),
            /^\d+ \d+ \d+$/,
            `${theme.id}: --mat-edge-fill must be an rgb triplet`
        );
        // The alpha is owned by the strength slider (windowMaterial service).
        // If a theme ever bakes it back into buildTokens, palette flips would
        // clobber the user's setting — so this must stay absent.
        assert.ok(
            !('--mat-chrome-alpha' in tokens),
            `${theme.id}: chrome alpha must not come from the palette`
        );
    }
});

test('the CSS fallback alpha is real glass, not a painted-over veil', () => {
    const dark = Number(glass.match(/--mat-chrome-alpha:\s*([\d.]+)/)[1]);
    const light = Number(glass.slice(glass.indexOf('html.light')).match(/--mat-chrome-alpha:\s*([\d.]+)/)[1]);
    assert.ok(dark <= 0.65, `dark fallback ${dark} is too opaque to read as glass`);
    assert.ok(light <= 0.75, `light fallback ${light} is too opaque to read as glass`);
});

test('the opacity preference is applied inline and polarity-aware', () => {
    const service = read('services/windowMaterial.ts');
    assert.ok(service.includes('applyMaterialAlpha'), 'service must own the inline alpha');
    assert.ok(service.includes("setProperty('--mat-chrome-alpha'"), 'service must write the CSS variable');
    assert.ok(
        read('ThemeContext.tsx').includes('applyMaterialAlpha()'),
        'a palette flip must re-apply the polarity-correct alpha'
    );
});

test('floating overlays go through the glass-panel recipe, not ad-hoc blur combos', () => {
    // The retired pattern: a hand-tuned bg-surface-card/NN + backdrop-blur pair.
    // Scrim layers (bg-black/xx + blur) intentionally keep their own recipe.
    const offenders = [];
    const files = [
        'App.tsx',
        ...fs.readdirSync(path.join(root, 'components')).filter((f) => f.endsWith('.tsx'))
    ];
    for (const rel of files) {
        const src = read(rel === 'App.tsx' ? 'App.tsx' : path.join('components', rel));
        for (const [index, line] of src.split('\n').entries()) {
            if (line.includes('bg-surface-card') && line.includes('backdrop-blur')) {
                offenders.push(`${rel}:${index + 1}`);
            }
        }
    }
    assert.deepEqual(offenders, [], 'these floating surfaces still bake their own glass values');
});

test('the material picker surfaces in the appearance page', () => {
    const page = read('components/AppearancePage.tsx');
    assert.ok(page.includes('useWindowMaterial'), 'the page must read the resolved material state');
    assert.ok(page.includes('chooseMaterial'), 'the page must be able to request a switch');
});

test('material IPC channels are declared, handled and typed together', () => {
    assert.equal(contract.INVOKE_METHODS.getWindowMaterial, 'window-material-get');
    assert.equal(contract.INVOKE_METHODS.setWindowMaterial, 'window-material-set');
    assert.equal(contract.INVOKE_METHODS.setWindowTheme, 'window-theme-set');
    assert.ok(read('electron/ipc/window.cjs').includes("ipcMain.handle('window-material-get'"));
    assert.ok(read('electron/ipc/window.cjs').includes("ipcMain.handle('window-material-set'"));
    assert.ok(read('electron/ipc/window.cjs').includes('nativeTheme.themeSource'));
    const types = read('types/electronApi.ts');
    assert.ok(types.includes('getWindowMaterial'), 'types/electronApi.ts missing getWindowMaterial');
    assert.ok(types.includes('setWindowMaterial'), 'types/electronApi.ts missing setWindowMaterial');
    assert.ok(types.includes('setWindowTheme'), 'types/electronApi.ts missing setWindowTheme');
});

test('palette polarity drives the native dark-mode attribute', () => {
    // Mica's tint follows the window's dark-mode flag, not the palette; without
    // this sync a dark theme shows light-beige mica on a light Windows install.
    assert.ok(
        read('ThemeContext.tsx').includes('setWindowTheme?.(definition.base)'),
        'ThemeContext must push the palette polarity to nativeTheme.themeSource'
    );
});

test('material i18n keys stay in sync across the three locales', () => {
    const keys = [
        'material',
        'materialModes',
        'materialHint',
        'materialOpacity',
        'materialLiquidHint',
        'materialMicaHint',
        'materialAcrylicHint',
        'materialNoneHint',
        'materialUnsupported',
        'materialTransparencyOff',
        'materialRenderSafe'
    ];
    for (const locale of ['zh', 'en', 'zh-TW']) {
        const json = JSON.parse(read(path.join('i18n', locale, 'settings.json')));
        for (const key of keys) {
            assert.ok(key in json.appearance, `i18n/${locale}/settings.json appearance.${key} missing`);
        }
        for (const mode of ['liquid', 'mica', 'acrylic', 'none']) {
            assert.ok(
                typeof json.appearance.materialModes[mode] === 'string' &&
                    json.appearance.materialModes[mode].length > 0,
                `i18n/${locale}/settings.json materialModes.${mode} missing`
            );
        }
    }
});
