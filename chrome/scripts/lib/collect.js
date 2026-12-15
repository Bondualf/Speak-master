"use strict";

// Сбор чистого текста из DOM (TreeWalker + open Shadow DOM + слоты) с картой
// «позиция в нормализованном тексте → текстовый узел». Подключается перед cscript.js
// и в тестах: результат доступен как globalThis.SpeakMasterCollect.
(() => {
    if (globalThis.SpeakMasterCollect) return;

    const EXCLUDE_SELECTOR =
        "script, style, noscript, template, svg, canvas, button, select, textarea, input, small, " +
        'sup.reference, [aria-hidden="true"], [hidden]';
    const SENT_END = /[.!?…:;,]["'»”’)\]]*$/;
    const INLINE_DISPLAY = /^(inline|contents)/;

    const parentEl = (node) => {
        const p = node.parentNode;
        return p && p.nodeType === 11 ? p.host || null : p;
    };

    const isExcluded = (el, skipLists) =>
        el.matches(EXCLUDE_SELECTOR) || (skipLists && el.matches("ul, ol"));

    const lastDeep = (n) => {
        while (n.lastChild) n = n.lastChild;
        return n;
    };

    function visitNode(n, st) {
        if (n.nodeType === 3) {
            st.onText(n);
            return;
        }
        if (n.nodeType !== 1 || isExcluded(n, st.skipLists)) return;
        visitContainer(n.shadowRoot || n, st);
    }

    function visitContainer(root, st) {
        const walker = document.createTreeWalker(
            root,
            NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
            {
                acceptNode(n) {
                    if (n.nodeType === 3) return NodeFilter.FILTER_ACCEPT;
                    if (isExcluded(n, st.skipLists)) return NodeFilter.FILTER_REJECT;
                    if (n.shadowRoot || n.localName === "slot") return NodeFilter.FILTER_ACCEPT;
                    return NodeFilter.FILTER_SKIP;
                }
            }
        );

        let n;
        while (!st.stopped && (n = walker.nextNode())) {
            if (n.nodeType === 3) {
                st.onText(n);
                continue;
            }
            if (n.shadowRoot) {
                visitContainer(n.shadowRoot, st);
                walker.currentNode = lastDeep(n); // light DOM хоста рендерится только через слоты
                continue;
            }
            const assigned = typeof n.assignedNodes === "function"
                ? n.assignedNodes({ flatten: true })
                : [];
            if (assigned.length) {
                for (const a of assigned) {
                    if (st.stopped) break;
                    visitNode(a, st);
                }
                walker.currentNode = lastDeep(n); // fallback-содержимое слота не рендерится
            }
        }
    }

    /**
     * Собирает текст внутри range.
     * opts.skipLists — пропускать вложенные ul/ol (для <li>);
     * opts.limit — мягкий лимит символов; при превышении возвращается next для продолжения.
     * Результат: { text, segs: [{ node, start, map }], truncated, next }
     */
    function collect(range, opts = {}) {
        const limit = opts.limit > 0 ? opts.limit : Infinity;
        const c = range.commonAncestorContainer;
        const containerEl = c.nodeType === 1 ? c : c.nodeType === 3 ? parentEl(c) : document.documentElement;
        const rangeRoot = c.getRootNode();
        const blockCache = new Map();
        const segs = [];

        let text = "";
        let pending = false;
        let breakNext = false;
        let prevBlock = null;
        let next = null;

        const st = { skipLists: !!opts.skipLists, stopped: false, onText };

        function lightAncestor(node) {
            let n = node;
            for (;;) {
                const r = n.getRootNode();
                if (r === rangeRoot || !r.host) return n;
                n = r.host;
            }
        }

        function blockOf(el) {
            if (blockCache.has(el)) return blockCache.get(el);
            let b = el;
            while (b && b !== containerEl && INLINE_DISPLAY.test(getComputedStyle(b).display)) {
                b = parentEl(b);
            }
            b = b || containerEl;
            blockCache.set(el, b);
            return b;
        }

        function onText(node) {
            const parent = parentEl(node);
            if (!parent) return;

            const anchor = lightAncestor(node);
            let inside = true;
            try {
                inside = range.intersectsNode(anchor);
            } catch (e) {
                /* узел из другого корня */
            }
            if (!inside) {
                try {
                    if (range.comparePoint(anchor, 0) > 0) st.stopped = true;
                } catch (e) {
                    /* ignore */
                }
                return;
            }

            if (typeof parent.checkVisibility === "function" &&
                !parent.checkVisibility({ checkVisibilityCSS: true })) {
                return;
            }

            const data = node.data;
            const from = node === range.startContainer ? range.startOffset : 0;
            const to = node === range.endContainer ? range.endOffset : data.length;
            if (from >= to) return;
            if (!/\S/.test(data.slice(from, to))) {
                if (text) pending = true;
                return;
            }

            if (text.length >= limit) {
                st.stopped = true;
                next = { node, offset: 0 };
                return;
            }

            const block = blockOf(parent);
            if (prevBlock && block !== prevBlock) breakNext = true;
            prevBlock = block;

            let map = null;
            let segStart = 0;
            let pendIdx = -1;

            for (let i = from; i < to; i++) {
                const ch = data[i];
                if (/\s/.test(ch)) {
                    if (text) {
                        pending = true;
                        if (map && pendIdx < 0) pendIdx = i;
                    }
                    continue;
                }
                if (!text) {
                    breakNext = false;
                    pending = false;
                } else if (breakNext) {
                    // граница блоков: гарантируем конец предложения, чтобы движок сделал паузу
                    if (!SENT_END.test(text)) text += ".";
                    text += " ";
                    breakNext = false;
                    pending = false;
                } else if (pending) {
                    if (map) {
                        text += " ";
                        map.push(pendIdx >= 0 ? pendIdx : i - 1);
                    } else {
                        text += " ";
                    }
                    pending = false;
                }
                pendIdx = -1;
                if (!map) {
                    map = [];
                    segStart = text.length;
                }
                text += ch;
                map.push(i);
            }

            if (map) segs.push({ node, start: segStart, map });
        }

        visitContainer(containerEl.shadowRoot || containerEl, st);
        return { text, segs, truncated: !!next, next };
    }

    // Бинарный поиск текстового узла и смещения по позиции в нормализованном тексте
    function locate(segs, idx) {
        let lo = 0;
        let hi = segs.length - 1;
        while (lo <= hi) {
            const mid = (lo + hi) >> 1;
            const s = segs[mid];
            if (idx < s.start) hi = mid - 1;
            else if (idx >= s.start + s.map.length) lo = mid + 1;
            else return { node: s.node, offset: s.map[idx - s.start] };
        }
        return null;
    }

    // Range текущего слова; синтетические символы (".", пробелы) пропускаются
    function wordRange(data, charIndex, length) {
        const { text, segs } = data;
        let start = charIndex;
        while (start < text.length && text[start] === " ") start++;
        if (start >= text.length) return null;

        let end;
        if (length > 0) {
            end = start + length;
        } else {
            const sp = text.indexOf(" ", start);
            end = sp < 0 ? text.length : sp;
        }
        end = Math.min(Math.max(end, start + 1), text.length);

        let s = start;
        let a = locate(segs, s);
        while (!a && s < end - 1) {
            s++;
            a = locate(segs, s);
        }
        let e = end - 1;
        let b = locate(segs, e);
        while (!b && e > s) {
            e--;
            b = locate(segs, e);
        }
        if (!a || !b) return null;

        const range = document.createRange();
        try {
            range.setStart(a.node, a.offset);
            range.setEnd(b.node, b.offset + 1);
        } catch (err) {
            return null;
        }
        return range;
    }

    // Ranges всей прочитываемой области (по одному на текстовый узел)
    function regionRanges(data) {
        const out = [];
        for (const s of data.segs) {
            const r = document.createRange();
            try {
                r.setStart(s.node, s.map[0]);
                r.setEnd(s.node, s.map[s.map.length - 1] + 1);
                out.push(r);
            } catch (e) {
                /* узел мог быть удалён */
            }
        }
        return out;
    }

    globalThis.SpeakMasterCollect = { collect, locate, wordRange, regionRanges, parentEl };
})();
