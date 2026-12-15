"use strict";

const api = globalThis.browser || globalThis.chrome;

const DEFAULT_SPEECH = { rateValue: 1, pitch: 4, volume: 1, voice: "" };
const RATE_MAX = 10;
const HEX_RE = /^#[0-9a-f]{6}$/i;

// Тот же набор, что у панели управления; вместо ✥ кнопка показа панели
const TOOLBAR = [
    { id: "prev", glyph: "↑", key: "pnPrev", repeat: true, middle: "first" },
    { id: "next", glyph: "↓", key: "pnNext", repeat: true, middle: "last" },
    { id: "read", glyph: "▶", key: "pnRead" },
    { id: "multi", glyph: "☰", key: "pnMulti" },
    { id: "settings", glyph: "⚙", key: "pnSettings" },
    { id: "panel", glyph: "◫", key: "popupPanelShow" },
    { id: "close", glyph: "✕", key: "pnClose" }
];

const $ = (id) => document.getElementById(id);
const t = (key) => api.i18n.getMessage(key) || key;
const calcWpm = (rate) => Math.round(250 * rate);
const saveSpeech = (obj) => api.storage.local.set(obj);

const btns = {};
const flashTimers = {};
let tabId = null;
let fillEl = null;
let hoverRead = true;

function localize() {
    document.documentElement.lang = api.i18n.getUILanguage();
    document.querySelectorAll("[data-i18n]").forEach((node) => {
        const msg = api.i18n.getMessage(node.dataset.i18n);
        if (msg) node.textContent = msg;
    });
}

// Команды идут в верхний фрейм активной вкладки (там живёт панель управления)
function send(action, opts) {
    if (tabId == null) return;
    api.tabs
        .sendMessage(tabId, { method: "panel_action", action, opts: opts || {} }, { frameId: 0 })
        .catch(() => {});
}

function flash(id) {
    const el = btns[id];
    if (!el) return;
    el.classList.add("flash");
    clearTimeout(flashTimers[id]);
    flashTimers[id] = setTimeout(() => el.classList.remove("flash"), 220);
}

function setFill(pct) {
    if (!fillEl) return;
    const p = Math.max(0, Math.min(100, Number(pct) || 0));
    fillEl.style.transform = `scaleX(${p / 100})`;
}

function applyAccent(hex) {
    const color = HEX_RE.test(hex) ? hex : "#2ecc71";
    const n = parseInt(color.slice(1), 16);
    const lum = (0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
    const box = $("toolbar");
    box.style.setProperty("--a", color);
    box.style.setProperty("--ac", lum > 0.55 ? "#000000" : "#ffffff");
}

async function setPanel(on) {
    const { ui } = await api.storage.local.get({ ui: {} });
    await api.storage.local.set({ ui: { ...(ui || {}), panelEnabled: on } });
}

function markPanel(on) {
    if (btns.panel) btns.panel.classList.toggle("act", !!on);
}

function buildToolbar() {
    const box = $("toolbar");
    box.textContent = "";
    const Rep = globalThis.SpeakMasterRepeat;

    TOOLBAR.forEach((def) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.title = t(def.key);
        btn.setAttribute("aria-label", t(def.key));
        if (def.id === "read") {
            fillEl = document.createElement("span");
            fillEl.className = "fill";
            btn.appendChild(fillEl);
        }
        const g = document.createElement("span");
        g.className = "glyph";
        g.textContent = def.glyph;
        btn.appendChild(g);
        btns[def.id] = btn;

        if (def.id === "settings") {
            btn.addEventListener("click", () => {
                flash("settings");
                api.runtime.openOptionsPage();
                window.close();
            });
        } else if (def.id === "panel") {
            btn.addEventListener("click", () => setPanel(!btn.classList.contains("act")));
        } else if (def.id === "read") {
            let ht = 0;
            btn.addEventListener("click", () => send("read"));
            btn.addEventListener("mouseenter", () => {
                if (!hoverRead) return;
                clearTimeout(ht);
                ht = setTimeout(() => send("read", { hover: true }), 400);
            });
            btn.addEventListener("mouseleave", () => clearTimeout(ht));
            btn.addEventListener("pointerdown", () => clearTimeout(ht));
            btn.addEventListener("wheel", (e) => {
                e.preventDefault();
                e.stopPropagation();
                if (!e.deltaY) return;
                const id = e.deltaY > 0 ? "next" : "prev";
                flash(id);
                send(id, {});
                if (hoverRead) send("read", { hover: true });
            }, { passive: false });
        } else if (def.repeat && Rep) {
            Rep.bind(btn, (o) => { flash(def.id); send(def.id, o); }, () => { flash(def.id); send(def.middle); });
        } else {
            btn.addEventListener("click", () => {
                flash(def.id);
                send(def.id);
            });
        }
        box.appendChild(btn);
    });

    // Колесо над панелью: вверх = ↑, вниз = ↓
    let wheelAt = 0;
    box.addEventListener("wheel", (e) => {
        e.preventDefault();
        if (!e.deltaY) return;
        const now = performance.now();
        if (now - wheelAt < 80) return;
        wheelAt = now;
        const id = e.deltaY > 0 ? "next" : "prev";
        flash(id);
        send(id, {});
    }, { passive: false });
}

async function init() {
    localize();

    try {
        const [tab] = await api.tabs.query({ active: true, currentWindow: true });
        tabId = tab && tab.id != null ? tab.id : null;
    } catch (e) {
        tabId = null;
    }
    buildToolbar();

    const { ui } = await api.storage.local.get({ ui: {} });
    applyAccent((ui || {}).hlColor);
    markPanel((ui || {}).panelEnabled === true);
    hoverRead = (ui || {}).hoverRead !== false;

    api.storage.onChanged.addListener((changes, area) => {
        if (area !== "local" || !changes.ui) return;
        const next = changes.ui.newValue || {};
        applyAccent(next.hlColor);
        markPanel(next.panelEnabled === true);
        hoverRead = next.hoverRead !== false;
    });

    // Прогресс чтения из контент-скрипта: заполнение кнопки ▶
    api.runtime.onMessage.addListener((msg) => {
        if (msg && msg.method === "progress_ui") setFill(msg.pct);
    });

    const [speech, voices] = await Promise.all([
        api.storage.local.get(DEFAULT_SPEECH),
        globalThis.SpeakMasterVoices.load()
    ]);

    const rate = $("irate");
    const pitch = $("pitch-range");
    const volume = $("volume-range");

    rate.max = String(RATE_MAX);
    rate.value = speech.rateValue;
    pitch.value = speech.pitch;
    volume.value = speech.volume;
    $("iwords").textContent = calcWpm(rate.value);
    $("pitch-value").textContent = pitch.value;
    $("volume-value").textContent = Math.round(volume.value * 100);

    globalThis.SpeakMasterVoices.fill($("voices-select"), voices, speech.voice);

    rate.addEventListener("input", () => { $("iwords").textContent = calcWpm(rate.value); });
    rate.addEventListener("change", () => saveSpeech({ rateValue: parseFloat(rate.value) }));
    pitch.addEventListener("input", () => { $("pitch-value").textContent = pitch.value; });
    pitch.addEventListener("change", () => saveSpeech({ pitch: parseFloat(pitch.value) }));
    volume.addEventListener("input", () => { $("volume-value").textContent = Math.round(volume.value * 100); });
    volume.addEventListener("change", () => saveSpeech({ volume: parseFloat(volume.value) }));
    $("voices-select").addEventListener("change", (e) => saveSpeech({ voice: e.target.value }));
}

init();
