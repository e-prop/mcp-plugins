#!/usr/bin/env node
/*
 * A headless browser for /nurtur:import-and-refine, in cloud sessions where
 * Claude in Chrome isn't available. Every command opens its own browser, so
 * any number of agents can use it at once without sharing a tab.
 *
 *   node browser.cjs install          (once per session: Playwright, driving the Chrome cloud sessions have)
 *   node browser.cjs check   <url> [options]
 *   node browser.cjs shot    <url> <file.png> [--full | --tiles | --selector <css>] [options]
 *   node browser.cjs outline <url> [options]
 *   node browser.cjs styles  <url> <css> [<css> ...] [--all] [options]
 *   node browser.cjs eval    <url> <javascript> [options]
 *   node browser.cjs hosts   <url> [options]
 *
 * Options, in any order (actions run in the order given):
 *   --width <px>      viewport width, default 1440 (390 for a phone)
 *   --height <px>     viewport height, default 900 (844 at phone widths)
 *   --wait <ms>       wait this long after loading, before anything else
 *   --timeout <ms>    page load timeout, default 45000
 *   --no-dismiss      leave cookie banners alone (they're accepted by default)
 *   --no-scroll       don't scroll through the page first to load lazy images
 *   --click <css>     click an element (to open a menu, drawer or drop-down)
 *   --hover <css>     hover over an element (to see hover colours)
 *
 * Everything prints JSON on stdout; failures print {"error": ...} and exit 1.
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const PLAYWRIGHT_VERSION = '1'; // the newest 1.x, to keep up with the Chrome it drives
const HOME = process.env.NURTUR_BROWSER_HOME || path.join(os.homedir(), '.nurtur-browser');
const MAX_TILES = 25;

function out(value) {
    process.stdout.write(JSON.stringify(value, null, 2) + '\n');
}

function fail(message, extra = {}) {
    out({ error: message, ...extra });
    process.exit(1);
}

function loadPlaywright() {
    const names = ['playwright-core', 'playwright', '@playwright/test'];
    const roots = [path.join(HOME, 'node_modules'), HOME];
    for (const name of names) {
        try {
            return require(require.resolve(name, { paths: roots }));
        } catch (_) { /* try the next */ }
        try {
            return require(name);
        } catch (_) { /* try the next */ }
    }
    fail(`Playwright isn't installed: run "node ${__filename} install" first.`);
}

