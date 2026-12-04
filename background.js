const OFFSCREEN_URL = chrome.runtime.getURL("offscreen.html");
const SAVED_BADGE_DURATION = 5000;
const startingTabs = new Set();
const badgeTimers = new Map();
let creatingOffscreen;

const savedRecordingKey = tabId => `savedRecording:${tabId}`;

function clearBadgeTimer(tabId) {
  clearTimeout(badgeTimers.get(tabId));
  badgeTimers.delete(tabId);
}

async function updateCaptureBadge(tabId, state, saved) {
  clearBadgeTimer(tabId);
  if (state === "recording") {
    await Promise.all([
      chrome.storage.session.remove(savedRecordingKey(tabId)),
      chrome.action.setBadgeBackgroundColor({ tabId, color: "#be2430" }),
      chrome.action.setBadgeText({ tabId, text: "●" })
    ]);
  } else if (state === "saved") {
    await chrome.action.setBadgeBackgroundColor({ tabId, color: "#167248" });
    await chrome.action.setBadgeText({ tabId, text: "✓" });
    await chrome.storage.session.set({ [savedRecordingKey(tabId)]: saved });
    badgeTimers.set(tabId, setTimeout(() => {
      badgeTimers.delete(tabId);
      chrome.action.setBadgeText({ tabId, text: "" }).catch(console.warn);
    }, SAVED_BADGE_DURATION));
  } else {
    await chrome.action.setBadgeText({ tabId, text: "" });
  }
  return { ok: true };
}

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
    const response = await getOffscreenContext()
      ? await chrome.runtime.sendMessage({ target: "offscreen", type, tabId })
      : { ok: true };
    if (type !== "status" || !response?.ok || response.capture) return response;
    const key = savedRecordingKey(tabId);
    const saved = await chrome.storage.session.get(key);
    return { ...response, saved: saved[key] };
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

  if (message.type === "captureBadge") {
    if (sender.url !== OFFSCREEN_URL) return;
    sendCommandResult(updateCaptureBadge(message.tabId, message.state, message.saved), sendResponse);
    return true;
  }

  if (message.type === "download" || message.type === "downloadStatus") {
    if (sender.url !== OFFSCREEN_URL) return;
    if (message.type === "downloadStatus") {
      sendCommandResult(chrome.downloads.search({ id: message.id }).then(([item]) => {
        if (!item) throw new Error("Chrome could not find the recording download.");
        const path = item.filename.split(/[\\/]/);
        const filename = path.pop();
        const folder = path.at(-1) || "Chrome Downloads";
        return { ok: true, state: item.state, filename, folder };
      }), sendResponse);
    } else {
      sendCommandResult(chrome.downloads.download({
        url: message.url, filename: message.filename, saveAs: false, conflictAction: "uniquify"
      }).then(id => ({ ok: true, id })), sendResponse);
    }
    return true;
  }

  if (["start", "stop", "cancel", "status"].includes(message.type)) {
    sendCommandResult(captureCommand(message.type, message.tabId), sendResponse);
    return true;
  }
});

chrome.tabs.onRemoved.addListener(tabId => {
  clearBadgeTimer(tabId);
  chrome.storage.session.remove(savedRecordingKey(tabId)).catch(console.warn);
});

chrome.commands.onCommand.addListener(async (command, tab) => {
  // Keep the existing command ID so Chrome retains the assigned shortcut.
  if (command !== "startCaptureByShortcut" && command !== "cancelCaptureByShortcut") return;

  try {
    const activeTab = tab || (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0];
    const tabId = activeTab?.id;
    let type = "cancel";
    if (command === "startCaptureByShortcut") {
      const status = await captureCommand("status", tabId);
      if (!status?.ok) throw new Error(status?.error || "Could not check capture status.");
      type = status.capture ? "stop" : "start";
    }

    const response = await captureCommand(type, tabId);
    if (!response?.ok) throw new Error(response?.error || "Capture command failed.");
  } catch (error) {
    console.warn("Capture command failed.", error);
  }
});
