document.addEventListener("DOMContentLoaded", async () => {
  const status = document.getElementById("status");
  const feedback = document.getElementById("feedback");
  const timeRemaining = document.getElementById("timeRem");
  const startButton = document.getElementById("start");
  const startLabel = document.getElementById("startLabel");
  const finishButton = document.getElementById("finish");
  const cancelButton = document.getElementById("cancel");
  const helpButton = document.getElementById("help");
  const helpPanel = document.getElementById("helpPanel");
  const captureButtons = [startButton, finishButton, cancelButton];
  let timer;
  let capture;
  let pending;

  function render(nextCapture, error) {
    capture = nextCapture;
    clearInterval(timer);
    startButton.hidden = Boolean(capture);
    finishButton.hidden = !capture;
    cancelButton.hidden = !capture;
    for (const button of captureButtons) button.disabled = Boolean(pending);
    startLabel.textContent = pending === "start" ? "Starting capture…" : "Start Capture";
    feedback.hidden = !capture && !error;
    feedback.toggleAttribute("data-error", Boolean(error));
    status.textContent = error || (capture ? "Tab is currently being captured" : "");
    timeRemaining.textContent = "";
    if (!capture) return;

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
  }).catch(console.warn);

  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab) throw new Error("No browser tab is available to capture.");

    async function sendCommand(type) {
      const response = await chrome.runtime.sendMessage({
        target: "background", type, tabId: tab.id
      });
      if (!response?.ok) throw new Error(response?.error || "Capture command failed.");
      return response.capture;
    }

    let receivedStatus = false;
    chrome.runtime.onMessage.addListener(message => {
      if (message?.target === "popup" && message.type === "captureStatus" && message.tabId === tab.id) {
        receivedStatus = true;
        render(message.capture, message.error);
      }
    });

    const run = async type => {
      if (pending) return;
      pending = type;
      render(capture);
      let error;
      try {
        capture = await sendCommand(type);
        if (type !== "start") window.close();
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
    if (!receivedStatus) render(initialCapture);
  } catch (error) {
    status.textContent = error.message;
    feedback.hidden = false;
    feedback.setAttribute("data-error", "");
  }
});