function run(command, args) {
    const result = spawnSync(command, args, { stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', shell: process.platform === 'win32' });
    return { ok: result.status === 0, output: `${result.stdout || ''}${result.stderr || ''}`.trim().slice(-3000) };
}

async function canLaunch(name) {
    try {
        const resolved = require.resolve(name, { paths: [path.join(HOME, 'node_modules')] });
        delete require.cache[resolved];
        const { chromium } = require(resolved);
        const browser = await chromium.launch(launchOptions());
        await browser.close();

        return { ok: true };
    } catch (error) {
        return { ok: false, error: String(error && error.message || error).slice(0, 2000) };
    }
}

/*
 * Cloud sessions come with Chrome for Testing, at CHROME_PATH, so only
 * Playwright's library is needed. Elsewhere Playwright downloads Chromium.
 */
async function install() {
    fs.mkdirSync(HOME, { recursive: true });
    const steps = [];
    const chrome = systemChrome();
    const name = chrome ? 'playwright-core' : 'playwright';
    const npm = run('npm', ['install', '--no-audit', '--no-fund', '--prefix', HOME, `${name}@${PLAYWRIGHT_VERSION}`]);
    steps.push({ step: `npm install ${name}@${PLAYWRIGHT_VERSION}`, ...npm });
    if (!npm.ok) {
        fail('Installing Playwright from npm failed: the environment needs "Allow package managers" ticked, for registry.npmjs.org.', { steps });
    }
    let launch = await canLaunch(name);
    if (!launch.ok && !chrome) {
        const cli = path.join(HOME, 'node_modules', 'playwright', 'cli.js');
        steps.push({ step: 'playwright install chromium', ...run(process.execPath, [cli, 'install', 'chromium']) });
        launch = await canLaunch(name);
        if (!launch.ok) {
            // Chromium's system libraries: needs root and the package mirrors.
            steps.push({ step: 'playwright install-deps chromium', ...run(process.execPath, [cli, 'install-deps', 'chromium']) });
            launch = await canLaunch(name);
        }
    }
    if (!launch.ok) {
        fail('The browser won\'t start.', { steps, chrome, launch_error: launch.error });
    }
    out({ installed: true, home: HOME, chrome: chrome || 'Playwright\'s Chromium', steps: steps.map(({ step, ok }) => ({ step, ok })) });
}

function systemChrome() {
    const candidates = [process.env.CHROME_PATH, '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'];

    return candidates.find((candidate) => candidate && fs.existsSync(candidate)) || null;
}

function launchOptions() {
    return {
        headless: true,
        executablePath: systemChrome() || undefined,
        args: ['--no-sandbox', '--disable-dev-shm-usage'],
    };
}

function parse(argv) {
    const options = { width: 1440, height: null, wait: 0, timeout: 45000, dismiss: true, scroll: true, actions: [], all: false, mode: 'viewport', selector: null };
    const positional = [];
    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i];
        const next = () => {
            if (i + 1 >= argv.length) fail(`${arg} needs a value.`);
            return argv[++i];
        };
        switch (arg) {
            case '--width': options.width = parseInt(next(), 10); break;
            case '--height': options.height = parseInt(next(), 10); break;
            case '--wait': options.wait = parseInt(next(), 10); break;
            case '--timeout': options.timeout = parseInt(next(), 10); break;
            case '--no-dismiss': options.dismiss = false; break;
            case '--no-scroll': options.scroll = false; break;
            case '--click': options.actions.push({ type: 'click', selector: next() }); break;
            case '--hover': options.actions.push({ type: 'hover', selector: next() }); break;
            case '--full': options.mode = 'full'; break;
            case '--tiles': options.mode = 'tiles'; break;
            case '--selector': options.mode = 'element'; options.selector = next(); break;
            case '--all': options.all = true; break;
            default:
                if (arg.startsWith('--')) fail(`Unknown option ${arg}.`);
                positional.push(arg);
        }
    }
    if (!options.height) options.height = options.width <= 480 ? 844 : 900;

    return { options, positional };
}

async function dismissConsent(page) {
    // "Accept", "Accept all cookies", "Allow all", "Accept additional cookies", "I agree", "Got it".
    const accept = /^\s*(accept|allow|agree|i agree|got it|i understand|ok, got it)\b[a-z ,&]{0,30}$/i;
    for (const frame of page.frames()) {
        for (const role of ['button', 'link']) {
            try {
                const button = frame.getByRole(role, { name: accept }).first();
                if (await button.count() && await button.isVisible()) {
                    await button.click({ timeout: 2000 });
                    await page.waitForTimeout(500);

                    return true;
                }
            } catch (_) { /* no banner here */ }
        }
    }

    return false;
}

async function scrollThrough(page) {
    await page.evaluate(async () => {
        const step = Math.max(200, Math.floor(window.innerHeight * 0.8));
        for (let y = 0; y < document.documentElement.scrollHeight && y < 40000; y += step) {
            window.scrollTo(0, y);
            await new Promise((resolve) => setTimeout(resolve, 120));
        }
        window.scrollTo(0, 0);
        await new Promise((resolve) => setTimeout(resolve, 300));
    });
}

