document.addEventListener("DOMContentLoaded", async () => {
  const status = document.getElementById("status");
  const feedback = document.getElementById("feedback");
  const timeRemaining = document.getElementById("timeRem");
  const startButton = document.getElementById("start");
  const startLabel = document.getElementById("startLabel");
  const finishButton = document.getElementById("finish");
  const finishLabel = document.getElementById("finishLabel");
  const cancelButton = document.getElementById("cancel");
  const helpButton = document.getElementById("help");
  const helpPanel = document.getElementById("helpPanel");
  const saveConfirmation = document.getElementById("saveConfirmation");
  const savedFolder = document.getElementById("savedFolder");
  const savedFilename = document.getElementById("savedFilename");
  const captureButtons = [startButton, finishButton, cancelButton];
  let timer;
  let capture;
  let saved;
  let pending;

  function render(nextCapture, error) {
    capture = nextCapture;
    clearInterval(timer);
    const saving = capture?.saving;
    const saveError = capture?.saveError;
    const message = saveError || error;
    saveConfirmation.hidden = Boolean(!saved || capture || message || pending);
    if (!saveConfirmation.hidden) {
      savedFolder.textContent = `Saved to ${saved.folder}`;
      savedFilename.textContent = saved.filename;
    }
    startButton.hidden = Boolean(capture);
    finishButton.hidden = !capture;
    cancelButton.hidden = !capture;
    for (const button of captureButtons) button.disabled = Boolean(pending || saving);
    startLabel.textContent = pending === "start" ? "Starting capture…" : "Start Capture";
    finishLabel.textContent = saveError ? "Retry Save" : "Finish Capture";
    cancelButton.textContent = saveError ? "Discard" : "Cancel";
    feedback.hidden = !capture && !message;
    feedback.toggleAttribute("data-error", Boolean(message));
    const captureStatus = saving ? "Saving recording…" : "Tab is currently being captured";
    status.textContent = message || (capture ? captureStatus : "");
    timeRemaining.textContent = "";
    if (!capture || saving || saveError) return;

    const updateTime = () => {
      const elapsed = Date.now() - capture.startTime;
      const limited = capture.timeLimit !== null;
      const seconds = Math.max(0, Math.floor((limited ? capture.timeLimit - elapsed : elapsed) / 1000));
      const minutes = String(Math.floor(seconds / 60)).padStart(2, "0");
      const remainder = String(seconds % 60).padStart(2, "0");
      timeRemaining.textContent = `${minutes}:${remainder}${limited ? " remaining" : ""}`;
    };
    updateTime();
    timer = setInterval(updateTime, 1000);
  }

  helpButton.onclick = () => {
    helpPanel.hidden = !helpPanel.hidden;
    helpButton.setAttribute("aria-expanded", String(!helpPanel.hidden));
  };

  document.getElementById("options").onclick = () =>
    chrome.runtime.openOptionsPage().catch(error => render(capture, error.message));

  document.getElementById("downloads").onclick = () =>
    chrome.tabs.create({ url: "chrome://downloads/" })
      .catch(error => render(capture, error.message));

  chrome.commands.getAll().then(commands => {
    const command = commands.find(({ name }) => name === "startCaptureByShortcut");
    const label = document.getElementById("captureShortcut");
    label.textContent = command?.shortcut
      ? `${command.shortcut} to start or finish recording`
      : "Set a recording shortcut at chrome://extensions/shortcuts";
    const cancel = commands.find(({ name }) => name === "cancelCaptureByShortcut");
    if (cancel?.shortcut) {
      const cancelLabel = document.getElementById("cancelShortcut");
      cancelLabel.textContent = `${cancel.shortcut} to discard the recording`;
      cancelLabel.hidden = false;
    }
  }).catch(console.warn);

  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab) throw new Error("No browser tab is available to capture.");

    async function sendCommand(type) {
      const response = await chrome.runtime.sendMessage({
        target: "background", type, tabId: tab.id
      });
      if (!response?.ok) {
        if (response && "capture" in response) capture = response.capture;
        throw new Error(response?.error || "Capture command failed.");
      }
      return response;
    }

    let receivedStatus = false;
    chrome.runtime.onMessage.addListener(message => {
      if (message?.target === "popup" && message.type === "captureStatus" && message.tabId === tab.id) {
        receivedStatus = true;
        saved = message.saved;
        render(message.capture, message.error);
      }
    });

    const run = async type => {
      if (pending) return;
      pending = type;
      render(capture);
      let error;
      try {
        const response = await sendCommand(type);
        capture = response.capture;
        saved = response.saved;
        if (type === "cancel") window.close();
      } catch (failure) {
        error = failure.message;
      } finally {
        pending = null;
        render(capture, error);
      }
    };

    startButton.onclick = () => run("start");
    finishButton.onclick = () => run("stop");
    cancelButton.onclick = () => run("cancel");

    const initialCapture = await sendCommand("status");
    if (!receivedStatus) {
      saved = initialCapture.saved;
      render(initialCapture.capture);
    }
  } catch (error) {
    status.textContent = error.message;
    feedback.hidden = false;
    feedback.setAttribute("data-error", "");
  }
});
