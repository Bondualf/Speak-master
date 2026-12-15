"use strict";

(() => {
    if (globalThis.SpeakMasterSplit) return;

    // Границы предложений: Intl.Segmenter учитывает "3.14", сокращения и локаль
    function sentences(text, lang) {
        const out = [];
        if (typeof Intl !== "undefined" && typeof Intl.Segmenter === "function") {
            let seg;
            try {
                seg = new Intl.Segmenter(lang || undefined, { granularity: "sentence" });
            } catch (e) {
                seg = new Intl.Segmenter(undefined, { granularity: "sentence" });
            }
            for (const s of seg.segment(text)) {
                out.push({ start: s.index, end: s.index + s.segment.length });
            }
            return out;
        }
        const re = /[^.!?…]*[.!?…]+["'»”)\]]*\s*|[^.!?…]+$/g;
        let m;
        while ((m = re.exec(text)) !== null) {
            out.push({ start: m.index, end: m.index + m[0].length });
        }
        return out;
    }

    // Делит текст на фрагменты ≤ max символов; offset — позиция фрагмента в исходном тексте
    function splitText(text, max = 240, lang = "") {
        const chunks = [];
        const push = (a, b) => {
            const raw = text.slice(a, b);
            const lead = raw.length - raw.trimStart().length;
            const t = raw.trim();
            if (t) chunks.push({ text: t, offset: a + lead });
        };

        let acc = null;
        for (const { start, end } of sentences(text, lang)) {
            if (end - start > max) {
                if (acc) { push(acc.start, acc.end); acc = null; }
                let s = start;
                while (end - s > max) {
                    let cut = text.lastIndexOf(" ", s + max);
                    if (cut <= s) cut = s + max;
                    push(s, cut);
                    s = cut;
                }
                push(s, end);
            } else if (acc && end - acc.start <= max) {
                acc.end = end;
            } else {
                if (acc) push(acc.start, acc.end);
                acc = { start, end };
            }
        }
        if (acc) push(acc.start, acc.end);
        return chunks;
    }

    globalThis.SpeakMasterSplit = { splitText };
})();
