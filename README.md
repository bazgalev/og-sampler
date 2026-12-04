# OG Sampler

OG Sampler is a Chrome extension that allows users to capture any audio playing on the current tab. Multiple tabs can be captured simultaneously. Completed captures are saved as WAV or MP3 files in Chrome's Downloads folder by default. Filenames use the tab title and local recording start time, for example `Drum Loops - 1204_140709.mp3`. Captures with the same name receive a numeric suffix. Users can mute tabs that are currently being captured.

[Original Chrome Audio Capture listing](https://chrome.google.com/webstore/detail/chrome-audio-capture/kfokdmfpdnokpmpbjhjbcabgligoelgp)

Press **Control + U** on macOS or **Ctrl + Shift + U** on Windows and Linux to start recording the active tab. Press the same shortcut again on that tab to finish and save the recording. The popup shows the assigned shortcut, which you can change at `chrome://extensions/shortcuts`.

 The main interface of the extension

![start]

[start]: ./docs/main.png

Interface during capture

![capturing]

[capturing]: ./docs/capturing.png

## Options

![options]

[options]: ./docs/options.png

Several options are able to be changed in the extension:
- 'Mute tabs that are being captured' allows the extension to force any tabs currently being captured to be muted on the system's audio output, but still have its audio captured and encoded to the resulting file.
- 'Maximum capture time' changes the amount of time the extension will capture audio for before timing out, and has a limit to prevent exceeding Chrome's memory limit.
- 'Output file format' allows users to choose whether the resulting file will be encoded into .wav or .mp3
- 'MP3 Quality' is only applicable for .mp3 encodings, and will change the bitrate of the encode. (Low: 96 kbps, Medium: 192 kbps, High: 320 kbps)
- Under **Recording folder**, use **Choose folder** to save future recordings there. Chrome keeps the folder choice on this device and may ask for access again. If the folder is unavailable when a recording finishes, Chrome opens a save dialog so you can keep the recording. **Use Chrome Downloads** resets the folder choice.

## Local Installation

Open `chrome://extensions` in Chrome 116 or newer, enable **Developer mode**, select **Load unpacked**, and choose the repository root. Reload the extension from the same page after code changes.

## Implementation Details

The Manifest V3 service worker in `background.js` handles popup commands, keyboard shortcuts, and Chrome downloads. It gets a tab stream ID through `chrome.tabCapture` and passes it to `offscreen.html`. The offscreen document keeps recording after the popup closes. `capture-processor.js` collects audio with AudioWorklet and sends it to the encoding workers. The offscreen document saves to the configured folder or asks the service worker to download the file.

### Future Work

- [ ] Ability to cut parts of the audio off before saving
- [ ] Ability to pause and resume captures


