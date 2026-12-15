"use strict";

// Единый список голосов для popup и страницы настроек:
// chrome.tts (Chrome) или Web Speech API (Firefox). Результат: [{ name, lang, local, gender }]
(() => {
    if (globalThis.SpeakMasterVoices) return;

    const api = globalThis.browser || globalThis.chrome;
    const VOICES_TIMEOUT_MS = 1500;

    function viaSpeech() {
        const synth = globalThis.speechSynthesis;
        const map = (list) => list
            .filter((v) => v.name)
            .map((v) => ({
                name: v.name,
                lang: (v.lang || "").replace("_", "-"),
                local: !!v.localService,
                gender: ""
            }));
        return new Promise((resolve) => {
            if (!synth) {
                resolve([]);
                return;
            }
            const now = synth.getVoices();
            if (now.length) {
                resolve(map(now));
                return;
            }
            let timer = 0;
            const done = () => {
                clearTimeout(timer);
                synth.removeEventListener("voiceschanged", done);
                resolve(map(synth.getVoices()));
            };
            timer = setTimeout(done, VOICES_TIMEOUT_MS);
            synth.addEventListener("voiceschanged", done);
        });
    }

    async function load() {
        if (api && api.tts && typeof api.tts.getVoices === "function") {
            try {
                const list = await api.tts.getVoices();
                return list
                    .filter((v) => v.voiceName)
                    .map((v) => ({
                        name: v.voiceName,
                        lang: v.lang || "",
                        local: v.remote !== true,
                        gender: v.gender || ""
                    }));
            } catch (e) {
                /* переход на Web Speech API */
            }
        }
        return viaSpeech();
    }

    function fill(select, voices, saved) {
        select.textContent = "";

        const auto = document.createElement("option");
        auto.value = "";
        auto.textContent = api.i18n.getMessage("voiceAuto");
        select.appendChild(auto);

        const uiLang = api.i18n.getUILanguage();
        const uiBase = uiLang.slice(0, 2).toLowerCase();
        let names = null;
        try {
            names = new Intl.DisplayNames([uiLang], { type: "language" });
        } catch (e) {
            names = null;
        }
        const groupLabel = (lang) => {
            if (!lang) return api.i18n.getMessage("voiceGroupOther");
            try {
                return (names && names.of(lang)) || lang;
            } catch (e) {
                return lang;
            }
        };

        const groups = new Map();
        voices.forEach((v) => {
            if (!groups.has(v.lang)) groups.set(v.lang, []);
            groups.get(v.lang).push(v);
        });

        const keys = [...groups.keys()].sort((a, b) => {
            const ra = a.slice(0, 2).toLowerCase() === uiBase ? 0 : a ? 1 : 2;
            const rb = b.slice(0, 2).toLowerCase() === uiBase ? 0 : b ? 1 : 2;
            return ra - rb || groupLabel(a).localeCompare(groupLabel(b));
        });

        keys.forEach((key) => {
            const group = document.createElement("optgroup");
            group.label = groupLabel(key);
            groups.get(key).forEach((v) => {
                const opt = document.createElement("option");
                opt.value = v.name;
                const gender = v.gender === "female" ? " 👩" : v.gender === "male" ? " 🚹" : "";
                opt.textContent = `${v.name.replace("Google", "").trim()}${gender} ${v.local ? "💻" : "☁"}`;
                group.appendChild(opt);
            });
            select.appendChild(group);
        });

        select.value = saved;
        if (select.value !== saved) select.value = "";
    }

    globalThis.SpeakMasterVoices = { load, fill };
})();
