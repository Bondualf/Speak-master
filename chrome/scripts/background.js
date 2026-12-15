"use strict";

importScripts("lib/split.js");

const { splitText } = globalThis.SpeakMasterSplit;

const DEFAULT_UI = { showButton: true, extensionEnabled: true, hlColor: "#2ecc71", letterColor: "invert" };
const DEFAULT_SPEECH = { rateValue: 1, pitch: 4, volume: 1, voice: "" };

const RATE_MIN = 0.1;
const RATE_MAX = 10;
const CHUNK_LOCAL = 600;
const CHUNK_CLOUD = 240;

// Проверка необходимости: false + наблюдение за SW в chrome://serviceworker-internals
const KEEPALIVE_ENABLED = true;
const KEEPALIVE_MS = 20000;

// Резервный прогресс, если голос не присылает события word
const FALLBACK_TICK_MS = 400;
const FALLBACK_CPS = 15;

const MENU_ID = "read-selection";
const MENU_OPTIONS_ID = "open-options";
const ICON_PATHS = { 16: "images/icon-16.png", 128: "images/icon-128.png" };
const CONTENT_FILES = [
    "scripts/lib/collect.js",
    "scripts/lib/repeat.js",
    "scripts/lib/multisel.js",
    "scripts/cscript.js"
];

// Память живёт, пока работает SW; постоянное состояние — chrome.storage.session
let activeId = 0;
let cur = null;
let keepAliveTimer = null;
let progressTimer = null;
let est = 0;
let chain = Promise.resolve();

// Все операции управления выполняются последовательно
function serial(fn) {
    const p = chain.then(fn);
    chain = p.catch(() => {});
    return p;
}

const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);
const num = (v, d) => (Number.isFinite(Number(v)) && v !== "" && v !== null ? Number(v) : d);
const isLocal = (v) => !!v && v.remote !== true;
const sameLang = (a, b) => String(a).slice(0, 2).toLowerCase() === String(b).slice(0, 2).toLowerCase();

const getState = async () => (await chrome.storage.session.get("speech")).speech || null;
const setState = (state) => chrome.storage.session.set({ speech: state });
const clearState = () => chrome.storage.session.remove("speech");
const getSpeechSettings = () => chrome.storage.local.get(DEFAULT_SPEECH);

async function getUi() {
    const { ui } = await chrome.storage.local.get({ ui: DEFAULT_UI });
    return { ...DEFAULT_UI, ...(ui || {}) };
}

function notify(state, msg) {
    if (!state || state.tabId == null) return Promise.resolve();
    return chrome.tabs
        .sendMessage(state.tabId, msg, { frameId: state.frameId || 0 })
        .catch(() => {});
}

// Прогресс на значке расширения убран; сбрасываем возможный остаток прежних версий
chrome.action.setIcon({ path: ICON_PATHS }).catch(() => {});
chrome.action.setBadgeText({ text: "" }).catch(() => {});

// ───────────── keep-alive и резервный прогресс ─────────────

function startKeepAlive() {
    stopKeepAlive();
    if (!KEEPALIVE_ENABLED) return;
    keepAliveTimer = setInterval(() => {
        chrome.runtime.getPlatformInfo().catch(() => {});
    }, KEEPALIVE_MS);
}

function stopKeepAlive() {
    if (keepAliveTimer) {
        clearInterval(keepAliveTimer);
        keepAliveTimer = null;
    }
}

function startProgressFallback() {
    if (progressTimer || !cur || cur.wordSeen) return;
    progressTimer = setInterval(() => {
        if (!cur || cur.wordSeen) {
            stopProgressFallback();
            return;
        }
        const chunk = cur.chunks[cur.index];
        if (!chunk) return;
        est = Math.min(chunk.text.length, est + (FALLBACK_TICK_MS / 1000) * FALLBACK_CPS * (cur.base.rate || 1));
        const idx = chunk.offset + Math.floor(est);
        notify(cur, { method: "progress", charIndex: idx, total: cur.total });
    }, FALLBACK_TICK_MS);
}

function stopProgressFallback() {
    if (progressTimer) {
        clearInterval(progressTimer);
        progressTimer = null;
    }
}

// ───────────── язык и голос ─────────────

async function resolveLang(text, attr) {
    let detected = "";
    let reliable = false;
    try {
        const det = await chrome.i18n.detectLanguage(text.slice(0, 2000));
        const top = det && det.languages && det.languages[0];
        if (top && top.language && top.language !== "und") {
            detected = top.language;
            reliable = !!det.isReliable;
        }
    } catch (e) {
        /* detectLanguage недоступен */
    }
    if (reliable && detected) return attr && sameLang(attr, detected) ? attr : detected;
    return attr || detected || "";
}

