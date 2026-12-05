# OG Sampler

Record audio from Chrome tabs and save it locally as MP3 or WAV. Files are named automatically using the tab title and recording start time, for example `Drum Loops - 1204_140709.mp3`.

## Install

1. Download or clone this repository.
2. In Chrome 116 or newer, open `chrome://extensions` and enable **Developer mode**.
3. Click **Load unpacked** and select the folder containing `manifest.json`.

## Record

- Click **Start Capture** and **Finish Capture**, or use the same shortcut for both actions. Press **Control + S** on macOS or **Ctrl + Shift + U** on Windows and Linux.
- To cancel the active tab's recording without saving, click **Cancel** or press **Control + D** on macOS. On Windows and Linux, assign a shortcut for **Discard recording** at `chrome://extensions/shortcuts`.
- To save outside Chrome Downloads, open **Settings → Recording folder → Choose folder**.
- A red dot means recording. A green check means the file was saved.

## Demo

<img src="docs/main.png" alt="OG Sampler popup during a recording" width="356">

![OG Sampler settings and current recording folder](docs/options.png)

Based on [Chrome Audio Capturer](https://github.com/normful/Chrome-Audio-Capturer).
