const OFFSCREEN_URL = chrome.runtime.getURL("offscreen.html");
const startingTabs = new Set();
let creatingOffscreen;

async function getOffscreenContext() {
  const contexts = await chrome.runtime.getContexts({
    contextTypes: ["OFFSCREEN_DOCUMENT"],
    documentUrls: [OFFSCREEN_URL]
  });
  return contexts[0];
}

async function ensureOffscreen() {
  if (await getOffscreenContext()) return;
  if (!creatingOffscreen) {
    creatingOffscreen = chrome.offscreen.createDocument({
      url: "offscreen.html",
      reasons: ["USER_MEDIA", "BLOBS"],
      justification: "Capture tab audio, encode recordings, and save them to disk."
    }).finally(() => {
      creatingOffscreen = undefined;
    });
  }
  await creatingOffscreen;
}

async function captureCommand(type, tabId) {
  if (!Number.isInteger(tabId) || tabId < 0) {
    throw new Error("No browser tab is available to capture.");
  }

  if (type !== "start") {
    if (!await getOffscreenContext()) return { ok: true };
    return chrome.runtime.sendMessage({ target: "offscreen", type, tabId });
  }

  if (startingTabs.has(tabId)) return { ok: true };
  startingTabs.add(tabId);
  try {
    await ensureOffscreen();
    const [tab, options] = await Promise.all([
      chrome.tabs.get(tabId),
      chrome.storage.sync.get({
        maxTime: 1200000,
        muteTab: false,
        format: "mp3",
        quality: 192,
        limitRemoved: false
      })
    ]);
    const streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: tabId });
    return await chrome.runtime.sendMessage({
      target: "offscreen", type, tabId, tabTitle: tab.title, streamId, options
    });
  } finally {
    startingTabs.delete(tabId);
  }
}

function sendCommandResult(result, sendResponse) {
  result.then(sendResponse, error => {
    sendResponse({ ok: false, error: error.message });
  });
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.target !== "background") return;

  if (message.type === "download") {
    if (sender.url !== OFFSCREEN_URL) return;
    const { url, filename, saveAs } = message;
    sendCommandResult(
      chrome.downloads.download({
        url, filename, saveAs, conflictAction: "uniquify"
      }).then(() => ({ ok: true })),
      sendResponse
    );
    return true;
  }

  if (["start", "stop", "cancel", "status"].includes(message.type)) {
    sendCommandResult(captureCommand(message.type, message.tabId), sendResponse);
    return true;
  }
});

chrome.commands.onCommand.addListener(async (command, tab) => {
  // Keep the existing command ID so Chrome retains the assigned shortcut.
  if (command !== "startCaptureByShortcut") return;

  try {
    const activeTab = tab || (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0];
    const tabId = activeTab?.id;
    const status = await captureCommand("status", tabId);
    if (!status?.ok) throw new Error(status?.error || "Could not check capture status.");

    const response = await captureCommand(status.capture ? "stop" : "start", tabId);
    if (!response?.ok) throw new Error(response?.error || "Capture command failed.");
  } catch (error) {
    console.warn("Capture command failed.", error);
  }
});