async function withPage(url, options, work) {
    if (!/^https?:\/\//i.test(url || '')) fail('Give a full address, starting http:// or https://.');
    const { chromium } = loadPlaywright();
    const browser = await chromium.launch(launchOptions());
    const phone = options.width <= 480;
    const requests = new Map();
    const note = (requestUrl, problem) => {
        let host;
        try { host = new URL(requestUrl).host; } catch (_) { return; }
        const entry = requests.get(host) || { host, requests: 0, failed: 0, problems: [] };
        if (problem === undefined) entry.requests++;
        else {
            entry.failed++;
            if (entry.problems.length < 3 && !entry.problems.includes(problem)) entry.problems.push(problem);
        }
        requests.set(host, entry);
    };
    try {
        const context = await browser.newContext({
            viewport: { width: options.width, height: options.height },
            deviceScaleFactor: 1,
            isMobile: phone,
            hasTouch: phone,
            ignoreHTTPSErrors: true,
        });
        const page = await context.newPage();
        page.on('request', (request) => note(request.url()));
        page.on('requestfailed', (request) => note(request.url(), (request.failure() || {}).errorText || 'failed'));
        page.on('response', (response) => {
            if (response.status() >= 400) note(response.url(), `HTTP ${response.status()}`);
        });
        let response;
        try {
            response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: options.timeout });
        } catch (error) {
            fail(`Couldn't load ${url}: ${String(error.message || error).split('\n')[0]}`, { hosts: [...requests.values()] });
        }
        try { await page.waitForLoadState('networkidle', { timeout: 10000 }); } catch (_) { /* busy pages never go idle */ }
        if (options.wait) await page.waitForTimeout(options.wait);
        if (options.dismiss) await dismissConsent(page);
        if (options.scroll) await scrollThrough(page);
        for (const action of options.actions) {
            const target = page.locator(action.selector).first();
            try {
                if (action.type === 'click') await target.click({ timeout: 5000 });
                else await target.hover({ timeout: 5000 });
                await page.waitForTimeout(600);
            } catch (error) {
                fail(`Couldn't ${action.type} ${action.selector}: ${String(error.message || error).split('\n')[0]}`);
            }
        }

        return await work(page, response, [...requests.values()]);
    } finally {
        await browser.close();
    }
}

async function check(url, options) {
    return withPage(url, options, async (page, response, hosts) => {
        const metrics = await page.evaluate(() => ({
            title: document.title,
            inner_width: window.innerWidth,
            scroll_width: document.documentElement.scrollWidth,
            page_height: document.documentElement.scrollHeight,
        }));
        out({
            url,
            final_url: page.url(),
            status: response ? response.status() : null,
            ...metrics,
            scrolls_sideways: metrics.scroll_width > metrics.inner_width,
            failed_hosts: hosts.filter((host) => host.failed),
        });
    });
}

async function shot(url, file, options) {
    if (!file || !file.endsWith('.png')) fail('Give the screenshot a file name ending .png.');
    fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });

    return withPage(url, options, async (page) => {
        if (options.mode === 'element') {
            const element = page.locator(options.selector).first();
            if (!(await element.count())) fail(`Nothing matches ${options.selector}.`);
            await element.scrollIntoViewIfNeeded();
            await element.screenshot({ path: file });
            out({ files: [file], selector: options.selector });

            return;
        }
        if (options.mode === 'viewport') {
            await page.screenshot({ path: file });
            out({ files: [file], width: options.width, height: options.height });

            return;
        }
        const height = await page.evaluate(() => document.documentElement.scrollHeight);
        if (options.mode === 'full') {
            await page.screenshot({ path: file, fullPage: true });
            out({ files: [file], width: options.width, page_height: height, note: height > 6000 ? 'A tall page shrinks when viewed whole: use --tiles to see its detail.' : undefined });

            return;
        }
        const tile = options.height;
        const count = Math.ceil(height / tile);
        const files = [];
        for (let index = 0; index < Math.min(count, MAX_TILES); index++) {
            const y = index * tile;
            const name = file.replace(/\.png$/, `-${String(index + 1).padStart(2, '0')}.png`);
            await page.screenshot({ path: name, fullPage: true, clip: { x: 0, y, width: options.width, height: Math.min(tile, height - y) } });
            files.push({ file: name, from_y: y, to_y: Math.min(y + tile, height) });
        }
        out({ files, width: options.width, page_height: height, tiles_skipped: Math.max(0, count - MAX_TILES) });
    });
}

/*
 * The page as a stack of bands, top to bottom, with what's in each and how
 * it's styled: enough to compare two pages section by section.
 */
