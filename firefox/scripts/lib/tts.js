"use strict";

// Движок озвучки на Web Speech API (в Firefox нет chrome.tts).
// Работает в контент-скрипте: create(splitText) → { speak, stop, isActive }.
(() => {
    if (globalThis.SpeakMasterTts) return;

    const RATE_MIN = 0.1;
    const RATE_MAX = 10;
    const CHUNK_LOCAL = 600;
    const CHUNK_CLOUD = 240;
    const VOICES_TIMEOUT_MS = 1500;

    // Резервный прогресс, если голос не присылает события boundary
    const FALLBACK_TICK_MS = 400;
    const FALLBACK_CPS = 15;

    const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);
    const num = (v, d) => (Number.isFinite(Number(v)) && v !== "" && v !== null ? Number(v) : d);
    const sameLang = (a, b) =>
        String(a).replace("_", "-").slice(0, 2).toLowerCase() ===
        String(b).replace("_", "-").slice(0, 2).toLowerCase();

    function loadVoices() {
        const synth = globalThis.speechSynthesis;
        return new Promise((resolve) => {
            if (!synth) {
                resolve([]);
                return;
            }
            const now = synth.getVoices();
            if (now.length) {
                resolve(now);
                return;
            }
            let timer = 0;
            const done = () => {
                clearTimeout(timer);
                synth.removeEventListener("voiceschanged", done);
                resolve(synth.getVoices());
            };
            timer = setTimeout(done, VOICES_TIMEOUT_MS);
            synth.addEventListener("voiceschanged", done);
        });
    }

    function pickVoice(voices, name, lang) {
        if (name) {
            const v = voices.find((x) => x.name === name);
            if (v && (!lang || !v.lang || sameLang(v.lang, lang))) return v;
        }
        if (lang) {
            const sameLocal = voices.find((x) => x.lang && sameLang(x.lang, lang) && x.localService);
            if (sameLocal) return sameLocal;
            const any = voices.find((x) => x.lang && sameLang(x.lang, lang));
            if (any) return any;
        }
        return null;
    }

    function create(splitText) {
        let token = 0;
        let state = null; // { chunks, utterances, index, wordSeen, started, rate, total, on }
        let fallbackTimer = 0;
        let est = 0;

        const synth = () => globalThis.speechSynthesis;
        const alive = (st) => state === st;

        function cancelNative() {
            const s = synth();
            if (!s) return;
            try {
                s.cancel();
                if (s.paused) s.resume();
            } catch (e) {
                /* ignore */
            }
        }

        function stopFallback() {
            if (fallbackTimer) {
                clearInterval(fallbackTimer);
                fallbackTimer = 0;
            }
        }

        function startFallback(st) {
            if (fallbackTimer || st.wordSeen) return;
            fallbackTimer = setInterval(() => {
                if (!alive(st) || st.wordSeen) {
                    stopFallback();
                    return;
                }
                const chunk = st.chunks[st.index];
                if (!chunk) return;
                est = Math.min(chunk.text.length, est + (FALLBACK_TICK_MS / 1000) * FALLBACK_CPS * st.rate);
                st.on.progress(chunk.offset + Math.floor(est), st.total);
            }, FALLBACK_TICK_MS);
        }

        function finish(st, reason) {
            if (!alive(st)) return;
            state = null;
            stopFallback();
            if (reason !== "done") cancelNative();
            st.on.end(reason);
        }

        function onStart(st, i) {
            if (!alive(st)) return;
            st.index = i;
            est = 0;
            if (!st.started) {
                st.started = true;
                st.on.start(st.total);
            }
            startFallback(st);
        }

        function onBoundary(st, i, e) {
            if (!alive(st)) return;
            if (e.name && e.name !== "word") return;
            if (!st.wordSeen) {
                st.wordSeen = true;
                stopFallback();
            }
            const chunk = st.chunks[i];
            st.on.word(chunk.offset + e.charIndex, e.charLength > 0 ? e.charLength : 0, st.total);
        }

        function onEnd(st, i) {
            if (!alive(st)) return;
            if (i === st.chunks.length - 1) finish(st, "done");
        }

        function onError(st, e) {
            if (!alive(st)) return;
            const err = e && e.error;
            finish(st, err === "interrupted" || err === "canceled" ? "stopped" : "error");
        }

        async function speak({ text, lang = "", settings = {}, on }) {
            const s = synth();
            const my = ++token;
            stopFallback();
            state = null;
            cancelNative();

            if (!s || typeof SpeechSynthesisUtterance === "undefined") {
                on.end("error");
                return;
            }

            const voices = await loadVoices();
            if (my !== token) return;

            const voice = pickVoice(voices, settings.voice, lang);
            const rate = clamp(num(settings.rateValue, 1), RATE_MIN, RATE_MAX);
            const pitch = clamp(num(settings.pitch, 4) / 4, 0, 2);
            const volume = clamp(num(settings.volume, 1), 0, 1);

            const chunks = splitText(text, voice && voice.localService ? CHUNK_LOCAL : CHUNK_CLOUD, lang);
            if (!chunks.length) {
                on.end("done");
                return;
            }

            const st = {
                chunks,
                utterances: [], // ссылки нужны, иначе Firefox может собрать объекты до прихода событий
                index: 0,
                wordSeen: false,
                started: false,
                rate,
                total: text.length,
                on
            };
            state = st;

            chunks.forEach((chunk, i) => {
                const u = new SpeechSynthesisUtterance(chunk.text);
                const uLang = (voice && voice.lang) || lang;
                if (uLang) u.lang = uLang;
                if (voice) u.voice = voice;
                u.rate = rate;
                u.pitch = pitch;
                u.volume = volume;
                u.onstart = () => onStart(st, i);
                u.onboundary = (e) => onBoundary(st, i, e);
                u.onend = () => onEnd(st, i);
                u.onerror = (e) => onError(st, e);
                st.utterances.push(u);
            });
            st.utterances.forEach((u) => s.speak(u));
        }

        function stop() {
            token++;
            state = null;
            stopFallback();
            cancelNative();
        }

        return { speak, stop, isActive: () => !!state };
    }

    globalThis.SpeakMasterTts = { create, loadVoices, pickVoice };
})();
