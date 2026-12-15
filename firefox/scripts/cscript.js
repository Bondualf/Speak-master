"use strict";

(() => {
    if (globalThis.__speakMasterLoaded) return;
    globalThis.__speakMasterLoaded = true;

    const api = globalThis.browser || globalThis.chrome;
    const SM = globalThis.SpeakMasterCollect;
    const SPLIT = globalThis.SpeakMasterSplit;
    const TTS = globalThis.SpeakMasterTts;
    if (!api || !SM || !SPLIT || !TTS) return;

    const engine = TTS.create(SPLIT.splitText);

    const SVG_NS = "http://www.w3.org/2000/svg";
    const HL_WORD = "speak-master-word";
    const HL_PICK = "speak-master-pick";
    const HL_QUEUE = "speak-master-queue";
    const HOST_ID = "speak-master-host";
    const MULTI_HOST_ID = "speak-master-multi";
    const MIN_TEXT_LENGTH = 10;
    const MAX_COLLECT_CHARS = 20000;
    const MOUSE_THROTTLE_MS = 80;
    const HOVER_ACTIVATE_MS = 400;
    const HIDE_DELAY_MS = 600;
    const PIN_RELEASE_PX = 8;
    const BTN_SIZE = 32;
    const SEL_PAD = 3;
    const LETTER_TICK_MS = 40;
    const LETTER_DEFAULT_MS = 70;
    const LETTER_PAD_Y = 4;
    const AUTOSCROLL_GAP_MS = 250;
    const DEFAULT_UI = {
        showButton: true,
        extensionEnabled: true,
        hlColor: "#2ecc71",
        letterColor: "invert",
        autoScroll: false,
        hoverRead: true
    };
    const DEFAULT_SPEECH = { rateValue: 1, pitch: 4, volume: 1, voice: "" };
    const HEX_RE = /^#[0-9a-f]{6}$/i;

    // Блоки с собственным текстом без семантических тегов: читаем при любой длине
    // YouTube: текст комментария и уведомления; RuTracker: тело поста;
    // Google: текст в поисковой выдаче и AI-обзоре
    const SITE_SELECTOR =
        "yt-attributed-string, #content-text, yt-formatted-string.message, .post_body, " +
        '.n6owBd, .awi2gc, div[jscontroller="TDBkbc#Ml18Xb"], ' +
        ".qwen-markdown-text-node, .rpProduct_a3d";

    // Служебные блоки (ник автора, дата, меню, плашка источника): не читаются
    const NO_READ_SELECTOR =
        "#header-author, #author-text, #published-time-text, #vote-count-middle, " +
        "ytd-comment-view-model #header, ytd-comment-renderer #header, ytd-menu-renderer, " +
        ".post_head, .post-time, .poster_info, .NMq1me";

    // Контейнер → блок с читаемым текстом внутри него
    const SITE_REDIRECT = [
        ["ytd-notification-renderer", "yt-formatted-string.message"]
    ];

    const READ_SELECTOR =
        'p, li, blockquote, h1, h2, h3, h4, h5, h6, dt, dd, figcaption, td, th, pre, ' +
        '[role="heading"], [role="article"], article, ' + SITE_SELECTOR;
    const INNER_LEAF_SELECTOR =
        "p, li, blockquote, h1, h2, h3, h4, h5, h6, dt, dd, figcaption, td, th, pre";
    const NAV_CHILD_SELECTOR =
        'p, blockquote, h1, h2, h3, h4, h5, h6, pre, article, [role="article"], td, th, dt, dd, figcaption';
    const CONTAINER_SELECTOR = 'article, [role="article"]';
    const IGNORE_TARGET_SELECTOR =
        `input, textarea, select, [contenteditable=""], [contenteditable="true"], #${HOST_ID}, #${MULTI_HOST_ID}`;

    const SHADOW_CSS = `
        :host {
            --sm-bg: #1a1a1a;
            --sm-fg: #ffffff;
            --sm-border: #444444;
            --sm-accent: #2ecc71;
            --sm-inv: #d13390;
            --sm-inv-fg: #ffffff;
            --sm-inv-glow: rgba(209, 51, 144, 0.6);
            --sm-frame: rgba(46, 204, 113, 0.35);
            --sm-glow: rgba(46, 204, 113, 0.55);
            --sm-size: ${BTN_SIZE}px;
        }
        .btn {
            position: fixed;
            display: none;
            align-items: center;
            justify-content: center;
            width: var(--sm-size);
            height: var(--sm-size);
            box-sizing: border-box;
            cursor: pointer;
            background: var(--sm-bg);
            color: var(--sm-fg);
            border: 1px solid var(--sm-border);
            border-radius: 6px;
            font: 18px/1 system-ui, sans-serif;
            box-shadow: 0 4px 12px rgba(0, 0, 0, 0.5);
            user-select: none;
            overflow: hidden;
            transition: background 0.3s, transform 0.1s;
        }
        .btn.visible { display: flex; }
        .btn:focus-visible { outline: 2px solid var(--sm-accent); outline-offset: 2px; }
        .btn.loading { background: var(--sm-accent); transform: scale(1.1); }
        .fill {
            position: absolute;
            inset: 0;
            background: var(--sm-accent);
            transform: scaleX(0);
            transform-origin: left center;
            transition: transform 0.25s linear;
        }
        .icon {
            position: relative;
            z-index: 1;
            text-shadow: 0 0 3px rgba(0, 0, 0, 0.6);
        }
        .frame {
            position: fixed;
            display: none;
            box-sizing: border-box;
            pointer-events: none;
        }
        .frame.visible { display: block; }
        .frame svg {
            position: absolute;
            inset: 0;
            width: 100%;
            height: 100%;
            overflow: visible;
        }
        .frame rect {
            x: 1px;
            y: 1px;
            width: calc(100% - 2px);
            height: calc(100% - 2px);
            rx: 2px;
            fill: none;
            stroke: var(--sm-frame);
            stroke-width: 2;
            stroke-dasharray: 6 4;
        }
        .frame.reading rect {
            stroke: var(--sm-accent);
            filter: drop-shadow(0 0 3px var(--sm-glow));
        }
        .frame.active rect { animation: sm-march 0.7s linear infinite; }
        @keyframes sm-march { to { stroke-dashoffset: -10; } }
        .marker {
            position: fixed;
            display: none;
            width: 3px;
            box-sizing: border-box;
            pointer-events: none;
            border-radius: 2px;
            background: var(--sm-accent);
            box-shadow: 0 0 6px var(--sm-accent), 0 0 12px var(--sm-glow);
            transition: top 0.12s linear, height 0.12s linear;
        }
        .marker.visible { display: block; }
        .glow {
            position: fixed;
            display: none;
            box-sizing: border-box;
            pointer-events: none;
            border-radius: 2px;
            box-shadow: 0 0 5px var(--sm-accent), 0 0 12px var(--sm-glow);
        }
        .letter {
            position: fixed;
            display: none;
            box-sizing: border-box;
            pointer-events: none;
            overflow: visible;
            white-space: pre;
            text-align: center;
            font-weight: 700;
            border-radius: 4px;
            background: var(--sm-inv);
            color: var(--sm-inv-fg);
            box-shadow: 0 0 6px var(--sm-inv), 0 0 14px var(--sm-inv-glow);
        }
        @media (prefers-reduced-motion: reduce) {
            .btn, .fill, .marker { transition: none; }
            .btn.loading { transform: none; }
            .frame.active rect { animation: none; }
        }
        @media (forced-colors: active) {
            .btn { background: ButtonFace; color: ButtonText; border-color: ButtonText; }
            .btn:focus-visible { outline-color: Highlight; }
            .fill { background: Highlight; forced-color-adjust: none; }
            .frame rect { stroke: Highlight; }
            .marker { background: Highlight; box-shadow: none; }
            .glow { box-shadow: none; }
            .letter { box-shadow: none; }
        }
    `;

    let showButton = DEFAULT_UI.showButton;
    let extensionEnabled = DEFAULT_UI.extensionEnabled;
    let accent = DEFAULT_UI.hlColor; // всегда #rrggbb: цвет рамок, свечения и кнопки
    let hlTransparent = false; // фон подсвеченного слова прозрачен
    let letterPref = DEFAULT_UI.letterColor; // "invert" или #rrggbb
    let autoScroll = DEFAULT_UI.autoScroll;
    let lastAutoScroll = 0;
    let hoverRead = DEFAULT_UI.hoverRead;
    let lastTarget = null; // последний блок под кнопкой: нужен панели, когда курсор ушёл с текста
    let pinTime = 0;

    let ui = null;
    let pageSheet = null;
    let fallbackStyle = null;
    let warnedNoHl = false;
    const adoptedRoots = new WeakSet();
    const glowPool = [];
    let glowRange = null;
    let letterRange = null;

    let currentTarget = null;
    let speakingTarget = null;
    let session = null; // { data, target, range, skipLists, lang, region, blocks }
    let current = null; // карта «нормализованный текст → DOM» текущего пакета
    let speaking = false;
    let speechGen = 0;
    let lastPct = -1;
    let nearBtn = false;
    let pinned = false;
    let pinMouse = null;
    let lastMouse = { x: -1, y: -1 };
    let hideTimer = null;
    let hoverTimer = null;
    let rafId = 0;
    let selSnap = "";
    let mmbSwallow = false;
    let mmbTimer = null;

    // Состояние подсветки буквы внутри текущего слова
    const letter = {
        timer: 0,
        base: 0,
        len: 0,
        shown: -1,
        t0: 0,
        msPerChar: LETTER_DEFAULT_MS,
        prevAt: 0,
        prevLen: 0
    };

    // ───────────── Утилиты ─────────────

    function safeSend(msg) {
        try {
            if (!api.runtime || !api.runtime.id) return;
            const p = api.runtime.sendMessage(msg);
            if (p && p.catch) p.catch(() => {});
        } catch (e) {
            /* контекст расширения недействителен */
        }
    }

    function throttle(fn, ms) {
        let last = 0;
        let timer = null;
        let lastArgs = null;
        return (...args) => {
            lastArgs = args;
            const wait = ms - (Date.now() - last);
            if (wait <= 0) {
                last = Date.now();
                fn(...lastArgs);
            } else if (!timer) {
                timer = setTimeout(() => {
                    timer = null;
                    last = Date.now();
                    fn(...lastArgs);
                }, wait);
            }
        };
    }

    function langOf(el) {
        const holder = el && el.closest ? el.closest("[lang]") : null;
        return (holder && holder.getAttribute("lang")) || document.documentElement.lang || "";
    }

    function elementFromEvent(e) {
        const path = typeof e.composedPath === "function" ? e.composedPath() : [];
        let node = path[0] || e.target;
        if (node && node.nodeType === 3) node = node.parentElement;
        return node && node.nodeType === 1 ? node : null;
    }

    const hexToRgb = (hex) => {
        const n = parseInt(hex.slice(1), 16);
        return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    };

    const lumOf = (hex) => {
        const [r, g, b] = hexToRgb(hex);
        return (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    };

    const contrastColor = (hex) => (lumOf(hex) > 0.55 ? "#000000" : "#ffffff");

    const invertHex = (hex) => {
        const [r, g, b] = hexToRgb(hex);
        return "#" + [255 - r, 255 - g, 255 - b].map((v) => v.toString(16).padStart(2, "0")).join("");
    };

    // Подложка буквы: свой цвет либо инверсия цвета подсветки;
    // для серых тонов, где инверсия почти не отличается по яркости, чёрный или белый
    function letterBg() {
        if (letterPref !== "invert") return letterPref;
        const inv = invertHex(accent);
        return Math.abs(lumOf(inv) - lumOf(accent)) < 0.25 ? contrastColor(accent) : inv;
    }

    const isOwn = () => speaking && !!currentTarget && currentTarget === speakingTarget;

    // Чтение, которое кнопка рядом с блоком считает «своим»: блок кнопки, выделение или очередь
    const ownReading = () => speaking && (isOwn() || (!!session && session.region));

    // Состояние режима выбора нескольких блоков (multisel.js)
    const hk = () => globalThis.SpeakMasterHooks || {};
    const queueMode = () => !!(hk().mode && hk().mode());

    // ───────────── CSS Custom Highlight API (слово, выбор, очередь) ─────────────

    function hasHighlight() {
        return typeof CSS !== "undefined" && !!CSS.highlights && typeof Highlight === "function";
    }

    function warnNoHighlight() {
        if (warnedNoHl) return;
        warnedNoHl = true;
        console.warn(
            "[Speak-master] CSS Custom Highlight API недоступен или заблокирован: " +
            "подсветка слов и областей отключена, остаются рамки, свечение, буква и прогресс на кнопке."
        );
    }

    // Значения подставлены литералами: переменные :root не действуют внутри Shadow DOM страниц
    function pageCss() {
        const [r, g, b] = hexToRgb(accent);
        const word = hlTransparent
            ? "background-color:transparent;"
            : `background-color:${accent};color:${contrastColor(accent)};`;
        return (
            `::highlight(${HL_WORD}){${word}}` +
            `::highlight(${HL_PICK}){background-color:rgba(${r},${g},${b},0.35);}` +
            `::highlight(${HL_QUEUE}){background-color:rgba(${r},${g},${b},0.18);}`
        );
    }

    function ensurePageStyle() {
        if (pageSheet || fallbackStyle) return;
        try {
            pageSheet = new CSSStyleSheet();
            pageSheet.replaceSync(pageCss());
            document.adoptedStyleSheets = [...document.adoptedStyleSheets, pageSheet];
        } catch (e) {
            // Firefox может запретить adoptedStyleSheets из контент-скрипта (Xray): обычный <style>
            pageSheet = null;
            fallbackStyle = document.createElement("style");
            fallbackStyle.textContent = pageCss();
            (document.head || document.documentElement).appendChild(fallbackStyle);
        }
    }

    function refreshPageStyle() {
        try {
            if (pageSheet) pageSheet.replaceSync(pageCss());
            else if (fallbackStyle) fallbackStyle.textContent = pageCss();
        } catch (e) {
            /* ignore */
        }
    }

    // Стили документа не действуют внутри open Shadow DOM — подключаем лист к каждому корню
    function adoptInShadow(node) {
        const root = node && node.getRootNode ? node.getRootNode() : null;
        if (!root || !root.host || !pageSheet || adoptedRoots.has(root)) return;
        try {
            root.adoptedStyleSheets = [...root.adoptedStyleSheets, pageSheet];
            adoptedRoots.add(root);
        } catch (e) {
            /* ignore */
        }
    }

    function setRanges(name, ranges, priority) {
        if (!hasHighlight()) {
            if (ranges && ranges.length) warnNoHighlight();
            return;
        }
        try {
            if (!ranges || !ranges.length) {
                CSS.highlights.delete(name);
                return;
            }
            ensurePageStyle();
            ranges.forEach((r) => adoptInShadow(r.startContainer));
            const h = new Highlight(...ranges);
            h.priority = priority;
            CSS.highlights.set(name, h);
        } catch (e) {
            warnNoHighlight();
        }
    }

    function clearHighlights() {
        letterReset();
        if (hasHighlight()) CSS.highlights.delete(HL_WORD);
        glowRange = null;
        updateGlow();
    }

    // Автопрокрутка (настройка): слово ближе 20 % высоты окна к краю плавно возвращается к центру
    function autoScrollTo(range) {
        if (!autoScroll) return;
        const now = performance.now();
        if (now - lastAutoScroll < AUTOSCROLL_GAP_MS) return;
        let r;
        try {
            r = range.getBoundingClientRect();
        } catch (e) {
            return;
        }
        const margin = Math.min(120, window.innerHeight * 0.2);
        if (r.top >= margin && r.bottom <= window.innerHeight - margin) return;
        lastAutoScroll = now;
        const el = SM.parentEl(range.startContainer);
        if (el && el.scrollIntoView) el.scrollIntoView({ block: "center", inline: "nearest", behavior: "smooth" });
    }

    function highlightWord(charIndex, length) {
        if (!current) return;
        const range = SM.wordRange(current, charIndex, length);
        if (!range) return;

        setRanges(HL_WORD, [range], 2);
        glowRange = range;
        updateGlow();
        letterOnWord(charIndex, length);
        autoScrollTo(range);

        const hooks = globalThis.SpeakMasterHooks;
        if (hooks && hooks.word) hooks.word(range);
    }

    // ───────────── Подсветка буквы в момент произношения (оверлей) ─────────────

    function letterReset() {
        if (letter.timer) clearInterval(letter.timer);
        letter.timer = 0;
        letter.len = 0;
        letter.shown = -1;
        letter.prevAt = 0;
        letter.prevLen = 0;
        letter.msPerChar = LETTER_DEFAULT_MS;
        letterRange = null;
        updateLetter();
    }

    function letterRateHint(rate) {
        const r = Number(rate);
        if (Number.isFinite(r) && r > 0) {
            letter.msPerChar = Math.min(Math.max(LETTER_DEFAULT_MS / r, 15), 300);
        }
    }

    function letterOnWord(charIndex, length) {
        if (!current) return;
        const text = current.text;
        let s = charIndex;
        while (s < text.length && text[s] === " ") s++;
        if (s >= text.length) return;

        let e;
        if (length > 0) {
            e = s + length;
        } else {
            const sp = text.indexOf(" ", s);
            e = sp < 0 ? text.length : sp;
        }
        e = Math.min(Math.max(e, s + 1), text.length);

        const now = performance.now();
        // Калибровка: интервал между словами делится на длину предыдущего слова и пробел
        if (letter.prevAt && letter.prevLen > 0) {
            const per = (now - letter.prevAt) / (letter.prevLen + 1);
            if (per >= 20 && per <= 300) letter.msPerChar = letter.msPerChar * 0.6 + per * 0.4;
        }
        letter.prevAt = now;
        letter.prevLen = e - s;
        letter.base = s;
        letter.len = e - s;
        letter.shown = -1;
        letter.t0 = now;

        letterTick();
        if (!letter.timer) letter.timer = setInterval(letterTick, LETTER_TICK_MS);
    }

    function letterTick() {
        if (!letter.len || !current) return;
        const k = Math.min(letter.len - 1, Math.floor((performance.now() - letter.t0) / letter.msPerChar));
        if (k === letter.shown) return;
        letter.shown = k;
        letterRange = SM.wordRange(current, letter.base + k, 1);
        updateLetter();
    }

    // Оверлей буквы: выше слова на LETTER_PAD_Y сверху и снизу, подложка и свечение выбранного цвета
    function updateLetter() {
        if (!ui) return;
        const el = ui.letter;
        if (!letterRange) {
            el.style.display = "none";
            return;
        }
        let rect = null;
        try {
            const rs = letterRange.getClientRects();
            rect = rs.length ? rs[0] : null;
        } catch (e) {
            rect = null;
        }
        const ch = letterRange.toString();
        if (!rect || rect.width < 1 || rect.height < 1 || !ch.trim()) {
            el.style.display = "none";
            return;
        }
        const holder = SM.parentEl(letterRange.startContainer);
        if (holder && holder.nodeType === 1) {
            const cs = getComputedStyle(holder);
            el.style.fontFamily = cs.fontFamily;
            el.style.fontSize = cs.fontSize;
            el.style.fontStyle = cs.fontStyle;
        }
        const h = rect.height + LETTER_PAD_Y * 2;
        el.textContent = ch;
        el.style.display = "block";
        el.style.left = `${rect.left}px`;
        el.style.top = `${rect.top - LETTER_PAD_Y}px`;
        el.style.width = `${rect.width}px`;
        el.style.height = `${h}px`;
        el.style.lineHeight = `${h}px`;
    }

    // ───────────── Свечение слова и маркер строки ─────────────

    function updateGlow() {
        if (!ui) return;
        let n = 0;
        let first = null;
        if (glowRange) {
            let rects = [];
            try {
                rects = glowRange.getClientRects();
            } catch (e) {
                rects = [];
            }
            for (let i = 0; i < rects.length; i++) {
                const r = rects[i];
                if (r.width < 1 || r.height < 1) continue;
                let el = glowPool[n];
                if (!el) {
                    el = document.createElement("div");
                    el.className = "glow";
                    ui.root.insertBefore(el, ui.btn);
                    glowPool[n] = el;
                }
                el.style.display = "block";
                el.style.left = `${r.left}px`;
                el.style.top = `${r.top}px`;
                el.style.width = `${r.width}px`;
                el.style.height = `${r.height}px`;
                if (!first) first = r;
                n++;
            }
        }
        for (let i = n; i < glowPool.length; i++) glowPool[i].style.display = "none";
        updateMarker(first);
    }

    function updateMarker(r) {
        const info = readRect();
        if (!r || !info || r.bottom < 0 || r.top > window.innerHeight) {
            ui.marker.classList.remove("visible");
            return;
        }
        ui.marker.classList.add("visible");
        ui.marker.style.left = `${info.rect.left - info.pad - 7}px`;
        ui.marker.style.top = `${r.top}px`;
        ui.marker.style.height = `${r.height}px`;
    }

    // ───────────── Рамка чтения (блок или выделение через несколько блоков) ─────────────

    function readRect() {
        const s = session;
        if (!s) return null;

        // Очередь из нескольких элементов: рамки рисует multisel.js, здесь нужен только общий охват
        if (s.blocks) {
            let l = Infinity;
            let t = Infinity;
            let r = -Infinity;
            let b = -Infinity;
            s.blocks.forEach((el) => {
                if (!el.isConnected) return;
                const q = el.getBoundingClientRect();
                if (q.width === 0 && q.height === 0) return;
                l = Math.min(l, q.left);
                t = Math.min(t, q.top);
                r = Math.max(r, q.right);
                b = Math.max(b, q.bottom);
            });
            if (l === Infinity) return null;
            return { rect: { left: l, top: t, right: r, bottom: b, width: r - l, height: b - t }, pad: 0, multi: true };
        }

        let rect = null;
        let pad = 0;
        try {
            if (s.region && s.range) {
                rect = visRect(s.range);
                pad = SEL_PAD;
            } else if (s.target && s.target.isConnected) {
                rect = textRect(s.target) || s.target.getBoundingClientRect();
            }
        } catch (e) {
            rect = null;
        }
        if (!rect || (rect.width === 0 && rect.height === 0)) return null;
        return { rect, pad };
    }

    function updateReadFrame() {
        if (!ui) return;
        const frame = ui.readFrame;
        const info = readRect();
        if (!info || info.multi) {
            frame.classList.remove("visible", "active", "reading");
            return;
        }
        const { rect, pad } = info;
        const offscreen = rect.bottom < 0 || rect.top > window.innerHeight ||
            rect.right < 0 || rect.left > window.innerWidth;
        frame.classList.toggle("visible", !offscreen);
        frame.classList.add("reading", "active");
        if (offscreen) return;

        frame.style.left = `${rect.left - pad}px`;
        frame.style.top = `${rect.top - pad}px`;
        frame.style.width = `${rect.width + pad * 2}px`;
        frame.style.height = `${rect.height + pad * 2}px`;
    }

    // ───────────── Настройки (storage) ─────────────

    function applyHl(value) {
        if (value === "transparent") {
            hlTransparent = true;
            accent = DEFAULT_UI.hlColor;
        } else {
            hlTransparent = false;
            accent = HEX_RE.test(value) ? value.toLowerCase() : DEFAULT_UI.hlColor;
        }
        if (ui) applyAccentToUi();
        refreshPageStyle();
    }

    function applyLetter(value) {
        letterPref = HEX_RE.test(value) ? value.toLowerCase() : "invert";
        if (ui) applyAccentToUi();
    }

    function applySettings(s) {
        if (typeof s.showButton === "boolean") showButton = s.showButton;
        if (typeof s.extensionEnabled === "boolean") extensionEnabled = s.extensionEnabled;
        if (typeof s.autoScroll === "boolean") autoScroll = s.autoScroll;
        if (typeof s.hoverRead === "boolean") hoverRead = s.hoverRead;
        if (typeof s.hlColor === "string") applyHl(s.hlColor);
        if (typeof s.letterColor === "string") applyLetter(s.letterColor);

        if (!extensionEnabled) {
            if (speaking || session) stopSpeech();
            clearHighlights();
            resetSpeechState();
            hideNow();
        } else if (!showButton && !pinned) {
            hideNow();
        }
    }

    api.storage.local
        .get({ ui: DEFAULT_UI })
        .then(({ ui: stored }) => applySettings({ ...DEFAULT_UI, ...(stored || {}) }))
        .catch(() => {});

    api.storage.onChanged.addListener((changes, area) => {
        if (area !== "local" || !changes.ui) return;
        applySettings({ ...DEFAULT_UI, ...(changes.ui.newValue || {}) });
    });

    // ───────────── Shadow DOM интерфейс ─────────────

    function makeFrame() {
        const el = document.createElement("div");
        el.className = "frame";
        const svg = document.createElementNS(SVG_NS, "svg");
        const rect = document.createElementNS(SVG_NS, "rect");
        rect.setAttribute("x", "1");
        rect.setAttribute("y", "1");
        rect.setAttribute("width", "100%");
        rect.setAttribute("height", "100%");
        svg.appendChild(rect);
        el.appendChild(svg);
        return el;
    }

    function ensureUi() {
        if (ui) return ui;

        const host = document.createElement("div");
        host.id = HOST_ID;
        host.style.cssText =
            "all: initial; position: fixed; top: 0; left: 0; width: 0; height: 0; z-index: 2147483647;";
        const root = host.attachShadow({ mode: "closed" });

        const style = document.createElement("style");
        style.textContent = SHADOW_CSS;

        const frame = makeFrame();
        const readFrame = makeFrame();

        const marker = document.createElement("div");
        marker.className = "marker";

        const letterEl = document.createElement("div");
        letterEl.className = "letter";

        const btn = document.createElement("div");
        btn.className = "btn";
        btn.setAttribute("role", "button");
        btn.setAttribute("tabindex", "0");
        btn.setAttribute("aria-label", api.i18n.getMessage("btnReadAria"));

        const fill = document.createElement("div");
        fill.className = "fill";
        fill.setAttribute("role", "progressbar");
        fill.setAttribute("aria-valuemin", "0");
        fill.setAttribute("aria-valuemax", "100");
        fill.setAttribute("aria-valuenow", "0");

        const icon = document.createElement("span");
        icon.className = "icon";
        icon.textContent = "🔊";

        btn.append(fill, icon);
        root.append(style, frame, readFrame, marker, letterEl, btn);
        document.documentElement.appendChild(host);

        btn.addEventListener("mouseenter", onBtnEnter);
        btn.addEventListener("mouseleave", onBtnLeave);
        // Нажатие на кнопку не должно снимать выделение текста на странице
        btn.addEventListener("mousedown", (e) => {
            if (e.button === 0) e.preventDefault();
        });
        btn.addEventListener("click", activate);
        btn.addEventListener("keydown", (e) => {
            if (e.altKey || e.ctrlKey || e.metaKey) return;
            if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                activate();
            }
        });

        ui = { host, root, btn, icon, fill, frame, readFrame, marker, letter: letterEl };
        applyAccentToUi();
        return ui;
    }

    function applyAccentToUi() {
        if (!ui) return;
        const [r, g, b] = hexToRgb(accent);
        const bg = letterBg();
        const [lr, lg, lb] = hexToRgb(bg);
        ui.host.style.setProperty("--sm-accent", accent);
        ui.host.style.setProperty("--sm-inv", bg);
        ui.host.style.setProperty("--sm-inv-fg", contrastColor(bg));
        ui.host.style.setProperty("--sm-inv-glow", `rgba(${lr}, ${lg}, ${lb}, 0.6)`);
        ui.host.style.setProperty("--sm-frame", `rgba(${r}, ${g}, ${b}, 0.35)`);
        ui.host.style.setProperty("--sm-glow", `rgba(${r}, ${g}, ${b}, 0.55)`);
    }

    // Значок кнопки: 🔊 обычный, ☰ режим выбора, ■ идёт чтение (клик сбрасывает)
    function updateUi() {
        if (!ui) return;
        const reading = ownReading();
        let glyph = "🔊";
        let label = "btnReadAria";
        if (reading) {
            glyph = "■";
            label = "btnStopAria";
        } else if (queueMode()) {
            glyph = "☰";
            label = "btnQueueAria";
        }
        ui.icon.textContent = glyph;
        ui.btn.setAttribute("aria-label", api.i18n.getMessage(label));
        if (!reading) setProgress(0);
        updateReadFrame();
    }

    function setProgress(pct) {
        if (!ui) return;
        ui.fill.style.transform = `scaleX(${pct / 100})`;
        ui.fill.setAttribute("aria-valuenow", String(pct));
    }

    // Прогресс на кнопке и на значке расширения (фон получает только смену целого процента)
    function showProgress(charIndex, total) {
        if (total <= 0) return;
        const pct = Math.min(100, Math.round((charIndex / total) * 100));
        if (pct !== lastPct) {
            lastPct = pct;
            safeSend({ method: "progress_ui", pct });
            const h = hk();
            if (h.progress) h.progress(pct);
        }
        if (ownReading()) setProgress(pct);
    }

    function reposition() {
        if (!ui || !currentTarget) return;
        if (!currentTarget.isConnected) {
            hideNow();
            return;
        }
        const rect = textRect(currentTarget) || currentTarget.getBoundingClientRect();
        const offscreen = rect.bottom < 0 || rect.top > window.innerHeight ||
            rect.right < 0 || rect.left > window.innerWidth;
        // Читаемый блок обводит рамка чтения: рамка наведения над ним не нужна
        const covered = !!session && session.target === currentTarget;
        ui.btn.classList.toggle("visible", !offscreen);
        ui.frame.classList.toggle("visible", !offscreen && !covered);
        if (offscreen) return;

        let left;
        let top;
        if (rect.left < BTN_SIZE + 12) {
            left = Math.max(4, rect.left);
            top = Math.max(4, rect.top - BTN_SIZE - 2);
        } else {
            left = rect.left - BTN_SIZE - 4;
            top = Math.min(Math.max(rect.top, 4), Math.max(rect.bottom - BTN_SIZE - 2, 4));
        }
        ui.btn.style.left = `${left}px`;
        ui.btn.style.top = `${top}px`;

        ui.frame.style.left = `${rect.left}px`;
        ui.frame.style.top = `${rect.top}px`;
        ui.frame.style.width = `${rect.width}px`;
        ui.frame.style.height = `${rect.height}px`;
    }

    function repositionAll() {
        reposition();
        updateReadFrame();
        updateGlow();
        updateLetter();
    }

    // При прокрутке блок под неподвижным курсором определяется заново
    function recheckHover() {
        if (!ui || lastMouse.x < 0 || nearBtn) return;
        if (pinned && performance.now() - pinTime < 1500) return;
        pinned = false;
        const el = document.elementFromPoint(lastMouse.x, lastMouse.y);
        if (!el) {
            hideNow();
            return;
        }
        if (el === ui.host) return;
        const t = blockAtPoint(lastMouse.x, lastMouse.y, el);
        if (t === currentTarget) return;
        if (t && showButton) showBtn(t, false);
        else hideNow();
    }

    const scheduleReposition = () => {
        if (rafId) return;
        rafId = requestAnimationFrame(() => {
            rafId = 0;
            recheckHover();
            repositionAll();
        });
    };

    function showBtn(el, force) {
        if (!extensionEnabled || (!showButton && !force)) return;
        ensureUi();
        currentTarget = el;
        lastTarget = el;
        updateUi();
        reposition();
    }

    function hideNow() {
        if (hideTimer) clearTimeout(hideTimer);
        if (hoverTimer) clearTimeout(hoverTimer);
        pinned = false;
        currentTarget = null;
        if (ui) {
            ui.btn.classList.remove("visible", "loading");
            ui.frame.classList.remove("visible");
        }
    }

    function hideBtn() {
        if (hideTimer) clearTimeout(hideTimer);
        hideTimer = setTimeout(() => {
            if (nearBtn || pinned) return;
            hideNow();
        }, HIDE_DELAY_MS);
    }

    // ───────────── Озвучивание (Web Speech API через tts.js) ─────────────

    // Сброс состояния чтения; multisel.js через hooks.end сбрасывает режим выбора и очередь
    function resetSpeechState() {
        speaking = false;
        speakingTarget = null;
        current = null;
        session = null;
        lastPct = -1;
        safeSend({ method: "progress_ui", pct: 0 });
        {
            const h = hk();
            if (h.progress) h.progress(0);
        }
        lastPct = -1;
        setProgress(0);
        updateUi();

        const hooks = globalThis.SpeakMasterHooks;
        if (hooks && hooks.end) hooks.end();
    }

    function onSpeechEnd(reason) {
        if (reason === "done" && continueReading()) return;
        clearHighlights();
        resetSpeechState();
        safeSend({ method: "release" });
        hideBtn();
    }

    function stopSpeech() {
        speechGen++;
        engine.stop();
        clearHighlights();
        resetSpeechState();
        safeSend({ method: "release" });
        hideBtn();
    }

    async function say(text, lang) {
        const gen = ++speechGen;
        let settings = DEFAULT_SPEECH;
        try {
            settings = { ...DEFAULT_SPEECH, ...(await api.storage.local.get(DEFAULT_SPEECH)) };
        } catch (e) {
            /* значения по умолчанию */
        }
        if (gen !== speechGen) return;

        letterRateHint(settings.rateValue);
        safeSend({ method: "claim" });
        lastPct = -1;
        showProgress(0, 1);
        engine.speak({
            text,
            lang,
            settings,
            on: {
                start: () => {
                    if (gen !== speechGen) return;
                    speaking = true;
                    updateUi();
                },
                word: (charIndex, length, total) => {
                    if (gen !== speechGen) return;
                    highlightWord(charIndex, length);
                    showProgress(charIndex, total);
                },
                progress: (charIndex, total) => {
                    if (gen !== speechGen) return;
                    showProgress(charIndex, total);
                },
                end: (reason) => {
                    if (gen !== speechGen) return;
                    onSpeechEnd(reason);
                }
            }
        });
    }

    function startReading(s) {
        ensureUi();
        session = s;
        current = s.data;
        speakingTarget = s.target;
        clearHighlights();
        updateUi();
        say(s.data.text, s.lang);
    }

    // Остаток длинного текста (сбор ограничен MAX_COLLECT_CHARS) подгружается по ходу чтения
    function continueReading() {
        const s = session;
        if (!s || !s.data || !s.data.next || !s.range) return false;
        const range = s.range.cloneRange();
        try {
            range.setStart(s.data.next.node, 0);
        } catch (e) {
            return false;
        }
        const data = SM.collect(range, { limit: MAX_COLLECT_CHARS, skipLists: s.skipLists });
        if (!data.text) return false;
        s.data = data;
        current = data;
        setProgress(0);
        say(data.text, s.lang);
        return true;
    }

    function speakBlock(target) {
        // Повторное чтение того же блока = сброс
        if (speaking && speakingTarget === target) {
            stopSpeech();
            return;
        }
        const range = document.createRange();
        range.selectNodeContents(target);
        const skipLists = target.matches("li");
        const data = SM.collect(range, { limit: MAX_COLLECT_CHARS, skipLists });
        if (!data.text) return;
        startReading({ data, target, range, skipLists, lang: langOf(target), region: false });
    }

    // Выделение через несколько блоков читается единым потоком в одной пунктирной рамке
    function readSelection() {
        const sel = window.getSelection();
        if (!sel || sel.isCollapsed || !sel.rangeCount) return false;
        const range = sel.getRangeAt(0).cloneRange();
        const data = SM.collect(range, { limit: MAX_COLLECT_CHARS });
        if (!data.text) return false;

        const anchor = range.commonAncestorContainer;
        const el = anchor.nodeType === 1 ? anchor : SM.parentEl(anchor);
        startReading({ data, target: null, range, skipLists: false, lang: langOf(el), region: true });
        sel.removeAllRanges(); // ::selection перекрывает кастомную подсветку
        return true;
    }

    // Запасной путь (контекстное меню, СКМ, кнопка): голый текст без карты DOM и подсветки
    function speakText(text) {
        const clean = String(text || "").replace(/\s+/g, " ").trim();
        if (!clean) return false;
        ensureUi();
        session = { data: null, target: null, range: null, skipLists: false, lang: langOf(document.body), region: false };
        current = null;
        speakingTarget = null;
        clearHighlights();
        updateUi();
        say(clean, session.lang);
        return true;
    }

    function hasSelection() {
        const sel = window.getSelection();
        return !!sel && !sel.isCollapsed && String(sel).trim().length > 0;
    }

    // Чтение выделенного текста, как по СКМ; false, если выделения нет
    function readSelectedOrRaw() {
        const live = hasSelection() ? String(window.getSelection()).trim() : "";
        const text = live || selSnap;
        if (!text) return false;
        if (live && readSelection()) return true;
        return speakText(text);
    }

    // Общее действие кнопки рядом с блоком, СКМ и кнопки «Читать»:
    // очередь, сброс, выделение, блок
    function primaryAction() {
        if (queueMode()) {
            const h = hk();
            if (h.queueAction) h.queueAction();
            return;
        }
        if (ownReading()) {
            stopSpeech();
            return;
        }
        if (readSelectedOrRaw()) return;
        if (currentTarget) speakBlock(currentTarget);
    }

    function activate() {
        if (hoverTimer) clearTimeout(hoverTimer);
        if (ui) ui.btn.classList.remove("loading");
        primaryAction();
    }

    function onBtnEnter() {
        if (!extensionEnabled) return;
        if (hideTimer) clearTimeout(hideTimer);
        nearBtn = true;
        if (!hoverRead || queueMode() || ownReading()) return;
        ui.btn.classList.add("loading");
        hoverTimer = setTimeout(() => {
            ui.btn.classList.remove("loading");
            if (!ownReading()) primaryAction();
        }, HOVER_ACTIVATE_MS);
    }

    function onBtnLeave() {
        nearBtn = false;
        if (hoverTimer) clearTimeout(hoverTimer);
        if (ui) ui.btn.classList.remove("loading");
        hideBtn();
    }

    // ───────────── Определение блока ─────────────

    function findBlock(el) {
        // Наведение на любую часть контейнера (уведомление YouTube) → блок с текстом внутри него
        for (const [box, content] of SITE_REDIRECT) {
            const holder = el.closest(box);
            if (holder) {
                const inner = holder.querySelector(content);
                if (!inner) return null;
                el = inner;
                break;
            }
        }

        if (el.closest(NO_READ_SELECTOR)) return null;
        const target = el.closest(READ_SELECTOR);
        if (!target) return null;
        if (target.matches(CONTAINER_SELECTOR) && target.querySelector(INNER_LEAF_SELECTOR)) return null;

        // Семантический блок с блоком сайта внутри (td.message → .post_body) целиком не читается
        if (!target.matches(SITE_SELECTOR) && target.querySelector(SITE_SELECTOR)) return null;

        const len = (target.textContent || "").trim().length;
        if (len === 0) return null;
        if (len <= MIN_TEXT_LENGTH && !target.matches(SITE_SELECTOR)) return null;
        return target;
    }

    // Текстовый охват блока: бокс элемента может быть выше видимого текста и перекрывать соседей
    const HIT_PAD = 6;

    // Реально видимый текст блока: учитываются overflow/line-clamp, opacity, visibility и скрытый текст 1×1 px.
    // Полный текст при этом читается целиком (его собирает collect.js), рамка строится только по видимому
    function clipsOf(el, memo) {
        if (!el || el.nodeType !== 1) return [];
        if (memo.has(el)) return memo.get(el);
        const up = clipsOf(SM.parentEl(el), memo);
        let res = up;
        if (el !== document.documentElement && el !== document.body) {
            const cs = getComputedStyle(el);
            if (cs.overflowX !== "visible" || cs.overflowY !== "visible") {
                const r = el.getBoundingClientRect();
                if (r.width || r.height) res = up.concat([r]);
            }
        }
        memo.set(el, res);
        return res;
    }

    function addRects(rects, clips, acc) {
        for (const q of rects) {
            if (q.width < 2 && q.height < 2) continue;
            let l = q.left;
            let t = q.top;
            let r = q.right;
            let b = q.bottom;
            for (const c of clips) {
                l = Math.max(l, c.left);
                t = Math.max(t, c.top);
                r = Math.min(r, c.right);
                b = Math.min(b, c.bottom);
            }
            if (r - l < 1 || b - t < 1) continue;
            acc.l = Math.min(acc.l, l);
            acc.t = Math.min(acc.t, t);
            acc.r = Math.max(acc.r, r);
            acc.b = Math.max(acc.b, b);
        }
    }

    function visRect(range) {
        const acc = { l: Infinity, t: Infinity, r: -Infinity, b: -Infinity };
        const memo = new Map();
        let root = null;
        try {
            const c = range.commonAncestorContainer;
            root = c.nodeType === 1 ? c : c.parentElement;
        } catch (e) {
            return null;
        }
        if (!root) return null;

        let exact = false;
        try {
            const tmp = { l: Infinity, t: Infinity, r: -Infinity, b: -Infinity };
            const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
            const tr = document.createRange();
            let iter = 0;
            let used = 0;
            let n;
            exact = true;
            while ((n = walker.nextNode())) {
                if (++iter > 3000) {
                    exact = false;
                    break;
                }
                if (!/\S/.test(n.data)) continue;
                if (!range.intersectsNode(n)) continue;
                if (++used > 150) {
                    exact = false;
                    break;
                }
                const p = n.parentElement;
                if (!p) continue;
                if (typeof p.checkVisibility === "function" &&
                    !p.checkVisibility({ checkVisibilityCSS: true, checkOpacity: true })) continue;
                tr.setStart(n, n === range.startContainer ? range.startOffset : 0);
                tr.setEnd(n, n === range.endContainer ? range.endOffset : n.data.length);
                addRects(tr.getClientRects(), clipsOf(p, memo), tmp);
            }
            if (exact) Object.assign(acc, tmp);
        } catch (e) {
            exact = false;
        }

        if (!exact) {
            // Быстрый путь для больших диапазонов: по клиентским прямоугольникам диапазона с учётом обрезки
            acc.l = Infinity;
            acc.t = Infinity;
            acc.r = -Infinity;
            acc.b = -Infinity;
            try {
                addRects(range.getClientRects(), clipsOf(root, memo), acc);
            } catch (e) {
                return null;
            }
        }
        if (acc.l === Infinity) return null;
        return { left: acc.l, top: acc.t, right: acc.r, bottom: acc.b, width: acc.r - acc.l, height: acc.b - acc.t };
    }

    function textRect(el) {
        try {
            const r = document.createRange();
            r.selectNodeContents(el);
            return visRect(r);
        } catch (e) {
            return null;
        }
    }

    function blockAtPoint(x, y, first) {
        let list = [];
        try {
            list = document.elementsFromPoint(x, y).slice(0, 8);
        } catch (e) {
            list = [];
        }
        if (first && !list.includes(first)) list.unshift(first);
        for (const n of list) {
            if (!n || n.nodeType !== 1 || n.closest(IGNORE_TARGET_SELECTOR)) continue;
            const b = findBlock(n);
            if (!b) continue;
            const r = textRect(b);
            if (r && x >= r.left - HIT_PAD && x <= r.right + HIT_PAD &&
                y >= r.top - HIT_PAD && y <= r.bottom + HIT_PAD) return b;
        }
        return null;
    }

    const processMouse = throttle((e) => {
        if (!extensionEnabled) return;

        if (pinned) {
            if (pinMouse && Math.hypot(e.clientX - pinMouse.x, e.clientY - pinMouse.y) < PIN_RELEASE_PX) return;
            pinned = false;
        }
        if (!showButton) return;

        if (ui && ui.btn.classList.contains("visible")) {
            const r = ui.btn.getBoundingClientRect();
            const near =
                e.clientX > r.left - 30 && e.clientX < r.right + 30 &&
                e.clientY > r.top - 30 && e.clientY < r.bottom + 30;
            if (near) {
                nearBtn = true;
                if (hideTimer) clearTimeout(hideTimer);
                return;
            }
            nearBtn = false;
        }

        const el = elementFromEvent(e);
        if (!el) return;
        if (ui && el === ui.host) {
            if (hideTimer) clearTimeout(hideTimer);
            return;
        }
        if (el.closest(IGNORE_TARGET_SELECTOR)) {
            hideBtn();
            return;
        }

        const target = blockAtPoint(e.clientX, e.clientY, el);
        if (target) {
            if (hideTimer) clearTimeout(hideTimer);
            showBtn(target, false);
        } else {
            hideBtn();
        }
    }, MOUSE_THROTTLE_MS);

    document.addEventListener("mousemove", (e) => {
        lastMouse = { x: e.clientX, y: e.clientY };
        processMouse(e);
    }, { passive: true, capture: true });
    window.addEventListener("scroll", scheduleReposition, { passive: true, capture: true });
    window.addEventListener("resize", scheduleReposition, { passive: true });

    // Речь не должна переживать уход со страницы
    window.addEventListener("pagehide", () => {
        speechGen++;
        engine.stop();
        safeSend({ method: "release" });
    });

    // ───────────── Навигация по блокам ─────────────

    function readableBlocks() {
        const out = [];
        document.querySelectorAll(READ_SELECTOR).forEach((el) => {
            if (findBlock(el) !== el) return;
            if (el.querySelector(NAV_CHILD_SELECTOR)) return;
            if (el.getClientRects().length === 0) return;
            if (typeof el.checkVisibility === "function" &&
                !el.checkVisibility({ checkVisibilityCSS: true })) {
                return;
            }
            out.push(el);
        });
        return out;
    }

    // Переход к блоку: кнопка встаёт на него; o.hold принуждает к прокрутке в центр, o.smooth делает её плавной
    function goTo(next, opts) {
        const o = opts || {};
        const r = next.getBoundingClientRect();
        if (o.hold || r.top < 0 || r.bottom > window.innerHeight) {
            next.scrollIntoView({
                block: "center",
                inline: "nearest",
                behavior: o.smooth ? "smooth" : "auto"
            });
        }
        pinned = true;
        pinTime = performance.now();
        pinMouse = { ...lastMouse };
        showBtn(next, true);
        if (ui) ui.btn.focus({ preventScroll: true });
    }

    function navigate(dir, opts) {
        const list = readableBlocks();
        if (!list.length) return;

        let next = null;
        const base = currentTarget || lastTarget;
        if (base && base.isConnected) {
            const cur = base;
            if (dir > 0) {
                next = list.find((el) =>
                    !cur.contains(el) && (cur.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING));
            } else {
                for (let i = list.length - 1; i >= 0; i--) {
                    const el = list[i];
                    if (!el.contains(cur) && (cur.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_PRECEDING)) {
                        next = el;
                        break;
                    }
                }
            }
        } else if (dir > 0) {
            next = list.find((el) => el.getBoundingClientRect().bottom > 0);
        } else {
            next = [...list].reverse().find((el) => el.getBoundingClientRect().top < window.innerHeight);
        }
        if (!next) return;
        goTo(next, opts);
    }

    // Первый или последний читаемый блок страницы
    function navigateEdge(first) {
        const list = readableBlocks();
        if (!list.length) return;
        goTo(first ? list[0] : list[list.length - 1], { hold: true });
    }

    window.addEventListener("keydown", (e) => {
        if (!extensionEnabled) return;

        if (e.key === "Escape") {
            if (speaking || session) stopSpeech();
            else if (pinned) hideNow();
            return;
        }

        const target = elementFromEvent(e);
        if (target && target.closest(IGNORE_TARGET_SELECTOR) && !(ui && target === ui.host)) return;

        if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                e.stopPropagation();
                navigate(e.key === "ArrowDown" ? 1 : -1);
            } else if (e.key === "Enter" && currentTarget) {
                e.preventDefault();
                e.stopPropagation();
                activate();
            }
        }
    }, true);

    // Колесо над кнопкой: переход к соседнему блоку и сразу чтение.
    // Системный курсор сдвинуть нельзя, поэтому после первого шага колесо обрабатывается ещё 1,2 с
    let lastWheelNav = 0;
    let wheelBusyUntil = 0;
    window.addEventListener("wheel", (e) => {
        if (!extensionEnabled || !ui || e.ctrlKey || queueMode() || !e.deltaY) return;
        const now = performance.now();
        let hit = false;
        if (ui.btn.classList.contains("visible")) {
            const r = ui.btn.getBoundingClientRect();
            hit = e.clientX > r.left - 30 && e.clientX < r.right + 30 &&
                e.clientY > r.top - 30 && e.clientY < r.bottom + 30;
        }
        if (!hit && !(pinned && now - lastWheelNav < 1200)) return;
        e.preventDefault();
        e.stopPropagation();
        if (now < wheelBusyUntil) return;
        wheelBusyUntil = now + 180;
        lastWheelNav = now;
        const prev = currentTarget;
        navigate(e.deltaY > 0 ? 1 : -1, {});
        if (hoverRead && currentTarget && currentTarget !== prev) speakBlock(currentTarget);
    }, { passive: false, capture: true });

    // ───────────── Средняя кнопка мыши ─────────────

    // Снимок выделения: надёжнее, чем getSelection() в момент нажатия (Shadow DOM, сброс страницей)
    document.addEventListener("selectionchange", () => {
        const sel = window.getSelection();
        selSnap = sel && !sel.isCollapsed ? String(sel).trim() : "";
    }, { passive: true });

    function swallowMiddle(e) {
        e.preventDefault();
        e.stopPropagation();
        mmbSwallow = true;
        clearTimeout(mmbTimer);
        mmbTimer = setTimeout(() => { mmbSwallow = false; }, 700);
    }

    // СКМ дублирует кнопку рядом с блоком. Штатный автоскролл гасится на mousedown, mouseup и auxclick.
    // По ссылке <a href> СКМ не перехватывается: остаётся штатное открытие в новой вкладке
    window.addEventListener("mousedown", (e) => {
        if (!extensionEnabled || e.button !== 1) return;
        const el = elementFromEvent(e);
        if (!el) return;

        // СКМ по самой кнопке чтения
        if (ui && el === ui.host) {
            swallowMiddle(e);
            activate();
            return;
        }
        if (el.closest(IGNORE_TARGET_SELECTOR)) return;
        if (el.closest("a[href]")) return;

        if (queueMode()) {
            swallowMiddle(e);
            const h = hk();
            if (h.queueAction) h.queueAction();
            return;
        }
        if (ownReading()) {
            swallowMiddle(e);
            stopSpeech();
            return;
        }
        if (hasSelection() || selSnap) {
            swallowMiddle(e);
            readSelectedOrRaw();
            return;
        }
        const target = blockAtPoint(e.clientX, e.clientY, el);
        if (target) {
            swallowMiddle(e);
            speakBlock(target);
        }
    }, true);

    const eatMiddle = (e) => {
        if (e.button !== 1 || !mmbSwallow) return;
        e.preventDefault();
        e.stopPropagation();
        if (e.type === "auxclick") mmbSwallow = false;
    };
    window.addEventListener("mouseup", eatMiddle, true);
    window.addEventListener("auxclick", eatMiddle, true);

    // ───────────── Сообщения от background ─────────────

    api.runtime.onMessage.addListener((msg, sender, sendResponse) => {
        if (!msg) return;

        switch (msg.method) {
            case "stop_local":
                if (speaking || session) stopSpeech();
                break;
            // Запрос приходит во все фреймы вкладки: отвечает только фрейм с выделением
            case "read_selection":
                if (extensionEnabled && readSelection()) sendResponse({ ok: true });
                break;
            case "read_text":
                if (extensionEnabled) speakText(msg.text);
                break;
        }
    });

    // ───────────── Мост для multisel.js ─────────────

    const HL_NAMES = { queue: [HL_QUEUE, 0], pick: [HL_PICK, 1] };

    globalThis.SpeakMasterBridge = {
        enabled: () => extensionEnabled,
        speaking: () => speaking || !!session,
        accent: () => accent,
        findBlock,
        readableBlocks,
        navigate,
        navigateEdge,
        // ▶ панели. hoverOnly: срабатывание по наведению или колесу, повторно не сбрасывает
        readCurrent: (hoverOnly) => {
            const busy = speaking || !!session;
            const tgt = currentTarget || (lastTarget && lastTarget.isConnected ? lastTarget : null);
            const same = busy && (!tgt || (session && session.region) || speakingTarget === tgt);
            if (same) {
                if (!hoverOnly) stopSpeech();
                return true;
            }
            if (readSelectedOrRaw()) return true;
            if (tgt) {
                speakBlock(tgt);
                return true;
            }
            const first = readableBlocks().find((el) => el.getBoundingClientRect().bottom > 0);
            if (first) {
                speakBlock(first);
                return true;
            }
            return false;
        },
        blockAt: blockAtPoint,
        textRect,
        rangeRect: visRect,
        highlightRanges: (name, ranges) => {
            const h = HL_NAMES[name];
            if (h) setRanges(h[0], ranges, h[1]);
        },
        read: (data, blocks, lang) => {
            startReading({ data, target: null, range: null, skipLists: false, lang, region: true, blocks });
        },
        stop: () => stopSpeech(),
        refresh: () => updateUi()
    };
})();
