document.addEventListener("DOMContentLoaded", () => {
  const folderName = document.getElementById("recordingFolderStatus");
  const folderMessage = document.getElementById("recordingFolderMessage");
  const chooseFolder = document.getElementById("chooseRecordingFolder");
  const restoreFolder = document.getElementById("restoreRecordingFolder");
  const resetFolder = document.getElementById("resetRecordingFolder");
  const canChooseFolder = typeof window.showDirectoryPicker === "function";
  let recordingFolder;
  let folderLoaded = false;
  let needsAccess = false;

  async function updateFolder(action, failureMessage) {
    chooseFolder.disabled = true;
    restoreFolder.disabled = true;
    resetFolder.disabled = true;
    try {
      recordingFolder = await action();
      folderLoaded = true;
      folderName.textContent = recordingFolder ? recordingFolder.name : "Chrome Downloads";
      folderMessage.textContent = "";
      needsAccess = false;

      if (recordingFolder) {
        const permission = await recordingFolder.queryPermission(RECORDING_FOLDER_ACCESS)
          .catch(() => "unknown");
        if (permission !== "granted") {
          needsAccess = true;
          folderMessage.textContent = "Restore write access to save to this folder.";
        }
      } else if (!canChooseFolder) {
        folderMessage.textContent = "Folder selection is unavailable in this browser.";
      }
    } catch (error) {
      if (error.name !== "AbortError") {
        if (!folderLoaded) folderName.textContent = "Folder unavailable";
        folderMessage.textContent = failureMessage;
        console.warn(error);
      }
    } finally {
      chooseFolder.disabled = !canChooseFolder;
      restoreFolder.hidden = !needsAccess;
      restoreFolder.disabled = !needsAccess;
      resetFolder.hidden = !recordingFolder;
      resetFolder.disabled = !recordingFolder;
    }
  }

  chooseFolder.onclick = () => updateFolder(async () => {
    const folder = await window.showDirectoryPicker({
      ...RECORDING_FOLDER_ACCESS,
      id: "audio-capture-recordings",
      startIn: recordingFolder || "downloads"
    });
    await setRecordingFolder(folder);
    return folder;
  }, "Could not update the recording folder.");

  restoreFolder.onclick = () => updateFolder(async () => {
    await recordingFolder.requestPermission(RECORDING_FOLDER_ACCESS);
    return recordingFolder;
  }, "Could not restore access. Choose the folder again to grant access.");

  resetFolder.onclick = () => updateFolder(async () => {
    await setRecordingFolder(null);
  }, "Could not reset the recording folder.");

  updateFolder(getRecordingFolder, "Could not load the recording folder.");

  const form = document.getElementById("settingsForm");
  const mute = document.getElementById("mute");
  const maxTime = document.getElementById("maxTime");
  const limitRemoved = document.getElementById("removeLimit");
  const durationWarning = document.getElementById("durationWarning");
  const format = form.elements.namedItem("format");
  const quality = document.getElementById("quality");
  const qualityRow = document.getElementById("qualityLi");
  const save = document.getElementById("save");
  const status = document.getElementById("status");

  function setStatus(message, error = false) {
    status.textContent = message;
    status.toggleAttribute("data-error", error);
  }

  function updateCaptureControls() {
    maxTime.disabled = limitRemoved.checked;
    durationWarning.hidden = !limitRemoved.checked;
    qualityRow.hidden = format.value !== "mp3";
  }

  function durationInMinutes(value) {
    return Number.isFinite(value) ? Math.max(1, Math.min(20, value)) : 20;
  }

  form.addEventListener("input", () => {
    setStatus("");
    updateCaptureControls();
  });

  maxTime.onchange = () => {
    maxTime.value = durationInMinutes(maxTime.valueAsNumber);
  };

  form.onsubmit = async event => {
    event.preventDefault();
    if (save.disabled) return;
    save.disabled = true;
    try {
      await chrome.storage.sync.set({
        muteTab: mute.checked,
        maxTime: durationInMinutes(maxTime.valueAsNumber) * 60000,
        format: format.value,
        quality: quality.value,
        limitRemoved: limitRemoved.checked
      });
      setStatus("Settings saved.");
    } catch (error) {
      setStatus("Could not save settings.", true);
      console.warn(error);
    } finally {
      save.disabled = false;
    }
  };

  chrome.storage.sync.get({
    muteTab: false,
    maxTime: 1200000,
    format: "mp3",
    quality: 192,
    limitRemoved: false
  }).then(settings => {
    mute.checked = settings.muteTab;
    maxTime.value = durationInMinutes(settings.maxTime / 60000);
    limitRemoved.checked = settings.limitRemoved;
    format.value = settings.format === "wav" ? "wav" : "mp3";
    quality.value = String(settings.quality);
    if (!quality.value) quality.value = "192";
    updateCaptureControls();
    save.disabled = false;
  }).catch(error => {
    setStatus("Could not load settings.", true);
    console.warn(error);
  });
});
