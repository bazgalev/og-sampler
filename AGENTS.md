# Repository Guidelines

## Project Structure & Module Organization

- `manifest.json` defines the Chrome extension’s entry points, permissions, and keyboard shortcuts. `background.js` manages tab capture, recording, and downloads. The manifest also loads `worker.js`, which contains WAV buffer and export routines.
- `popup.html`, `popup.js`, and `popup.css` implement capture controls. The matching `options.*` files handle preferences such as muting, duration, and output format.
- `workers/` contains the MP3 and WAV encoding workers. `encoders/` contains their bundled libraries and runtime assets. `icon.png` is the extension icon, and `docs/` holds screenshots and early design notes.

## Build, Test, and Development Commands

The extension loads directly from source without a build or dependency install. In a browser with Manifest V2 support enabled, open `chrome://extensions`, turn on **Developer mode**, and choose **Load unpacked**. Select the repository root. Use **Reload** on the extension card after editing. Chrome 139 removed Manifest V2 support. [Chrome’s Manifest V2 timeline](https://developer.chrome.com/docs/extensions/develop/migrate/mv2-deprecation-timeline)

Use `node --check background.js` or substitute another edited script to check JavaScript syntax.

## Coding Style & Naming Conventions

Match nearby JavaScript. Use two-space indentation, double quotes, semicolons, and camelCase for functions and variables. Use uppercase snake case for configuration constants such as `WORKER_FILE`. Prefix intentionally unused parameters with `_`, as in `_sender`. Git history records Prettier formatting, and the repository ships no formatter or linter configuration.

## Testing Guidelines

The repository has no automated test suite or coverage target. For capture changes, start and finish a recording from the popup and with keyboard shortcuts. Play the downloaded MP3 and WAV files, confirm cancel discards the recording, and verify that stopping one tab leaves another tab recording. For options changes, save and reopen the options page to verify persistence. The GitHub workflow configures CodeQL static analysis.

## Commit & Pull Request Guidelines

Use a short imperative subject with a scope when helpful, following examples such as `[html] rename popup button to Finish Capture`. In pull requests, describe the behavior change and manual checks, link related issues when available, and include screenshots for popup or options changes.