function pickVoice(voices, name, lang) {
    if (name) {
        const v = voices.find((x) => x.voiceName === name);
        if (v && (!lang || !v.lang || sameLang(v.lang, lang))) return v;
    }
    if (lang) {
        const match = voices.find((x) => x.lang && sameLang(x.lang, lang));
        if (match) return match;
    }
    return null;
}

// ───────────── воспроизведение ─────────────

function queueChunks(state, from) {
    const id = state.id;
    for (let i = from; i < state.chunks.length; i++) {
        chrome.tts.speak(
            state.chunks[i].text,
            {
                ...state.base,
                enqueue: i > from,
                onEvent: (ev) => handleEvent(ev, id, i)
            },
            () => { void chrome.runtime.lastError; }
        );
    }
}

function handleEvent(ev, id, i) {
    if (id !== activeId || !cur) return;
    const chunk = cur.chunks[i];
    switch (ev.type) {
        case "start":
            cur.index = i;
            est = 0;
            if (!cur.started) {
                cur.started = true;
                notify(cur, { method: "start_speech", total: cur.total });
            }
            setState(cur);
            startProgressFallback();
            break;
        case "word": {
            if (!cur.wordSeen) {
                cur.wordSeen = true;
                stopProgressFallback();
            }
            const idx = chunk.offset + ev.charIndex;
            notify(cur, {
                method: "highlight_word",
                charIndex: idx,
                length: ev.length > 0 ? ev.length : 0,
                total: cur.total
            });
            break;
        }
        case "end":
            if (i === cur.chunks.length - 1) finish(id, "done");
            break;
        case "interrupted":
        case "cancelled":
            finish(id, "stopped");
            break;
        case "error":
            finish(id, "error");
            break;
    }
}

async function finish(id, reason) {
    if (id !== activeId) return;
    activeId++;
    stopKeepAlive();
    stopProgressFallback();
    if (reason !== "done") chrome.tts.stop();
    const state = cur;
    cur = null;
    await clearState();
    await notify(state, { method: "end_speech", reason });
}

async function stopAll() {
    const state = cur || (await getState());
    activeId++;
    cur = null;
    stopKeepAlive();
    stopProgressFallback();
    chrome.tts.stop();
    await clearState();
    await notify(state, { method: "end_speech", reason: "stopped" });
}

async function startSpeaking({ text, tabId, frameId = 0, lang = "" }) {
    const ui = await getUi();
    if (!ui.extensionEnabled) return;

    const clean = String(text || "").replace(/\s+/g, " ").trim();
    if (!clean) return;

    const prev = cur || (await getState());
    if (prev && prev.tabId === tabId && prev.frameId === frameId && prev.text === clean &&
        (await chrome.tts.isSpeaking())) {
        await stopAll();
        return;
    }

    const id = ++activeId;
    chrome.tts.stop();
    stopKeepAlive();
    stopProgressFallback();
    if (prev && (prev.tabId !== tabId || prev.frameId !== frameId)) {
        await notify(prev, { method: "end_speech", reason: "stopped" });
    }

    const speechLang = await resolveLang(clean, lang);
    const settings = await getSpeechSettings();
    const voices = await chrome.tts.getVoices();
    const voice = pickVoice(voices, settings.voice, speechLang);

    const base = {
        rate: clamp(num(settings.rateValue, 1), RATE_MIN, RATE_MAX),
        pitch: clamp(num(settings.pitch, 4) / 4, 0, 2),
        volume: clamp(num(settings.volume, 1), 0, 1),
        requiredEventTypes: ["start", "word", "end", "interrupted", "cancelled", "error"]
    };
    if (speechLang) base.lang = speechLang;
    if (voice && voice.voiceName) base.voiceName = voice.voiceName;

    const chunks = splitText(clean, isLocal(voice) ? CHUNK_LOCAL : CHUNK_CLOUD, speechLang);
    if (!chunks.length) return;

    cur = {
        id,
        text: clean,
        total: clean.length,
        tabId,
        frameId,
        started: false,
        wordSeen: false,
        index: 0,
        chunks,
        base
    };
    await setState(cur);
    startKeepAlive();
    queueChunks(cur, 0);
}

// После перезапуска SW замыкания onEvent потеряны: перезапускаем очередь с текущего фрагмента
async function recover() {
    if (cur) return;
    const state = await getState();
    if (!state) {
        return;
    }

    const speaking = await chrome.tts.isSpeaking();
    if (!speaking) {
        await clearState();
        await notify(state, { method: "end_speech", reason: "stopped" });
        return;
    }

    chrome.tts.stop();
    state.id = ++activeId;
    cur = state;
    startKeepAlive();
    queueChunks(state, state.index || 0);
}

// ───────────── чтение выделенного ─────────────

function getSelectionInfo() {
    const sel = window.getSelection();
    const text = sel ? String(sel).trim() : "";
    if (!text) return null;
    const node = sel.anchorNode;
    const el = node && (node.nodeType === 1 ? node : node.parentElement);
    const holder = el && el.closest("[lang]");
    const lang = (holder && holder.getAttribute("lang")) || document.documentElement.lang || "";
    return { text, lang };
}

