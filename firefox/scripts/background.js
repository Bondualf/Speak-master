"use strict";

const api = globalThis.browser || globalThis.chrome;

const DEFAULT_UI = { showButton: true, extensionEnabled: true, hlColor: "#2ecc71", letterColor: "invert" };
const DEFAULT_SPEECH = { rateValue: 1, pitch: 4, volume: 1, voice: "" };

const MENU_ID = "read-selection";
const MENU_OPTIONS_ID = "open-options";
const OWNER_KEY = "owner";
const ICON_PATHS = { 16: "images/icon-16.png", 128: "images/icon-128.png" };
const CONTENT_FILES = [
    "scripts/lib/split.js",
    "scripts/lib/collect.js",
    "scripts/lib/tts.js",
    "scripts/lib/repeat.js",
    "scripts/lib/multisel.js",
    "scripts/cscript.js"
];

// Event page может выгружаться: «владелец» речи (вкладка и фрейм) хранится в storage.session
let chain = Promise.resolve();

function serial(fn) {
    const p = chain.then(fn);
    chain = p.catch(() => {});
    return p;
}

const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);

const getOwner = async () => (await api.storage.session.get(OWNER_KEY))[OWNER_KEY] || null;
const setOwner = (owner) => api.storage.session.set({ [OWNER_KEY]: owner });
const clearOwner = () => api.storage.session.remove(OWNER_KEY);
const sameOwner = (a, b) => !!a && !!b && a.tabId === b.tabId && a.frameId === b.frameId;

async function getUi() {
    const { ui } = await api.storage.local.get({ ui: DEFAULT_UI });
    return { ...DEFAULT_UI, ...(ui || {}) };
}

function sendTo(owner, msg) {
    return api.tabs
        .sendMessage(owner.tabId, msg, { frameId: owner.frameId })
        .catch(() => undefined);
}

// Прогресс на значке расширения убран; сбрасываем возможный остаток прежних версий
api.action.setIcon({ path: ICON_PATHS }).catch(() => {});
api.action.setBadgeText({ text: "" }).catch(() => {});

// ───────────── владелец речи ─────────────

// Очередь speechSynthesis общая для браузера: прежний владелец останавливается при старте нового
async function claim(owner) {
    const prev = await getOwner();
    if (prev && !sameOwner(prev, owner)) await sendTo(prev, { method: "stop_local" });
    await setOwner(owner);
}

async function release(owner) {
    const prev = await getOwner();
    if (prev && sameOwner(prev, owner)) await clearOwner();
}

async function readSelectionFromActiveTab() {
    const [tab] = await api.tabs.query({ active: true, lastFocusedWindow: true });
    if (!tab || tab.id == null) return;
    try {
        // Запрос уходит во все фреймы, отвечает только фрейм с выделением
        await api.tabs.sendMessage(tab.id, { method: "read_selection" });
    } catch (e) {
        /* контент-скрипта нет (служебная страница) */
    }
}

async function onCommand(command) {
    if (command === "stop-speech") {
        const owner = await getOwner();
        if (owner) await sendTo(owner, { method: "stop_local" });
    } else if (command === "read-selection") {
        await readSelectionFromActiveTab();
    }
}

async function injectIntoOpenTabs() {
    const tabs = await api.tabs.query({ url: ["http://*/*", "https://*/*"] });
    await Promise.all(tabs.map((tab) =>
        api.scripting
            .executeScript({ target: { tabId: tab.id, allFrames: true }, files: CONTENT_FILES })
            .catch(() => {})
    ));
}

async function ensureDefaults() {
    const all = await api.storage.local.get(null);
    const patch = {};
    if (!all.ui) patch.ui = DEFAULT_UI;
    Object.keys(DEFAULT_SPEECH).forEach((k) => {
        if (!(k in all)) patch[k] = DEFAULT_SPEECH[k];
    });
    if (Object.keys(patch).length) await api.storage.local.set(patch);
}

api.runtime.onInstalled.addListener(async (details) => {
    await ensureDefaults();

    await api.contextMenus.removeAll();
    api.contextMenus.create({
        id: MENU_ID,
        title: api.i18n.getMessage("ctxReadSelection"),
        contexts: ["selection"]
    });
    api.contextMenus.create({
        id: MENU_OPTIONS_ID,
        title: api.i18n.getMessage("ctxOptions"),
        contexts: ["action"]
    });

    if (details.reason === "install" || details.reason === "update") {
        await injectIntoOpenTabs();
    }
});

api.runtime.onMessage.addListener((msg, sender) => {
    if (!msg) return false;
    if (msg.method === "openOptions") {
        api.runtime.openOptionsPage();
        return false;
    }
    if (!sender.tab) return false;
    const owner = { tabId: sender.tab.id, frameId: sender.frameId || 0 };
    if (msg.method === "claim") serial(() => claim(owner)).catch(console.error);
    else if (msg.method === "release") serial(() => release(owner)).catch(console.error);
    return false;
});

api.contextMenus.onClicked.addListener((info, tab) => {
    if (info.menuItemId === MENU_OPTIONS_ID) {
        api.runtime.openOptionsPage();
        return;
    }
    if (info.menuItemId !== MENU_ID || !info.selectionText || !tab) return;
    serial(async () => {
        const target = { frameId: info.frameId || 0 };
        let ok = false;
        try {
            const res = await api.tabs.sendMessage(tab.id, { method: "read_selection" }, target);
            ok = !!(res && res.ok);
        } catch (e) {
            /* нет ответа */
        }
        if (!ok) {
            try {
                await api.tabs.sendMessage(tab.id, { method: "read_text", text: info.selectionText }, target);
            } catch (e) {
                /* контент-скрипта нет */
            }
        }
    }).catch(console.error);
});

api.commands.onCommand.addListener((command) => {
    serial(() => onCommand(command)).catch(console.error);
});

api.tabs.onRemoved.addListener((tabId) => {
    serial(async () => {
        const owner = await getOwner();
        if (owner && owner.tabId === tabId) {
            await clearOwner();
        }
    }).catch(() => {});
});