async function outline(url, options) {
    return withPage(url, options, async (page, response) => {
        const result = await page.evaluate(() => {
            const visible = (el) => {
                const box = el.getBoundingClientRect();
                const style = getComputedStyle(el);

                return box.width > 0 && box.height > 0 && style.display !== 'none' && style.visibility !== 'hidden';
            };
            const top = (el) => Math.round(el.getBoundingClientRect().top + window.scrollY);
            const font = (el) => {
                const s = getComputedStyle(el);

                return { family: s.fontFamily.split(',')[0].replace(/["']/g, '').trim(), size: s.fontSize, weight: s.fontWeight, line_height: s.lineHeight, letter_spacing: s.letterSpacing, transform: s.textTransform, colour: s.color, align: s.textAlign };
            };
            const text = (el, max) => (el.innerText || '').replace(/\s+/g, ' ').trim().slice(0, max);
            const background = (el) => {
                const s = getComputedStyle(el);

                return { colour: s.backgroundColor, image: s.backgroundImage !== 'none' ? s.backgroundImage.slice(0, 160) : null };
            };
            const skip = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'LINK', 'META', 'TEMPLATE', 'SVG', 'BR']);
            const children = (el) => [...el.children].filter((child) => !skip.has(child.tagName.toUpperCase()) && visible(child) && child.getBoundingClientRect().height >= 8);

            // Descend through wrappers until the content splits into bands.
            const bands = [];
            const collect = (el, depth) => {
                const kids = children(el);
                const height = el.getBoundingClientRect().height || 1;
                if (depth < 10 && kids.length === 1 && kids[0].getBoundingClientRect().height >= height * 0.8) {
                    collect(kids[0], depth + 1);

                    return;
                }
                for (const kid of kids) {
                    if (depth < 10 && (kid.tagName === 'MAIN' || (kid.children.length && children(kid).length > 1 && kid.getBoundingClientRect().height > window.innerHeight * 2.5 && !['HEADER', 'FOOTER', 'NAV'].includes(kid.tagName)))) {
                        collect(kid, depth + 1);
                    } else {
                        bands.push(kid);
                    }
                }
            };
            collect(document.body, 0);

            const describe = (el, index) => {
                const box = el.getBoundingClientRect();
                const headings = [...el.querySelectorAll('h1,h2,h3,h4,h5,h6')].filter(visible).slice(0, 6).map((h) => ({ level: h.tagName.toLowerCase(), text: text(h, 120), ...font(h) }));
                const paragraph = [...el.querySelectorAll('p')].find((p) => visible(p) && text(p, 5));
                const images = [...el.querySelectorAll('img')].filter(visible);
                const actions = [...el.querySelectorAll('a,button')].filter((a) => visible(a) && text(a, 60));
                // Columns: the first level down where children sit side by side.
                let columns = 1;
                const queue = [[el, 0]];
                while (queue.length) {
                    const [node, depth] = queue.shift();
                    const kids = children(node);
                    const firstTop = kids.length ? kids[0].getBoundingClientRect().top : 0;
                    const row = kids.filter((kid) => Math.abs(kid.getBoundingClientRect().top - firstTop) < 24);
                    if (row.length > 1) {
                        columns = row.length;
                        break;
                    }
                    if (depth < 6) kids.forEach((kid) => queue.push([kid, depth + 1]));
                }
                const contentLefts = [...el.querySelectorAll('h1,h2,h3,h4,p,img,a,button')].filter(visible).map((n) => n.getBoundingClientRect().left);

                return {
                    index: index + 1,
                    tag: el.tagName.toLowerCase(),
                    id: el.id || undefined,
                    classes: [...el.classList].slice(0, 4).join(' ') || undefined,
                    top: top(el),
                    height: Math.round(box.height),
                    width: Math.round(box.width),
                    content_left: Math.round(contentLefts.length ? Math.min(...contentLefts) : box.left),
                    content_right: Math.round(Math.min(window.innerWidth, contentLefts.length ? Math.max(...[...el.querySelectorAll('h1,h2,h3,h4,p,img,a,button')].filter(visible).map((n) => n.getBoundingClientRect().right)) : box.right)),
                    columns,
                    background: background(el),
                    padding: getComputedStyle(el).padding,
                    headings,
                    paragraph_font: paragraph ? font(paragraph) : undefined,
                    paragraphs: el.querySelectorAll('p').length,
                    text: text(el, 300),
                    images: { count: images.length, first: images.slice(0, 6).map((img) => ({ src: (img.currentSrc || img.src || '').split('?')[0].split('/').pop().slice(0, 80), alt: img.alt || '', shown: `${Math.round(img.getBoundingClientRect().width)}x${Math.round(img.getBoundingClientRect().height)}`, natural: `${img.naturalWidth}x${img.naturalHeight}`, fit: getComputedStyle(img).objectFit, radius: getComputedStyle(img).borderRadius })) },
                    actions: { count: actions.length, first: actions.slice(0, 10).map((a) => {
                        const s = getComputedStyle(a);

                        return { text: text(a, 60), href: a.getAttribute('href') || undefined, colour: s.color, background: s.backgroundColor, border: s.borderTopWidth !== '0px' ? `${s.borderTopWidth} ${s.borderTopStyle} ${s.borderTopColor}` : undefined, radius: s.borderRadius !== '0px' ? s.borderRadius : undefined, padding: s.padding, font_size: s.fontSize, weight: s.fontWeight, transform: s.textTransform };
                    }) },
                };
            };

            return {
                title: document.title,
                inner_width: window.innerWidth,
                scroll_width: document.documentElement.scrollWidth,
                page_height: document.documentElement.scrollHeight,
                body_font: font(document.body),
                bands: bands.slice(0, 60).map(describe),
                bands_skipped: Math.max(0, bands.length - 60),
            };
        });
        out({ url, final_url: page.url(), status: response ? response.status() : null, width: options.width, scrolls_sideways: result.scroll_width > result.inner_width, ...result });
    });
}

async function styles(url, selectors, options) {
    if (!selectors.length) fail('Give at least one CSS selector.');

    return withPage(url, options, async (page) => {
        const found = await page.evaluate(({ selectors, all }) => {
            const props = ['display', 'position', 'width', 'height', 'max-width', 'margin', 'padding', 'gap', 'grid-template-columns', 'flex-direction', 'justify-content', 'align-items',
                'font-family', 'font-size', 'font-weight', 'font-style', 'line-height', 'letter-spacing', 'text-transform', 'text-align', 'text-decoration-line', 'color',
                'background-color', 'background-image', 'background-size', 'background-position', 'opacity', 'border', 'border-radius', 'box-shadow', 'object-fit', 'aspect-ratio', 'overflow'];
            const read = (el) => {
                const s = getComputedStyle(el);
                const box = el.getBoundingClientRect();
                const style = {};
                for (const prop of props) {
                    const value = s.getPropertyValue(prop);
                    if (value && value !== 'none' && value !== 'normal' && value !== 'auto' && value !== '0px') style[prop] = value.slice(0, 200);
                }

                return { tag: el.tagName.toLowerCase(), text: (el.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 100), box: { x: Math.round(box.left), y: Math.round(box.top + window.scrollY), width: Math.round(box.width), height: Math.round(box.height) }, style };
            };

            return selectors.map((selector) => {
                let matches;
                try { matches = [...document.querySelectorAll(selector)]; } catch (error) { return { selector, error: String(error.message) }; }

                return { selector, matches: matches.length, elements: matches.slice(0, all ? 5 : 1).map(read) };
            });
        }, { selectors, all: options.all });
        out({ url, width: options.width, actions: options.actions, results: found });
    });
}

async function evaluate(url, script, options) {
    if (!script) fail('Give the JavaScript to run, such as "document.title" or "return [...document.querySelectorAll(\'h2\')].map(h => h.innerText)".');

    return withPage(url, options, async (page) => {
        const body = /\breturn\b/.test(script) ? script : `return (${script});`;
        let value;
        try {
            value = await page.evaluate(new Function(`return (async () => { ${body} })();`));
        } catch (error) {
            fail(`The script failed: ${String(error.message || error).split('\n')[0]}`);
        }
        out({ url, width: options.width, value });
    });
}

async function hosts(url, options) {
    return withPage(url, options, async (page, response, seen) => {
        out({
            url,
            status: response ? response.status() : null,
            hosts: seen.sort((a, b) => b.failed - a.failed || b.requests - a.requests),
            note: 'Hosts whose requests fail (net::ERR_..., HTTP 403) leave images, fonts or styles out of the page: the environment needs full network access.',
        });
    });
}

(async () => {
    const [command, ...rest] = process.argv.slice(2);
    const { options, positional } = parse(rest);
    switch (command) {
        case 'install': return install();
        case 'check': return check(positional[0], options);
        case 'shot': return shot(positional[0], positional[1], options);
        case 'outline': return outline(positional[0], options);
        case 'styles': return styles(positional[0], positional.slice(1), options);
        case 'eval': return evaluate(positional[0], positional.slice(1).join(' '), options);
        case 'hosts': return hosts(positional[0], options);
        default: fail('Commands: install, check, shot, outline, styles, eval, hosts. See the top of this file for their options.');
    }
})().catch((error) => fail(String(error && error.stack || error).slice(0, 2000)));
