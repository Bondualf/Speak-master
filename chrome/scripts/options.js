"use strict";

const api = globalThis.browser || globalThis.chrome;

const DEFAULT_HL = "#2ecc71";
const DEFAULT_UI = {
    showButton: true,
    extensionEnabled: true,
    hlColor: DEFAULT_HL,
    letterColor: "invert",
    panelEnabled: false,
    panelReveal: false,
    panelTranslucent: false,
    panelCorner: "rb",
    panelPos: null,
    autoScroll: false,
    hoverRead: true
};
const DEFAULT_SPEECH = { rateValue: 1, pitch: 4, volume: 1, voice: "" };
const RATE_MAX = 10;
const CORNERS = [
    ["lt", "cornerLT"],
    ["rt", "cornerRT"],
    ["lb", "cornerLB"],
    ["rb", "cornerRB"]
];
const PALETTE = ["#2ecc71", "#f1c40f", "#ff9f1a", "#e74c3c", "#ff3366", "#9b59b6", "#3498db", "#00e5ff"];
const HEX_RE = /^#[0-9a-f]{6}$/i;

const $ = (id) => document.getElementById(id);
const t = (key) => api.i18n.getMessage(key) || key;
const calcWpm = (rate) => Math.round(250 * rate);
const saveSpeech = (obj) => api.storage.local.set(obj);

async function saveUi(patch) {
    const { ui } = await api.storage.local.get({ ui: DEFAULT_UI });
    await api.storage.local.set({ ui: { ...DEFAULT_UI, ...(ui || {}), ...patch } });
}

function localize() {
    document.documentElement.lang = api.i18n.getUILanguage();
    document.title = t("optTitle");
    document.querySelectorAll("[data-i18n]").forEach((node) => {
        const msg = api.i18n.getMessage(node.dataset.i18n);
        if (msg) node.textContent = msg;
    });
}

// ───────────── цвет ─────────────