// Контент-скрипт сам строит карту DOM (рамка и подсветка по блокам); иначе читаем голый текст
async function readSelectionInFrame(tabId, frameId, fallbackText, lang) {
    let ok = false;
    try {
        const res = await chrome.tabs.sendMessage(tabId, { method: "read_selection" }, { frameId });
        ok = !!(res && res.ok);
    } catch (e) {
        /* контент-скрипта нет (например, служебная страница) */
    }
    if (!ok) await startSpeaking({ text: fallbackText, tabId, frameId, lang });
}

// Горячая клавиша: запрос уходит во все фреймы вкладки, отвечает только фрейм с выделением
async function readSelectionFromActiveTab() {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    if (!tab || tab.id == null) return;

    try {
        const res = await chrome.tabs.sendMessage(tab.id, { method: "read_selection" });
        if (res && res.ok) return;
    } catch (e) {
        /* ни один фрейм не ответил */
    }

    // Запасной путь: голый текст выделения без подсветки
    let results = [];
    try {
        results = await chrome.scripting.executeScript({
            target: { tabId: tab.id, allFrames: true },
            func: getSelectionInfo
        });
    } catch (e) {
        return;
    }
    const hit = (results || []).find((r) => r && r.result && r.result.text);
    if (!hit) return;
    await startSpeaking({
        text: hit.result.text,
        tabId: tab.id,
        frameId: hit.frameId,
        lang: hit.result.lang
    });
}

// ───────────── установка и миграция ─────────────

async function injectIntoOpenTabs() {
    const tabs = await chrome.tabs.query({ url: ["http://*/*", "https://*/*"] });
    await Promise.all(tabs.map((tab) =>
        chrome.scripting
            .executeScript({ target: { tabId: tab.id, allFrames: true }, files: CONTENT_FILES })
            .catch(() => {})
    ));
}

// Плоские ключи showButton/extensionEnabled (старые версии) → объект ui
async function migrateStorage() {
    const all = await chrome.storage.local.get(null);
    const flat = ["showButton", "extensionEnabled"];
    const fromFlat = {};
    flat.forEach((k) => {
        if (typeof all[k] === "boolean") fromFlat[k] = all[k];
    });
    const ui = { ...DEFAULT_UI, ...fromFlat, ...(all.ui || {}) };

    const missing = {};
    Object.keys(DEFAULT_SPEECH).forEach((k) => {
        if (!(k in all)) missing[k] = DEFAULT_SPEECH[k];
    });

    await chrome.storage.local.set({ ui, ...missing });
    await chrome.storage.local.remove(flat);
}

chrome.runtime.onInstalled.addListener(async (details) => {
    await migrateStorage();

    await chrome.contextMenus.removeAll();
    chrome.contextMenus.create({
        id: MENU_ID,
        title: chrome.i18n.getMessage("ctxReadSelection"),
        contexts: ["selection"]
    });
    chrome.contextMenus.create({
        id: MENU_OPTIONS_ID,
        title: chrome.i18n.getMessage("ctxOptions"),
        contexts: ["action"]
    });

    if (details.reason === "install" || details.reason === "update") {
        await injectIntoOpenTabs();
    }
});

// ───────────── события ─────────────

chrome.runtime.onMessage.addListener((msg, sender) => {
    if (!msg) return false;
    switch (msg.method) {
        case "speak":
            if (sender.tab) {
                serial(() => startSpeaking({
                    text: msg.text,
                    tabId: sender.tab.id,
                    frameId: sender.frameId || 0,
                    lang: msg.lang || ""
                })).catch(console.error);
            }
            break;
        case "stopSpeech":
            serial(stopAll).catch(console.error);
            break;
        case "openOptions":
            chrome.runtime.openOptionsPage();
            break;
    }
    return false;
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
    if (info.menuItemId === MENU_OPTIONS_ID) {
        chrome.runtime.openOptionsPage();
        return;
    }
    if (info.menuItemId !== MENU_ID || !info.selectionText || !tab) return;
    serial(() => readSelectionInFrame(tab.id, info.frameId || 0, info.selectionText, ""))
        .catch(console.error);
});

chrome.commands.onCommand.addListener((command) => {
    serial(async () => {
        if (command === "stop-speech") await stopAll();
        else if (command === "read-selection") await readSelectionFromActiveTab();
    }).catch(console.error);
});

chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local" || !changes.ui) return;
    const next = changes.ui.newValue;
    if (next && next.extensionEnabled === false) {
        serial(stopAll).catch(console.error);
    }
});

// Восстановление состояния после перезапуска SW выполняется раньше обработчиков событий
serial(recover).catch(console.error);
