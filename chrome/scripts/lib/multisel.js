"use strict";

// Инструменты выделения: очередь блоков и областей (Alt+M), жесты ПКМ+ЛКМ / Ctrl+ЛКМ / Shift+выделение,
// счётчик символов (лимит 20 000) и перемещаемая панель управления.
// Читает очередь через SpeakMasterBridge (создаёт cscript.js).
(() => {
    if (globalThis.SpeakMasterHooks) return;

    const api = globalThis.browser || globalThis.chrome;
    const SM = globalThis.SpeakMasterCollect;
    const hooks = { word: null, end: null, mode: null, reading: null, queueAction: null };
    globalThis.SpeakMasterHooks = hooks;
    if (!api || !SM) return;

    const SVG_NS = "http://www.w3.org/2000/svg";
    const HOST_ID = "speak-master-multi";
    const CORE_HOST_ID = "speak-master-host";
    const MAX_CHARS = 20000;
    const DRAG_PX = 4;
    const SENT_END = /[.!?…:;,]["'»”’)\]]*$/;
    const SKIP_TARGET = 'input, textarea, select, [contenteditable=""], [contenteditable="true"]';
    const OWN_HOSTS = `#${HOST_ID}, #${CORE_HOST_ID}`;
    const DEFAULT_ACCENT = "#2ecc71";
    const CORNERS = ["lt", "rt", "lb", "rb"];
    const IS_TOP = window.top === window;

    const BUTTONS = [
        { id: "prev", glyph: "↑", key: "pnPrev", repeat: true },
        { id: "next", glyph: "↓", key: "pnNext", repeat: true },
        { id: "read", glyph: "▶", key: "pnRead" },
        { id: "multi", glyph: "☰", key: "pnMulti" },
        { id: "settings", glyph: "⚙", key: "pnSettings" },
        { id: "move", glyph: "✥", key: "pnMove" },
        { id: "close", glyph: "✕", key: "pnClose" }
    ];

    const CSS_TEXT = `
        :host {
            --a: #2ecc71;
            --ac: #000000;
            --af: rgba(46, 204, 113, 0.35);
            --ag: rgba(46, 204, 113, 0.55);
        }
        .f { position: fixed; box-sizing: border-box; pointer-events: none; display: none; }
        .f svg { position: absolute; inset: 0; width: 100%; height: 100%; overflow: visible; }
        .f rect {
            x: 1px; y: 1px;
            width: calc(100% - 2px); height: calc(100% - 2px);
            rx: 2px; fill: none;
            stroke: var(--af); stroke-width: 2; stroke-dasharray: 6 4;
        }
        .f.sel rect, .f.pick rect { stroke: var(--a); }
        .f.now rect {
            stroke: var(--a);
            filter: drop-shadow(0 0 3px var(--ag));
            animation: march 0.7s linear infinite;
        }
        @keyframes march { to { stroke-dashoffset: -10; } }
        .badge {
            position: absolute; top: -10px; left: -10px;
            min-width: 20px; height: 20px; padding: 0 5px; box-sizing: border-box;
            border-radius: 10px; background: var(--a); color: var(--ac);
            font: 700 12px/20px system-ui, sans-serif; text-align: center; white-space: nowrap;
        }
        .cnt {
            position: fixed; display: none; pointer-events: none; box-sizing: border-box;
            padding: 2px 8px; border-radius: 4px; background: #1a1a1a; color: #ffffff;
            border: 1px solid var(--a); font: 600 12px/18px system-ui, sans-serif;
            box-shadow: 0 2px 8px rgba(0, 0, 0, 0.5); white-space: nowrap;
        }
        .cnt.show { display: block; }
        .cnt.max { color: #ff6b6b; border-color: #ff6b6b; }
        .dock { position: fixed; pointer-events: none; }
        .dock > * { pointer-events: auto; }
        .ctl {
            display: none; gap: 4px; padding: 6px; box-sizing: border-box;
            background: #1a1a1a; border: 1px solid #444444; border-radius: 8px;
            box-shadow: 0 4px 15px rgba(0, 0, 0, 0.5); transition: opacity 0.15s;
        }
        .ctl.on { display: flex; }
        .ctl.trans { opacity: 0.55; }
        .ctl.reveal { opacity: 0; }
        .ctl.trans:hover, .ctl.reveal:hover { opacity: 1; }
        .ctl:focus-within, .ctl.dragging { opacity: 1; }
        .ctl button {
            min-width: 30px; height: 30px; padding: 0 6px; box-sizing: border-box;
            background: #262626; color: #ffffff; border: 1px solid #444444; border-radius: 6px;
            cursor: pointer; font: 15px/1 system-ui, sans-serif; touch-action: none; user-select: none;
        }
        .ctl button:hover { border-color: var(--a); }
        .ctl button { position: relative; overflow: hidden; }
        .ctl button .glyph { position: relative; z-index: 1; }
        .ctl button .fill {
            position: absolute; inset: 0; background: var(--a);
            transform: scaleX(0); transform-origin: left center;
            transition: transform 0.25s linear; pointer-events: none;
        }
        .ctl button.act, .ctl button.flash { background: var(--a); color: var(--ac); border-color: var(--a); }
        .ctl button.move { cursor: grab; }
        .ctl.dragging button.move { cursor: grabbing; border-color: var(--a); }
        .ctl button:focus-visible, .txt:focus-visible { outline: 2px solid var(--a); outline-offset: 1px; }
        .panel {
            position: absolute; width: 300px; max-width: calc(100vw - 32px); max-height: 60vh;
            display: none; flex-direction: column; box-sizing: border-box;
            background: #1a1a1a; color: #ffffff; border: 1px solid #444444; border-radius: 8px;
            box-shadow: 0 4px 15px rgba(0, 0, 0, 0.5);
            font: 13px/1.35 system-ui, sans-serif; overflow: hidden;
        }
        .panel.visible { display: flex; }
        .dock.up .panel { bottom: calc(100% + 8px); }
        .dock:not(.up) .panel { top: calc(100% + 8px); }
        .dock.rs .panel { right: 0; }
        .dock:not(.rs) .panel { left: 0; }
        .head { padding: 10px 12px 4px; font-weight: 600; color: var(--a); }
        .hint { padding: 0 12px 8px; color: #aaaaaa; font-size: 12px; }
        .list { margin: 0; padding: 0; list-style: none; overflow: auto; flex: 1; border-top: 1px solid #333333; }
        .list li { display: flex; gap: 8px; align-items: center; padding: 6px 12px; border-bottom: 1px solid #2a2a2a; }
        .list li.now { background: rgba(255, 255, 255, 0.08); }
        .num { flex: none; min-width: 18px; color: var(--a); font-weight: 700; }
        .txt { flex: 1; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; cursor: pointer; }
        .x { flex: none; background: none; border: 0; color: #aaaaaa; cursor: pointer; font-size: 14px; }
        .x:hover, .x:focus-visible { color: #ffffff; }
        @media (prefers-reduced-motion: reduce) { .f.now rect { animation: none; } .ctl { transition: none; } .ctl button .fill { transition: none; } }
        @media (forced-colors: active) {
            .f rect { stroke: Highlight; }
            .panel, .ctl { border-color: ButtonText; }
        }
    `;

    let cfg = {
        panelEnabled: false,
        panelReveal: false,
        panelTranslucent: false,
        panelCorner: "rb",
        hoverRead: true,
        panelPos: null
    };
    let mode = false;
    let units = []; // { range: Range, el: Element|null }
    let groupCache = [];
    let groupsDirty = true;
    let hover = null;
    let cursor = null;
    let reading = false;
    let readUnits = [];
    let nowUnit = null;
    let skipped = 0;
    let ui = null;
    let rafId = 0;
    let moveRaf = false;
    let pendingMove = null;
    let lastPos = { x: 0, y: 0 };
    let counterTimer = 0;
    let dragging = false;

    let gesture = null; // { sx, sy, el, blk, rmb, moved, start, range, ok }
    let nativeDown = false;
    let natOk = null;
    let rmbUsed = false;
    let swallowUntil = 0;

    const bridge = () => globalThis.SpeakMasterBridge || null;
    const t = (key, subs) => api.i18n.getMessage(key, subs) || key;

    // ───────────── Утилиты ─────────────

    // Сравнение двух точек DOM: -1 если a раньше b, 1 если позже, 0 если равны или сравнение невозможно
    function pcmp(an, ao, bn, bo) {
        try {
            const r = document.createRange();
            r.setStart(an, ao);
            r.collapse(true);
            return -r.comparePoint(bn, bo);
        } catch (e) {
            return 0;
        }
    }

    const covers = (a, b) =>
        pcmp(a.startContainer, a.startOffset, b.startContainer, b.startOffset) <= 0 &&
        pcmp(a.endContainer, a.endOffset, b.endContainer, b.endOffset) >= 0;

    const overlaps = (a, b) =>
        pcmp(a.startContainer, a.startOffset, b.endContainer, b.endOffset) < 0 &&
        pcmp(b.startContainer, b.startOffset, a.endContainer, a.endOffset) < 0;

    const cmpUnits = (a, b) =>
        pcmp(a.range.startContainer, a.range.startOffset, b.range.startContainer, b.range.startOffset);

    const hexToRgb = (hex) => {
        const n = parseInt(hex.slice(1), 16);
        return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    };

    const contrastOf = (hex) => {
        const [r, g, b] = hexToRgb(hex);
        return (0.299 * r + 0.587 * g + 0.114 * b) / 255 > 0.55 ? "#000000" : "#ffffff";
    };

    function elementFromEvent(e) {
        const path = typeof e.composedPath === "function" ? e.composedPath() : [];
        let node = path[0] || e.target;
        if (node && node.nodeType === 3) node = node.parentElement;
        return node && node.nodeType === 1 ? node : null;
    }

    const isOwnHost = (el) => !!el && !!el.closest && !!el.closest(OWN_HOSTS);

    function anchorEl(range) {
        const c = range.startContainer;
        return c.nodeType === 1 ? c : SM.parentEl(c);
    }

    function langOf(el) {
        const holder = el && el.closest ? el.closest("[lang]") : null;
        return (holder && holder.getAttribute("lang")) || document.documentElement.lang || "";
    }

    function countChars(range) {
        try {
            return range.toString().replace(/\s+/g, " ").trim().length;
        } catch (e) {
            return 0;
        }
    }

    function caretAt(x, y) {
        try {
            if (typeof document.caretPositionFromPoint === "function") {
                const p = document.caretPositionFromPoint(x, y);
                if (p && p.offsetNode) return { node: p.offsetNode, offset: p.offset };
            }
            if (typeof document.caretRangeFromPoint === "function") {
                const r = document.caretRangeFromPoint(x, y);
                if (r) return { node: r.startContainer, offset: r.startOffset };
            }
        } catch (e) {
            /* точка вне документа */
        }
        return null;
    }

    function rangeBetween(a, b) {
        const r = document.createRange();
        try {
            if (pcmp(a.node, a.offset, b.node, b.offset) <= 0) {
                r.setStart(a.node, a.offset);
                r.setEnd(b.node, b.offset);
            } else {
                r.setStart(b.node, b.offset);
                r.setEnd(a.node, a.offset);
            }
        } catch (e) {
            return null;
        }
        return r;
    }

    const valid = (u) => !u.range.collapsed && (!u.el || u.el.isConnected);

    function unitRect(u) {
        try {
            const bb = bridge();
            const r = bb ? bb.rangeRect(u.range) : u.range.getBoundingClientRect();
            return r && (r.width || r.height) ? r : null;
        } catch (e) {
            return null;
        }
    }

    function unionRect(from, to) {
        let l = Infinity;
        let tp = Infinity;
        let r = -Infinity;
        let b = -Infinity;
        for (let i = from; i <= to; i++) {
            const q = units[i] && unitRect(units[i]);
            if (!q) continue;
            l = Math.min(l, q.left);
            tp = Math.min(tp, q.top);
            r = Math.max(r, q.right);
            b = Math.max(b, q.bottom);
        }
        if (l === Infinity) return null;
        return { left: l, top: tp, right: r, bottom: b, width: r - l, height: b - tp };
    }

    function saveUi(patch) {
        return api.storage.local
            .get({ ui: {} })
            .then(({ ui: stored }) => api.storage.local.set({ ui: { ...(stored || {}), ...patch } }))
            .catch(() => {});
    }

    // ───────────── Очередь ─────────────

    function changed() {
        groupsDirty = true;
        skipped = 0;
        render();
    }

    function removeUnit(u) {
        units = units.filter((x) => x !== u);
        changed();
    }

    // el задан для блока, null для области; блок внутри уже выбранного убирает внешний (переключатель)
    function addUnit(range, el) {
        const outer = units.find((u) => covers(u.range, range));
        if (outer) {
            if (el) removeUnit(outer);
            return;
        }
        let nr = range;
        let nel = el;
        const inner = units.filter((u) => covers(range, u.range));
        const part = units.filter((u) => !inner.includes(u) && overlaps(range, u.range));
        if (part.length) {
            nr = range.cloneRange();
            part.forEach((u) => {
                const r = u.range;
                if (pcmp(r.startContainer, r.startOffset, nr.startContainer, nr.startOffset) < 0) {
                    nr.setStart(r.startContainer, r.startOffset);
                }
                if (pcmp(r.endContainer, r.endOffset, nr.endContainer, nr.endOffset) > 0) {
                    nr.setEnd(r.endContainer, r.endOffset);
                }
            });
            nel = null;
        }
        units = units.filter((u) => !inner.includes(u) && !part.includes(u));
        units.push({ range: nr, el: nel });
        units.sort(cmpUnits);
        changed();
    }

    function toggleBlock(el) {
        const same = units.find((u) => u.el === el);
        if (same) {
            removeUnit(same);
            return;
        }
        const r = document.createRange();
        r.selectNodeContents(el);
        addUnit(r, el);
    }

    // Полный сброс: режим, очередь, чтение, жесты. Состояние не запоминается
    function resetAll() {
        mode = false;
        units = [];
        groupCache = [];
        groupsDirty = true;
        hover = null;
        cursor = null;
        reading = false;
        readUnits = [];
        nowUnit = null;
        skipped = 0;
        gesture = null;
        render();
    }

    function stopAndReset() {
        const b = bridge();
        if (b && b.speaking()) b.stop();
        resetAll();
    }

    function setMode(on) {
        if (on) {
            mode = true;
            groupsDirty = true;
            render();
        } else {
            stopAndReset();
        }
    }

    // Группы: подряд идущие элементы очереди без читаемых блоков между ними рисуются одной рамкой
    function computeGroups() {
        groupsDirty = false;
        const b = bridge();
        const blocks = b ? b.readableBlocks() : [];
        const out = [];
        let bi = 0;
        for (let i = 0; i < units.length; i++) {
            if (!i) {
                out.push({ from: 0, to: 0 });
                continue;
            }
            const pe = units[i - 1].range;
            while (bi < blocks.length && pcmp(pe.endContainer, pe.endOffset, blocks[bi], 0) > 0) bi++;
            const blk = blocks[bi];
            const sr = units[i].range;
            const gap = !!blk &&
                pcmp(blk, blk.childNodes.length, sr.startContainer, sr.startOffset) <= 0;
            if (gap) out.push({ from: i, to: i });
            else out[out.length - 1].to = i;
        }
        groupCache = out;
    }

    // Единый текст очереди: элементы склеиваются через ". ", карта сегментов сдвигается на длину префикса
    function build(list) {
        let text = "";
        const segs = [];
        const used = [];
        for (const u of list) {
            if (text.length >= MAX_CHARS) break;
            const d = SM.collect(u.range, {
                limit: Math.max(1, MAX_CHARS - text.length),
                skipLists: !!(u.el && u.el.matches("li"))
            });
            if (!d.text) continue;
            if (text) {
                if (!SENT_END.test(text)) text += ".";
                text += " ";
            }
            const shift = text.length;
            d.segs.forEach((s) => segs.push({ node: s.node, start: s.start + shift, map: s.map }));
            text += d.text;
            used.push(u);
        }
        if (!text || !used.length) return null;
        return { data: { text, segs }, used, lang: langOf(anchorEl(used[0].range)) };
    }

    function readQueue() {
        const b = bridge();
        if (!b || !b.enabled() || reading) return;
        const live = units.filter(valid);
        skipped = units.length - live.length;
        units = live;
        groupsDirty = true;
        if (!live.length) {
            render();
            return;
        }
        const built = build(live);
        if (!built) {
            render();
            return;
        }
        reading = true;
        nowUnit = null;
        readUnits = built.used;
        b.read(built.data, built.used.map((u) => u.el || anchorEl(u.range)), built.lang);
        render();
    }

    // Единое действие кнопки, СКМ, Alt+Enter и кнопки панели в режиме выбора:
    // читать очередь, а если она уже читается, сброс
    function queueAction() {
        if (reading) {
            stopAndReset();
            return;
        }
        readQueue();
    }

    // ───────────── Хуки движка чтения (вызываются из cscript.js) ─────────────

    hooks.mode = () => mode;
    hooks.reading = () => reading;
    hooks.queueAction = queueAction;

    // Заполнение кнопки ▶ по прогрессу чтения (0–100)
    hooks.progress = (pct) => {
        if (!ui || !ui.readFill) return;
        const v = Math.max(0, Math.min(100, Number(pct) || 0));
        ui.readFill.style.transform = `scaleX(${v / 100})`;
    };

    hooks.word = (range) => {
        if (!reading || !range) return;
        if (nowUnit && covers(nowUnit.range, range)) return;
        const u = readUnits.find((x) => covers(x.range, range)) || null;
        if (u === nowUnit) return;
        if (!u) {
            reading = false;
            nowUnit = null;
            readUnits = [];
            render();
            return;
        }
        nowUnit = u;
        // Прочитанные элементы убираются из списка
        const done = readUnits.slice(0, readUnits.indexOf(u));
        if (done.some((x) => units.includes(x))) {
            units = units.filter((x) => !done.includes(x));
            groupsDirty = true;
            render();
        } else {
            markNow();
            layout();
        }
    };

    // Чтение завершено или остановлено: состояние сбрасывается
    hooks.end = () => {
        if (!reading) return;
        resetAll();
    };

    // ───────────── Интерфейс (Shadow DOM) ─────────────

    function makeFrame() {
        const el = document.createElement("div");
        el.className = "f";
        const svg = document.createElementNS(SVG_NS, "svg");
        const rect = document.createElementNS(SVG_NS, "rect");
        rect.setAttribute("x", "1");
        rect.setAttribute("y", "1");
        rect.setAttribute("width", "100%");
        rect.setAttribute("height", "100%");
        svg.appendChild(rect);
        el.appendChild(svg);
        const badge = document.createElement("span");
        badge.className = "badge";
        el.appendChild(badge);
        return el;
    }

    function makeButton(cls, onClick) {
        const btn = document.createElement("button");
        btn.type = "button";
        if (cls) btn.className = cls;
        if (onClick) btn.addEventListener("click", onClick);
        return btn;
    }

    // Кнопка с автоповтором (repeat.js); без библиотеки обычный клик
    function bindRepeat(btn, fn, onMiddle) {
        const R = globalThis.SpeakMasterRepeat;
        if (R) R.bind(btn, fn, onMiddle);
        else btn.addEventListener("click", () => fn({}));
    }

    function nav(dir, o) {
        if (mode) {
            step(dir, o);
        } else {
            const b = bridge();
            if (b) b.navigate(dir, o);
        }
    }

    // СКМ на ↑ / ↓: первый или последний блок страницы
    function edge(first) {
        const b = bridge();
        if (!b) return;
        if (!mode) {
            b.navigateEdge(first);
            return;
        }
        const list = b.readableBlocks();
        if (!list.length) return;
        cursor = first ? list[0] : list[list.length - 1];
        hover = cursor;
        cursor.scrollIntoView({ block: "center", inline: "nearest", behavior: "auto" });
        layout();
    }

    // o.hover: срабатывание по наведению или колесу (повторно не сбрасывает; в режиме выбора ничего не делает)
    function readAction(o) {
        const b = bridge();
        if (!b) return;
        const hv = !!(o && o.hover === true);
        if (mode) {
            if (!hv) queueAction();
        } else {
            b.readCurrent(hv);
        }
    }

    function togglePanel() {
        const on = !cfg.panelEnabled;
        saveUi({ panelEnabled: on });
        if (!on && (mode || reading)) stopAndReset();
    }

    function closePanel() {
        saveUi({ panelEnabled: false });
        if (mode || reading) stopAndReset();
    }

    function openOptions() {
        try {
            api.runtime.sendMessage({ method: "openOptions" });
        } catch (e) {
            /* контекст расширения недействителен */
        }
    }

    // Кратковременная окраска нажатой кнопки панели в цвет подсветки
    const flashTimers = {};
    function flash(id) {
        const el = ui && ui.btns[id];
        if (!el) return;
        el.classList.add("flash");
        clearTimeout(flashTimers[id]);
        flashTimers[id] = setTimeout(() => el.classList.remove("flash"), 220);
    }

    const ACTIONS = {
        prev: (o) => { flash("prev"); nav(-1, o); },
        next: (o) => { flash("next"); nav(1, o); },
        read: readAction,
        multi: () => { flash("multi"); setMode(!mode); },
        settings: () => { flash("settings"); openOptions(); },
        move: null,
        close: () => { flash("close"); closePanel(); }
    };

    const MIDDLE = {
        prev: () => { flash("prev"); edge(true); },
        next: () => { flash("next"); edge(false); }
    };

    // Команды из popup (верхний фрейм)
    const POPUP_ACTIONS = {
        prev: (o) => nav(-1, o),
        next: (o) => nav(1, o),
        first: () => edge(true),
        last: () => edge(false),
        read: readAction,
        multi: () => setMode(!mode),
        close: closePanel
    };

    api.runtime.onMessage.addListener((msg) => {
        if (!msg || msg.method !== "panel_action" || !IS_TOP) return;
        const b = bridge();
        if (!b || !b.enabled()) return;
        const fn = POPUP_ACTIONS[msg.action];
        if (fn) fn(msg.opts || {});
    });

    // ───────────── Положение панели ─────────────

    function placeDock() {
        if (!ui) return;
        const s = ui.dock.style;
        s.left = "auto";
        s.right = "auto";
        s.top = "auto";
        s.bottom = "auto";
        let up;
        let rs;
        const pos = cfg.panelPos;
        if (pos) {
            const r = ui.ctl.getBoundingClientRect();
            const w = r.width || 300;
            const h = r.height || 44;
            const x = Math.min(Math.max(pos.x, 0), Math.max(0, window.innerWidth - w));
            const y = Math.min(Math.max(pos.y, 0), Math.max(0, window.innerHeight - h));
            cfg.panelPos = { x, y };
            s.left = `${x}px`;
            s.top = `${y}px`;
            up = y > window.innerHeight / 2;
            rs = x > window.innerWidth / 2;
        } else {
            const c = cfg.panelCorner;
            rs = c[0] === "r";
            up = c[1] === "b";
            s[rs ? "right" : "left"] = "16px";
            s[up ? "bottom" : "top"] = "16px";
        }
        ui.dock.classList.toggle("up", up);
        ui.dock.classList.toggle("rs", rs);
    }

    function savePos() {
        saveUi({ panelPos: cfg.panelPos });
    }

    function bindDrag(handle) {
        let drag = null;

        handle.addEventListener("pointerdown", (e) => {
            if (e.button !== 0) return;
            e.preventDefault();
            e.stopPropagation();
            const r = ui.ctl.getBoundingClientRect();
            drag = { dx: e.clientX - r.left, dy: e.clientY - r.top };
            dragging = true;
            try {
                handle.setPointerCapture(e.pointerId);
            } catch (err) {
                /* захват недоступен */
            }
            ui.ctl.classList.add("dragging");
        });

        handle.addEventListener("pointermove", (e) => {
            if (!drag) return;
            cfg.panelPos = { x: e.clientX - drag.dx, y: e.clientY - drag.dy };
            placeDock();
        });

        const end = (e) => {
            if (!drag) return;
            drag = null;
            dragging = false;
            ui.ctl.classList.remove("dragging");
            try {
                handle.releasePointerCapture(e.pointerId);
            } catch (err) {
                /* ignore */
            }
            savePos();
        };
        handle.addEventListener("pointerup", end);
        handle.addEventListener("pointercancel", end);

        // Двойной клик возвращает панель в выбранный угол
        handle.addEventListener("dblclick", (e) => {
            e.preventDefault();
            cfg.panelPos = null;
            placeDock();
            saveUi({ panelPos: null });
        });

        // Стрелки двигают панель с клавиатуры, Shift увеличивает шаг
        handle.addEventListener("keydown", (e) => {
            const d = e.shiftKey ? 50 : 10;
            let dx = 0;
            let dy = 0;
            switch (e.key) {
                case "ArrowLeft": dx = -d; break;
                case "ArrowRight": dx = d; break;
                case "ArrowUp": dy = -d; break;
                case "ArrowDown": dy = d; break;
                default: return;
            }
            e.preventDefault();
            e.stopPropagation();
            const r = ui.ctl.getBoundingClientRect();
            cfg.panelPos = { x: r.left + dx, y: r.top + dy };
            placeDock();
            savePos();
        });
    }

    function ensureUi() {
        if (ui) return ui;

        const host = document.createElement("div");
        host.id = HOST_ID;
        host.style.cssText =
            "all: initial; position: fixed; top: 0; left: 0; width: 0; height: 0; z-index: 2147483646;";
        const root = host.attachShadow({ mode: "closed" });

        const style = document.createElement("style");
        style.textContent = CSS_TEXT;

        const layer = document.createElement("div");
        const cnt = document.createElement("div");
        cnt.className = "cnt";

        const dock = document.createElement("div");
        dock.className = "dock";

        const panel = document.createElement("div");
        panel.className = "panel";
        panel.setAttribute("role", "dialog");

        const head = document.createElement("div");
        head.className = "head";
        head.setAttribute("aria-live", "polite");
        const hint = document.createElement("div");
        hint.className = "hint";
        const list = document.createElement("ol");
        list.className = "list";
        panel.append(head, hint, list);

        const ctl = document.createElement("div");
        ctl.className = "ctl";
        ctl.setAttribute("role", "toolbar");
        const btns = {};
        let readFill = null;
        BUTTONS.forEach((def) => {
            const el = makeButton(def.id === "move" ? "move" : "", def.repeat ? null : ACTIONS[def.id]);
            if (def.repeat) bindRepeat(el, ACTIONS[def.id], MIDDLE[def.id]);
            if (def.id === "read") {
                readFill = document.createElement("span");
                readFill.className = "fill";
                el.appendChild(readFill);
            }
            const g = document.createElement("span");
            g.className = "glyph";
            g.textContent = def.glyph;
            el.appendChild(g);
            btns[def.id] = el;
            ctl.appendChild(el);
        });

        // Колесо над панелью: вверх (от себя) = ↑, вниз (на себя) = ↓
        let wheelAt = 0;
        ctl.addEventListener("wheel", (e) => {
            e.preventDefault();
            e.stopPropagation();
            if (!e.deltaY) return;
            const now = performance.now();
            if (now - wheelAt < 80) return;
            wheelAt = now;
            const dir = e.deltaY > 0 ? 1 : -1;
            flash(dir > 0 ? "next" : "prev");
            nav(dir, {});
        }, { passive: false });

        // ▶ панели: чтение при наведении и колесо (переход к блоку и сразу чтение)
        let hoverT = 0;
        btns.read.addEventListener("mouseenter", () => {
            if (!cfg.hoverRead) return;
            clearTimeout(hoverT);
            hoverT = setTimeout(() => readAction({ hover: true }), 400);
        });
        btns.read.addEventListener("mouseleave", () => clearTimeout(hoverT));
        btns.read.addEventListener("pointerdown", () => clearTimeout(hoverT));

        let readWheelAt = 0;
        btns.read.addEventListener("wheel", (e) => {
            e.preventDefault();
            e.stopPropagation();
            if (!e.deltaY) return;
            const now = performance.now();
            if (now - readWheelAt < 150) return;
            readWheelAt = now;
            const dir = e.deltaY > 0 ? 1 : -1;
            flash(dir > 0 ? "next" : "prev");
            nav(dir, {});
            if (cfg.hoverRead && !mode) {
                const b = bridge();
                if (b) b.readCurrent(true);
            }
        }, { passive: false });

        dock.append(ctl, panel);
        root.append(style, layer, cnt, dock);
        document.documentElement.appendChild(host);

        ui = { host, layer, cnt, dock, ctl, btns, panel, head, hint, list, readFill, frames: [], items: [] };
        bindDrag(btns.move);
        return ui;
    }

    function applyAccentUi() {
        const b = bridge();
        const accent = (b && b.accent()) || DEFAULT_ACCENT;
        const [r, g, bl] = hexToRgb(accent);
        ui.host.style.setProperty("--a", accent);
        ui.host.style.setProperty("--ac", contrastOf(accent));
        ui.host.style.setProperty("--af", `rgba(${r}, ${g}, ${bl}, 0.35)`);
        ui.host.style.setProperty("--ag", `rgba(${r}, ${g}, ${bl}, 0.55)`);
    }

    function preview(u) {
        let s = "";
        try {
            s = u.range.toString();
        } catch (e) {
            s = "";
        }
        s = s.replace(/\s+/g, " ").trim();
        return s.length > 80 ? `${s.slice(0, 80)}…` : s;
    }

    function markNow() {
        if (!ui) return;
        ui.items.forEach((li, i) => li.classList.toggle("now", units[i] === nowUnit));
    }

    function renderPanel() {
        ui.panel.setAttribute("aria-label", t("msTitle"));
        ui.head.textContent = t("msCount", [String(units.length)]);
        if (!units.length) ui.hint.textContent = t("msEmpty");
        else if (skipped > 0) ui.hint.textContent = t("msSkipped", [String(skipped)]);
        else ui.hint.textContent = t("msHint");

        ui.list.textContent = "";
        ui.items = [];
        units.forEach((u, i) => {
            const li = document.createElement("li");

            const num = document.createElement("span");
            num.className = "num";
            num.textContent = String(i + 1);

            const txt = document.createElement("span");
            txt.className = "txt";
            txt.textContent = preview(u);
            txt.setAttribute("tabindex", "0");
            const jump = () => {
                if (!valid(u)) return;
                const target = u.el || anchorEl(u.range);
                cursor = u.el;
                target.scrollIntoView({ block: "center", inline: "nearest" });
                layout();
            };
            txt.addEventListener("click", jump);
            txt.addEventListener("keydown", (e) => {
                if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    jump();
                }
            });

            const x = makeButton("x", () => removeUnit(u));
            x.textContent = "✕";
            x.setAttribute("aria-label", t("msRemove"));

            li.append(num, txt, x);
            ui.list.appendChild(li);
            ui.items.push(li);
        });
        markNow();
    }

    // Панель и список показываются только при включённом слайдере (в верхнем фрейме)
    function barVisible() {
        const b = bridge();
        return IS_TOP && !!b && b.enabled() && cfg.panelEnabled;
    }

    function layout() {
        if (!ui) return;
        const list = [];

        if (mode || reading) {
            groupCache.forEach((g) => {
                const r = unionRect(g.from, g.to);
                if (!r) return;
                list.push({ r, kind: "sel", label: g.from === g.to ? String(g.from + 1) : `${g.from + 1}–${g.to + 1}` });
            });
            if (nowUnit && units.includes(nowUnit)) {
                const r = unitRect(nowUnit);
                if (r) list.push({ r, kind: "now", label: "" });
            }
        }
        if (mode && hover && hover.isConnected && !units.some((u) => u.el === hover)) {
            list.push({ r: (bridge() && bridge().textRect(hover)) || hover.getBoundingClientRect(), kind: "hov", label: "" });
        }
        if (gesture && gesture.range) {
            try {
                const bb = bridge();
                const r = bb ? bb.rangeRect(gesture.range) : gesture.range.getBoundingClientRect();
                if (r && (r.width || r.height)) list.push({ r, kind: "pick", label: "" });
            } catch (e) {
                /* диапазон недействителен */
            }
        }

        while (ui.frames.length < list.length) {
            const f = makeFrame();
            ui.layer.appendChild(f);
            ui.frames.push(f);
        }
        ui.frames.forEach((f, i) => {
            const it = list[i];
            if (!it) {
                f.style.display = "none";
                return;
            }
            const r = it.r;
            const off = (r.width === 0 && r.height === 0) ||
                r.bottom < 0 || r.top > window.innerHeight || r.right < 0 || r.left > window.innerWidth;
            f.className = `f ${it.kind}`;
            f.style.display = off ? "none" : "block";
            if (off) return;
            f.style.left = `${r.left}px`;
            f.style.top = `${r.top}px`;
            f.style.width = `${r.width}px`;
            f.style.height = `${r.height}px`;
            const badge = f.lastChild;
            badge.textContent = it.label;
            badge.style.display = it.label ? "block" : "none";
        });
    }

    function syncHighlights() {
        const b = bridge();
        if (!b) return;
        const ranges = mode || reading ? units.filter(valid).map((u) => u.range) : [];
        b.highlightRanges("queue", ranges);
    }

    function render() {
        const b = bridge();
        if (b && !b.enabled()) {
            mode = false;
            reading = false;
            nowUnit = null;
            readUnits = [];
            gesture = null;
        }
        const bar = barVisible();
        const queue = mode || reading;

        if (!bar && !queue) {
            if (ui) {
                ui.ctl.classList.remove("on");
                ui.panel.classList.remove("visible");
                layout();
            }
            syncHighlights();
            if (b && b.refresh) b.refresh();
            return;
        }

        if (queue && groupsDirty) computeGroups();
        ensureUi();
        applyAccentUi();

        ui.ctl.classList.toggle("on", bar);
        ui.ctl.classList.toggle("reveal", cfg.panelReveal);
        ui.ctl.classList.toggle("trans", cfg.panelTranslucent);
        BUTTONS.forEach((def) => {
            const el = ui.btns[def.id];
            el.title = t(def.key);
            el.setAttribute("aria-label", t(def.key));
        });
        ui.btns.multi.classList.toggle("act", mode);

        const showList = queue && bar;
        ui.panel.classList.toggle("visible", showList);
        if (showList) renderPanel();
        placeDock();
        layout();
        syncHighlights();
        if (b && b.refresh) b.refresh();
    }

    const scheduleLayout = () => {
        if (rafId || !ui) return;
        rafId = requestAnimationFrame(() => {
            rafId = 0;
            layout();
        });
    };

    // ───────────── Счётчик символов ─────────────

    function placeCounter() {
        if (!ui) return;
        const x = Math.min(lastPos.x + 16, window.innerWidth - 120);
        const y = Math.min(lastPos.y + 20, window.innerHeight - 30);
        ui.cnt.style.left = `${Math.max(4, x)}px`;
        ui.cnt.style.top = `${Math.max(4, y)}px`;
    }

    function showCounter(n, over) {
        ensureUi();
        applyAccentUi();
        const loc = api.i18n.getUILanguage();
        ui.cnt.textContent = `${n.toLocaleString(loc)} / ${MAX_CHARS.toLocaleString(loc)}`;
        ui.cnt.classList.add("show");
        ui.cnt.classList.toggle("max", !!over);
        placeCounter();
        clearTimeout(counterTimer);
    }

    function hideCounter(delay) {
        clearTimeout(counterTimer);
        counterTimer = setTimeout(() => {
            if (ui) ui.cnt.classList.remove("show");
        }, delay);
    }

    // ───────────── Ввод: клавиатура ─────────────

    // Шаг курсора выбора; o.hold: принудительная прокрутка в центр, o.smooth: плавно
    function step(dir, o) {
        const b = bridge();
        if (!b) return;
        const list = b.readableBlocks();
        if (!list.length) return;

        let i = cursor ? list.indexOf(cursor) : -1;
        if (i < 0) {
            if (dir > 0) {
                i = Math.max(0, list.findIndex((x) => x.getBoundingClientRect().bottom > 0));
            } else {
                for (let k = list.length - 1; k >= 0; k--) {
                    if (list[k].getBoundingClientRect().top < window.innerHeight) {
                        i = k;
                        break;
                    }
                }
                if (i < 0) i = list.length - 1;
            }
        } else {
            i = Math.min(list.length - 1, Math.max(0, i + dir));
        }

        cursor = list[i];
        hover = cursor;
        const r = cursor.getBoundingClientRect();
        if ((o && o.hold) || r.top < 0 || r.bottom > window.innerHeight) {
            cursor.scrollIntoView({
                block: "center",
                inline: "nearest",
                behavior: o && o.smooth ? "smooth" : "auto"
            });
        }
        layout();
    }

    window.addEventListener("keydown", (e) => {
        const b = bridge();
        if (!b || !b.enabled()) return;

        const target = elementFromEvent(e);
        if (target && (target.closest(SKIP_TARGET) || isOwnHost(target))) return;

        const altOnly = e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey;

        if (altOnly && e.code === "KeyJ") {
            e.preventDefault();
            e.stopImmediatePropagation();
            togglePanel();
            return;
        }
        if (altOnly && e.code === "KeyM") {
            e.preventDefault();
            e.stopImmediatePropagation();
            setMode(!mode);
            return;
        }
        if (!mode) return;

        if (altOnly && (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "Enter")) {
            e.preventDefault();
            e.stopImmediatePropagation();
            if (e.key === "Enter") queueAction();
            else step(e.key === "ArrowDown" ? 1 : -1);
            return;
        }
        if (e.altKey || e.ctrlKey || e.metaKey) return;

        switch (e.key) {
            case "Escape":
                // Речь останавливает cscript.js; здесь сбрасывается режим и очередь
                resetAll();
                break;
            case "ArrowDown":
                e.preventDefault();
                step(1);
                break;
            case "ArrowUp":
                e.preventDefault();
                step(-1);
                break;
            case " ": {
                const el = cursor || hover;
                if (el) {
                    e.preventDefault();
                    toggleBlock(el);
                }
                break;
            }
            case "Delete": {
                const el = cursor || hover;
                const u = el && units.find((x) => x.el === el);
                if (u) {
                    e.preventDefault();
                    removeUnit(u);
                }
                break;
            }
            case "Enter":
                e.preventDefault();
                queueAction();
                break;
        }
    }, true);

    // ───────────── Ввод: мышь ─────────────

    function updateHover(e) {
        const el = elementFromEvent(e);
        if (!el || isOwnHost(el)) return;
        const b = bridge();
        const blk = b && !el.closest(SKIP_TARGET) ? b.blockAt(e.clientX, e.clientY, el) : null;
        if (blk !== hover) {
            hover = blk;
            layout();
        }
    }

    function processMove(e) {
        if (!e) return;
        lastPos = { x: e.clientX, y: e.clientY };
        if (ui && ui.cnt.classList.contains("show")) placeCounter();

        if (!gesture) {
            if (mode) updateHover(e);
            return;
        }
        if (!gesture.moved && Math.hypot(e.clientX - gesture.sx, e.clientY - gesture.sy) < DRAG_PX) return;
        gesture.moved = true;
        if (!gesture.start) return;

        const c = caretAt(e.clientX, e.clientY);
        if (!c) return;
        const r = rangeBetween(gesture.start, c);
        if (!r) return;
        const n = countChars(r);
        if (n <= MAX_CHARS) {
            gesture.range = r;
            gesture.ok = n;
        }
        showCounter(gesture.ok || 0, n > MAX_CHARS);

        const b = bridge();
        if (b) b.highlightRanges("pick", gesture.range ? [gesture.range] : []);
        layout();
    }

    document.addEventListener("mousemove", (e) => {
        if (!gesture && !mode && !(ui && ui.cnt.classList.contains("show"))) {
            lastPos = { x: e.clientX, y: e.clientY };
            return;
        }
        pendingMove = e;
        if (moveRaf) return;
        moveRaf = true;
        requestAnimationFrame(() => {
            moveRaf = false;
            processMove(pendingMove);
        });
    }, { passive: true, capture: true });

    function startGesture(e, el, blk, rmb) {
        e.preventDefault();
        e.stopPropagation();
        const sel = window.getSelection();
        if (sel) sel.removeAllRanges();
        gesture = {
            sx: e.clientX,
            sy: e.clientY,
            el,
            blk,
            rmb,
            moved: false,
            start: caretAt(e.clientX, e.clientY),
            range: null,
            ok: 0
        };
        if (rmb) rmbUsed = true;
    }

    function finishGesture() {
        const g = gesture;
        gesture = null;
        const b = bridge();
        if (b) b.highlightRanges("pick", []);
        swallowUntil = performance.now() + 150;
        hideCounter(500);

        if (g.moved && g.range && g.ok > 0) {
            if (!mode) setMode(true);
            addUnit(g.range, null);
        } else if (!g.moved && g.blk) {
            if (!mode) setMode(true);
            toggleBlock(g.blk);
        } else if (!g.moved && g.rmb) {
            // ПКМ+ЛКМ по месту без читаемого блока переключает режим выбора
            if (mode) stopAndReset();
            else setMode(true);
        } else {
            layout();
        }
    }

    function finishNative(e) {
        nativeDown = false;
        const sel = window.getSelection();
        const has = !!sel && !sel.isCollapsed && String(sel).trim().length > 0;
        if (has && (mode || e.shiftKey) && sel.rangeCount) {
            const r = sel.getRangeAt(0).cloneRange();
            if (countChars(r) > 0) {
                if (!mode) setMode(true);
                addUnit(r, null);
                sel.removeAllRanges();
                swallowUntil = performance.now() + 150;
            }
        }
        hideCounter(900);
    }

    window.addEventListener("mousedown", (e) => {
        const b = bridge();
        if (!b || !b.enabled() || e.button !== 0) return;
        const el = elementFromEvent(e);
        if (!el || isOwnHost(el) || el.closest(SKIP_TARGET)) return;

        const rmb = (e.buttons & 2) !== 0;
        const ctrl = e.ctrlKey && !e.altKey && !e.metaKey;
        const blk = b.blockAt(e.clientX, e.clientY, el);
        const gestureOn = rmb || (ctrl && (mode || (!!blk && !el.closest("a[href]"))));

        if (gestureOn) {
            startGesture(e, el, blk, rmb);
            return;
        }
        nativeDown = true;
        natOk = null;
    }, true);

    window.addEventListener("mouseup", (e) => {
        if (e.button === 2 && rmbUsed) {
            setTimeout(() => { rmbUsed = false; }, 400);
            return;
        }
        if (e.button !== 0) return;
        if (gesture) {
            e.preventDefault();
            e.stopPropagation();
            finishGesture();
        } else if (nativeDown) {
            finishNative(e);
        }
    }, true);

    // Меню по ПКМ подавляется только после жеста ПКМ+ЛКМ
    window.addEventListener("contextmenu", (e) => {
        if (!rmbUsed) return;
        e.preventDefault();
        e.stopPropagation();
    }, true);

    const stopWhileGesture = (e) => {
        if (!gesture) return;
        e.preventDefault();
        e.stopPropagation();
    };
    document.addEventListener("selectstart", stopWhileGesture, true);
    document.addEventListener("dragstart", stopWhileGesture, true);

    window.addEventListener("click", (e) => {
        if (performance.now() < swallowUntil) {
            swallowUntil = 0;
            e.preventDefault();
            e.stopPropagation();
            return;
        }
        if (!mode || e.button !== 0) return;
        const el = elementFromEvent(e);
        if (!el || isOwnHost(el) || el.closest(SKIP_TARGET)) return;
        const sel = window.getSelection();
        if (sel && !sel.isCollapsed && String(sel).trim()) return;
        const b = bridge();
        const blk = b && b.blockAt(e.clientX, e.clientY, el);
        if (!blk) return;
        e.preventDefault();
        e.stopPropagation();
        cursor = blk;
        toggleBlock(blk);
    }, true);

    // Счётчик и ограничение при обычной протяжке выделения
    document.addEventListener("selectionchange", () => {
        if (!nativeDown) return;
        const sel = window.getSelection();
        if (!sel || sel.isCollapsed || !sel.rangeCount) {
            hideCounter(0);
            return;
        }
        const n = countChars(sel.getRangeAt(0));
        if (n > MAX_CHARS && natOk) {
            try {
                sel.setBaseAndExtent(natOk.an, natOk.ao, natOk.fn, natOk.fo);
            } catch (e) {
                /* узел исчез */
            }
            showCounter(natOk.n, true);
            return;
        }
        if (n <= MAX_CHARS) {
            natOk = {
                an: sel.anchorNode,
                ao: sel.anchorOffset,
                fn: sel.focusNode,
                fo: sel.focusOffset,
                n
            };
        }
        showCounter(Math.min(n, MAX_CHARS), n > MAX_CHARS);
    }, { passive: true });

    window.addEventListener("scroll", scheduleLayout, { passive: true, capture: true });
    window.addEventListener("resize", () => {
        placeDock();
        scheduleLayout();
    }, { passive: true });

    // ───────────── Настройки панели ─────────────

    function applyCfg(stored) {
        const p = stored || {};
        const pp = p.panelPos;
        const pos = pp && Number.isFinite(pp.x) && Number.isFinite(pp.y) ? { x: pp.x, y: pp.y } : null;
        cfg = {
            panelEnabled: p.panelEnabled === true,
            panelReveal: p.panelReveal === true,
            panelTranslucent: p.panelTranslucent === true,
            panelCorner: CORNERS.includes(p.panelCorner) ? p.panelCorner : "rb",
            hoverRead: p.hoverRead !== false,
            panelPos: dragging ? cfg.panelPos : pos
        };
        render();
    }

    api.storage.local.get({ ui: {} }).then(({ ui: stored }) => applyCfg(stored)).catch(() => {});
    api.storage.onChanged.addListener((changes, area) => {
        if (area === "local" && changes.ui) applyCfg(changes.ui.newValue);
    });
})();
