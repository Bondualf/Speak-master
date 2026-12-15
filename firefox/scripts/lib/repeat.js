"use strict";

// Кнопка с автоповтором при удержании ЛКМ (плавное ускорение) и реакцией на СКМ.
// bind(btn, fn, onMiddle): fn({ hold, smooth }), onMiddle() без аргументов.
(() => {
    if (globalThis.SpeakMasterRepeat) return;

    const HOLD_MS = 450;
    const START_MS = 320;
    const MIN_MS = 45;
    const ACCEL = 0.8;
    const SMOOTH_FROM_MS = 150;

    function bind(btn, fn, onMiddle) {
        let timer = 0;
        let delay = 0;
        let active = false;

        const stop = () => {
            active = false;
            clearTimeout(timer);
            timer = 0;
        };
        const tick = () => {
            if (!active) return;
            fn({ hold: true, smooth: delay >= SMOOTH_FROM_MS });
            delay = Math.max(MIN_MS, delay * ACCEL);
            timer = setTimeout(tick, delay);
        };

        btn.addEventListener("pointerdown", (e) => {
            if (e.button === 1) {
                e.preventDefault();
                if (onMiddle) onMiddle();
                return;
            }
            if (e.button !== 0) return;
            e.preventDefault();
            try {
                btn.setPointerCapture(e.pointerId);
            } catch (err) {
                /* захват недоступен */
            }
            stop();
            active = true;
            fn({ hold: false, smooth: false });
            delay = START_MS;
            timer = setTimeout(tick, HOLD_MS);
        });
        btn.addEventListener("pointerup", stop);
        btn.addEventListener("pointercancel", stop);
        btn.addEventListener("lostpointercapture", stop);

        // Штатный автоскролл по СКМ не нужен на кнопке
        const eat = (e) => {
            if (e.button === 1) e.preventDefault();
        };
        btn.addEventListener("mousedown", eat);
        btn.addEventListener("mouseup", eat);
        btn.addEventListener("auxclick", eat);

        // Активация с клавиатуры (Enter, Пробел) даёт click без указателя: один шаг
        btn.addEventListener("click", (e) => {
            if (e.detail === 0) fn({ hold: false, smooth: false });
        });
    }

    globalThis.SpeakMasterRepeat = { bind };
})();