const hexToRgb = (hex) => {
    const n = parseInt(hex.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
const lum = (hex) => {
    const [r, g, b] = hexToRgb(hex);
    return (0.299 * r + 0.587 * g + 0.114 * b) / 255;
};
const contrast = (hex) => (lum(hex) > 0.55 ? "#000000" : "#ffffff");
const invert = (hex) => {
    const [r, g, b] = hexToRgb(hex);
    return "#" + [255 - r, 255 - g, 255 - b].map((v) => v.toString(16).padStart(2, "0")).join("");
};

// Подложка буквы: свой цвет либо инверсия цвета подсветки (как в контент-скрипте)
function letterBg(letterVal, hlVal) {
    if (HEX_RE.test(letterVal)) return letterVal;
    const base = HEX_RE.test(hlVal) ? hlVal : DEFAULT_HL;
    const inv = invert(base);
    return Math.abs(lum(inv) - lum(base)) < 0.25 ? contrast(base) : inv;
}

const state = { hl: DEFAULT_HL, letter: "invert" };

function paintHl(sample, value) {
    const s = sample.style;
    if (value === "transparent") {
        s.backgroundColor = "transparent";
        s.color = "#dddddd";
        s.boxShadow = "none";
        s.outline = "1px dashed #666666";
    } else {
        s.backgroundColor = value;
        s.color = contrast(value);
        s.boxShadow = `0 0 5px ${value}`;
        s.outline = "none";
    }
}

function paintLetter(sample, value) {
    const bg = letterBg(value, state.hl);
    const s = sample.style;
    s.backgroundColor = bg;
    s.color = contrast(bg);
    s.boxShadow = `0 0 6px ${bg}`;
    s.outline = "none";
}

const styleTransparent = (el) => {
    el.style.backgroundImage = "conic-gradient(#888888 25%, #cccccc 0 50%, #888888 0 75%, #cccccc 0)";
    el.style.backgroundSize = "10px 10px";
};
const styleInvert = (el) => {
    el.style.backgroundImage = "linear-gradient(135deg, #000000 50%, #ffffff 50%)";
};

// Группа выбора цвета: особый кружок слева, палитра, свой цвет, сброс
function setupGroup(cfg) {
    const box = $(cfg.palette);
    const custom = $(cfg.custom);
    const sample = $(cfg.sample);
    let timer = 0;

    const normalize = (v) =>
        v === cfg.special ? v : HEX_RE.test(v) ? v.toLowerCase() : cfg.def;

    function render(value) {
        cfg.paint(sample, value);
        if (HEX_RE.test(value)) custom.value = value;
        box.querySelectorAll(".swatch").forEach((b) => {
            b.setAttribute("aria-pressed", String(b.dataset.color === value));
        });
    }

    function pick(v, immediate) {
        const value = normalize(v);
        cfg.set(value);
        render(value);
        clearTimeout(timer);
        timer = setTimeout(() => saveUi({ [cfg.key]: value }), immediate ? 0 : 150);
    }

    function swatch(color, label, decorate) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "swatch";
        b.dataset.color = color;
        b.title = label;
        b.setAttribute("aria-label", label);
        b.setAttribute("aria-pressed", "false");
        if (decorate) decorate(b);
        else b.style.backgroundColor = color;
        b.addEventListener("click", () => pick(color, true));
        box.appendChild(b);
    }

    box.textContent = "";
    swatch(cfg.special, t(cfg.specialLabel), cfg.specialStyle);
    PALETTE.forEach((c) => swatch(c, c, null));

    custom.addEventListener("input", (e) => pick(e.target.value, false));
    custom.addEventListener("change", (e) => pick(e.target.value, true));
    $(cfg.reset).addEventListener("click", () => pick(cfg.def, true));

    const initial = normalize(cfg.initial);
    cfg.set(initial);
    render(initial);
    return { repaint: () => render(normalize(cfg.get())) };
}

// ───────────── горячие клавиши ─────────────

async function renderShortcuts() {
    const list = $("shortcuts");
    list.textContent = "";
    let commands = [];
    try {
        commands = await api.commands.getAll();
    } catch (e) {
        return;
    }
    commands.forEach((c) => {
        if (!c.description) return;
        const li = document.createElement("li");
        const label = document.createElement("span");
        label.textContent = c.description;
        const key = document.createElement("kbd");
        key.textContent = c.shortcut || t("shortcutNone");
        li.append(label, key);
        list.appendChild(li);
    });
}

// ───────────── инициализация ─────────────

async function init() {
    localize();

    const [speech, uiStored, voices] = await Promise.all([
        api.storage.local.get(DEFAULT_SPEECH),
        api.storage.local.get({ ui: DEFAULT_UI }),
        globalThis.SpeakMasterVoices.load()
    ]);
    const cur = { ...DEFAULT_UI, ...(uiStored.ui || {}) };

    // Речь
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

    // Цвета
    state.hl = cur.hlColor === "transparent" || HEX_RE.test(cur.hlColor) ? cur.hlColor : DEFAULT_HL;
    state.letter = cur.letterColor === "invert" || HEX_RE.test(cur.letterColor) ? cur.letterColor : "invert";

    let letterGroup = null;
    setupGroup({
        key: "hlColor",
        def: DEFAULT_HL,
        special: "transparent",
        specialLabel: "popupHlTransparent",
        specialStyle: styleTransparent,
        palette: "hl-palette",
        custom: "hl-custom",
        sample: "hl-sample",
        reset: "hl-reset",
        initial: state.hl,
        get: () => state.hl,
        set: (v) => {
            state.hl = v;
            if (letterGroup) letterGroup.repaint();
        },
        paint: paintHl
    });
    letterGroup = setupGroup({
        key: "letterColor",
        def: "invert",
        special: "invert",
        specialLabel: "popupLetterInvert",
        specialStyle: styleInvert,
        palette: "lt-palette",
        custom: "lt-custom",
        sample: "lt-sample",
        reset: "lt-reset",
        initial: state.letter,
        get: () => state.letter,
        set: (v) => { state.letter = v; },
        paint: paintLetter
    });

    // Чтение
    $("toggle-button").checked = cur.showButton;
    $("toggle-extension").checked = cur.extensionEnabled;
    $("auto-scroll").checked = cur.autoScroll === true;
    $("hover-read").checked = cur.hoverRead !== false;
    $("toggle-button").addEventListener("change", (e) => saveUi({ showButton: e.target.checked }));
    $("toggle-extension").addEventListener("change", (e) => saveUi({ extensionEnabled: e.target.checked }));
    $("auto-scroll").addEventListener("change", (e) => saveUi({ autoScroll: e.target.checked }));
    $("hover-read").addEventListener("change", (e) => saveUi({ hoverRead: e.target.checked }));

    // Панель управления
    $("toggle-panel").checked = cur.panelEnabled === true;
    $("panel-reveal").checked = cur.panelReveal === true;
    $("panel-translucent").checked = cur.panelTranslucent === true;

    const select = $("panel-corner");
    select.textContent = "";
    CORNERS.forEach(([value, key]) => {
        const opt = document.createElement("option");
        opt.value = value;
        opt.textContent = t(key);
        select.appendChild(opt);
    });
    select.value = CORNERS.some(([v]) => v === cur.panelCorner) ? cur.panelCorner : "rb";

    $("toggle-panel").addEventListener("change", (e) => saveUi({ panelEnabled: e.target.checked }));
    $("panel-reveal").addEventListener("change", (e) => saveUi({ panelReveal: e.target.checked }));
    $("panel-translucent").addEventListener("change", (e) => saveUi({ panelTranslucent: e.target.checked }));
    // Выбор угла сбрасывает сохранённую позицию, перетащенную вручную
    select.addEventListener("change", (e) => saveUi({ panelCorner: e.target.value, panelPos: null }));

    // Сочетания клавиш
    renderShortcuts();
    const shortcutsBtn = $("shortcuts-btn");
    if (api.commands && typeof api.commands.openShortcutSettings === "function") {
        shortcutsBtn.addEventListener("click", () => api.commands.openShortcutSettings());
    } else {
        shortcutsBtn.addEventListener("click", () => api.tabs.create({ url: "chrome://extensions/shortcuts" }));
    }
}

init();
