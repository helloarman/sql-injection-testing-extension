# Form Field Tester

A lightweight Chrome Extension (Manifest V3) that runs in Chrome's **Side Panel** (split-screen view) to detect visible form fields on the active page and sequentially test a list of inputs at a fixed or random interval.

## Features

- **Side Panel UI**: Opens alongside the active tab when you click the extension icon.
- **Smart Field Detection**: Scans visible `<input>`, `<textarea>`, and `<select>` elements on the page (ignoring hidden containers and debug toolbars) with **All / None** quick selection.
- **Batch Test Inputs**: Paste test values one per line; inputs and settings are automatically saved in `chrome.storage.local`.
- **Fixed or Random Interval**: Configure a fixed wait time or enable **Random** to wait a random duration between `min` and `max` seconds between steps.
- **Auto-Submit & Reload Support**: Optionally submit the form after each step—automatically waits for full-page reloads and re-locates fields on the new page.
- **Relax Attributes**: Optionally converts input types (e.g., `email`, `number`) to `type="text"`, removes HTML5 validation attributes (`required`, `pattern`, `minlength`, `maxlength`, `min`, `max`, `step`, `readonly`, `disabled`), and enables `form.noValidate` so edge-case payloads can be submitted to the server.
- **Per-Request Results**: Logs the outcome of every step (`Redirected`, `Rejected`, `No Redirect`, or `fetch`/`XHR` HTTP status) along with detected page error/alert messages.

## Installation (Load Unpacked in Chrome)

1. Clone or download this repository to your computer.
2. Open Chrome and navigate to `chrome://extensions`.
3. Enable **Developer mode** using the toggle in the top-right corner.
4. Click **Load unpacked** in the top-left.
5. Select the project folder (`TestFields`) containing `manifest.json`.
6. *(Optional)* Click the puzzle-piece **Extensions** icon in Chrome's toolbar and pin **Form Field Tester** for quick access.

## How to Use

1. Open the web page containing the form you want to test.
2. Click the **Form Field Tester** extension icon to open the split-screen side panel.
3. Click **Scan Fields** (or it will scan automatically on open) and check the target fields you want to fill.
4. Enter your test values in **Test Inputs (one per line)**.
5. Set **Wait (sec)**:
   - Keep **Random** checked to pick a random delay between the min and max values each step.
   - Uncheck **Random** to use a single fixed interval.
6. Choose your submission options:
   - **Submit form each step**: Submits the form after filling the selected fields.
   - **Relax attributes (`type="text"`, no validation)**: Bypasses client-side HTML5 input/form validation when testing invalid or special-character payloads.
7. Click **Run Test** (and **Stop** at any time to halt after the current step).
8. Review the **Results** list for per-step status, redirects, and error messages.

> **Tip**: To inspect full network payloads in Chrome DevTools, open DevTools (`F12` or right-click → **Inspect**) on the **web page itself**, not inside the extension's side panel.

## Project Structure

- `manifest.json` — Extension manifest (MV3, Side Panel, Scripting, Storage permissions)
- `background.js` — Service worker configuring `openPanelOnActionClick`
- `popup.html` — Side panel markup
- `popup.css` — Responsive side panel styles
- `popup.js` — Field discovery, attribute relaxation, test runner, and per-step result reporting
