<p align="center">
  <img src="assets/Banner1.jpeg" alt="Speak-master — text-to-speech with word and letter highlighting" width="100%">
</p>
<p align="center">
  <img src="assets/Banner2.jpeg" alt="Speak-master — text-to-speech with word and letter highlighting" width="100%">
</p>
<p align="center">
  <img src="assets/Banner3.jpeg" alt="Speak-master — text-to-speech with word and letter highlighting" width="100%">
</p>

# Speak-master

A **Chrome** and **Firefox** (Manifest V3) extension that reads web page text aloud and highlights the active word and letter. It can read the block under your cursor, selected text, or a queue of blocks and regions.

## Features

- **Inline read button.** Appears next to paragraphs, headings, list items, and other text blocks on hover. Hovering (0.4s) or clicking starts reading; clicking again while reading stops and resets state.
- **Highlighting.** The current word gets a colored fill with a glow. Inside the word, a separate highlight marks the active letter (inverted color by default). A moving dashed border frames the block, a marker tracks the line, and progress fills on the button.
- **Multi-block selection mode** (Alt+M). Collect blocks and custom regions into a queue, merge adjacent items into a single border, and remove items as they finish reading.
- **Reading selected text.** Middle-click, shortcut, or context menu item. Selections spanning multiple blocks are read as one stream.
- **Control panel** (Alt+J). Draggable with saved position: step through blocks, read, toggle selection mode, and open settings.
- **Character counter.** Shows the character count next to the cursor while selecting text. Capped at 20,000 characters per run.
- **Options page and popup.** Speech rate, pitch, volume, voice selection, word and letter highlight colors, and button and panel behavior.
- **Site-specific rules.** Dedicated selectors for YouTube comments and notifications, RuTracker posts, Google search results, Qwen, and Ozon.
- **UI languages:** English and Russian.

## Installation

### Firefox (Firefox 140+)
* **Official Store:** Install directly from [Firefox Add-ons](https://addons.mozilla.org/firefox/addon/speak-master/).
* **Manual install (`.xpi`):** Download the latest `.xpi` file from the [Releases](https://github.com/Bondualf/Speak-master/releases) page, open `about:addons` in Firefox, click the gear icon -> **Install Add-on From File...**, and select the downloaded file.

### Chrome / Chromium / Edge / Brave (Chrome 105+)
The Chrome version is not published in the Chrome Web Store yet. To install from source:
1. Download or clone this repository.
2. Open `chrome://extensions/` (or `brave://extensions/`, `edge://extensions/`).
3. Enable **Developer mode** in the top right corner.
4. Click **Load unpacked** and select the `chrome` folder.

After installing or updating, reload open tabs (F5) so content scripts are injected on page load.

## Controls

### Mouse

| Action | Result |
| --- | --- |
| Hover a text block | Shows the 🔊 button to the left of the block |
| Hover 🔊 (0.4s) or click | Reads the block. Clicking again while reading stops and resets |
| Scroll wheel over the button | Jumps to the adjacent block and starts reading right away |
| Middle-click | Reads selected text or the block under the cursor; middle-clicking again resets. Links (`<a href>`) are not intercepted |
| Ctrl + Left-click | Adds a block to the queue or selects a region by dragging |
| Right-click + Left-click | Same as above. Clicking empty space toggles selection mode. Suppresses the context menu after the gesture |
| Shift + text selection | Adds the selected region to the queue |
| Scroll wheel over the panel | Scrolls up — ↑, down — ↓ |
| Hold ↑ / ↓ on the panel | Auto-steps with smooth acceleration and scrolling |
| Middle-click ↑ / ↓ | Jumps to the first or last block on the page |

In selection mode, the button next to a block shows ☰ and reads the entire queue.

### Keyboard

| Keys | Action |
| --- | --- |
| Alt+↓ / Alt+↑ | Next / previous block |
| Alt+Enter | Read |
| Esc | Stop reading and reset state |
| Alt+M | Multi-block selection mode |
| Alt+J | Show or hide the control panel |
| Space / Enter / Delete | In selection mode: add or remove block / read / remove block |
| Alt+R (Firefox: Alt+Shift+R) | Read selection |
| Alt+S (Firefox: Alt+Shift+S) | Stop reading |

You can rebind Alt+R and Alt+S in browser shortcut settings (`chrome://extensions/shortcuts`). The other shortcuts are defined in the content script.

## Settings

Open from the ⚙ button on the panel, the popup, or **Options** in the extension's menu.

- Rate (0.1–10), pitch, volume, and voice selection.
- Word highlight color (including "Transparent") and letter highlight color (including "Inverted").
- Show read button, enable extension, read on hover, and auto-scroll while reading.
- Control panel: visibility, show on hover only, opacity, and screen corner (drag the ✥ handle to reposition).

## Architecture

chrome/                      ready-to-load Chrome extension
firefox/                     ready-to-load Firefox extension
manifest.json              Chrome: service worker + chrome.tts; Firefox: event page + Web Speech API
popup.html, options.html   popup and options page
styles/                    main.css, extra.css
_locales/ru, en/           UI strings
scripts/
background.js            TTS and queue (Chrome), speech owner (Firefox), context menu, shortcuts
cscript.js               button, highlights, borders, middle-click, block navigation
popup.js, options.js     extension pages
lib/
collect.js             DOM text collection and "text offset -> text node" map
split.js               sentence-based text chunking
multisel.js            queue, mouse gestures, character counter, control panel
repeat.js              hold-to-repeat with acceleration and middle-click
voices.js              voice list for popup and options
tts.js                 Firefox only: content-script speech engine
assets/Banner.png            README banner
tools/pack.bat               packs both directories into zip files (Windows)

Layers:

1. **Content scripts** run in all frames. `cscript.js` handles the button, highlights, and input; `multisel.js` handles the queue and panel. They communicate via `SpeakMasterBridge` (commands) and `SpeakMasterHooks` (events).
2. **Highlights** avoid mutating page DOM: words and selections use the CSS Custom Highlight API, while the glow, active letter, borders, and panel render in an overlay inside a closed Shadow DOM.
3. **Speech synthesis** uses `chrome.tts` in the Chrome service worker (with queue recovery across restarts) and the Web Speech API in the Firefox content script.
4. **Settings** live in `storage.local`: a `ui` object (appearance and behavior) plus `rateValue`, `pitch`, `volume`, and `voice`. Content scripts pick up updates via `storage.onChanged`.

`chrome` and `firefox` duplicate shared files. Only `manifest.json`, `scripts/background.js`, `scripts/cscript.js`, and `scripts/lib/tts.js` (Firefox only) differ. When editing a shared file, apply the change to both directories.

## Packaging

On Windows, run `tools\pack.bat` to generate `speak-master-chrome.zip` and `speak-master-firefox.zip` in `dist`.

## Limitations

- Rates above what the voice supports aren't available: the extension doesn't receive an audio stream from the system synthesizer and can't speed it up while preserving pitch.
- Up to 20,000 characters are read per run. Long blocks load incrementally as reading progresses.
- Word boundary events depend on the voice. If a voice doesn't emit them, word and letter highlighting won't run, leaving only the border and progress indicator.
- Closed Shadow DOMs on pages aren't read, and selections inside them aren't visible to the extension.
- Browser internal pages and extension stores block content scripts.
- Pause isn't supported; reading can only be stopped.

## Privacy

The extension collects no data and makes no network requests on its own. Settings are stored locally in the browser. Cloud voices (marked ☁ in the list) process text on the voice provider's servers; local voices (💻) run on your device.

## License

MIT — see [LICENSE](LICENSE).
