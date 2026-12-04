# Repository Guidelines

## Project Structure & Module Organization

- `manifest.json` defines entry points, permissions, and shortcuts. `background.js` handles browser commands and downloads. `offscreen.html` and `offscreen.js` record and save audio when the popup is closed.
- `popup.html`, `popup.js`, and `popup.css` implement capture controls. The matching `options.*` files handle preferences such as muting, duration, and output format.
- `workers/` contains the MP3 and WAV encoding workers. `encoders/` contains their bundled libraries and runtime assets. `icon.png` is the extension icon, and `docs/` holds screenshots and early design notes.

## Build, Test, and Development Commands

The extension loads directly from source without a build or dependency install. In Chrome 116 or newer, open `chrome://extensions`, turn on **Developer mode**, and choose **Load unpacked**. Select the repository root. Use **Reload** on the extension card after editing.

Use `node --check background.js` or substitute another edited script to check JavaScript syntax.

## Coding Style & Naming Conventions

Match nearby JavaScript. Use two-space indentation, double quotes, semicolons, and camelCase for functions and variables. Use uppercase snake case for configuration constants such as `WORKER_FILE`. Prefix intentionally unused parameters with `_`, as in `_sender`. Git history records Prettier formatting, and the repository ships no formatter or linter configuration.

## Testing Guidelines

The repository has no automated test suite or coverage target. For capture changes, start and finish a recording from the popup and with keyboard shortcuts. Play the downloaded MP3 and WAV files, confirm cancel discards the recording, and verify that stopping one tab leaves another tab recording. For options changes, save and reopen the options page to verify persistence. The GitHub workflow configures CodeQL static analysis.

## Commit & Pull Request Guidelines

Use a short imperative subject with a scope when helpful, following examples such as `[html] rename popup button to Finish Capture`. In pull requests, describe the behavior change and manual checks, link related issues when available, and include screenshots for popup or options changes.
