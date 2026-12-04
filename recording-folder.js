const RECORDING_FOLDER_KEY = "folder";
const RECORDING_FOLDER_ACCESS = { mode: "readwrite" };

async function recordingFolderRequest(mode, run) {
  const database = await new Promise((resolve, reject) => {
    const request = indexedDB.open("recording-folder", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("settings");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

  try {
    return await new Promise((resolve, reject) => {
      const transaction = database.transaction("settings", mode);
      const request = run(transaction.objectStore("settings"));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    database.close();
  }
}

function getRecordingFolder() {
  return recordingFolderRequest("readonly", store =>
    store.get(RECORDING_FOLDER_KEY)
  );
}

function setRecordingFolder(folder) {
  return recordingFolderRequest("readwrite", store =>
    folder
      ? store.put(folder, RECORDING_FOLDER_KEY)
      : store.delete(RECORDING_FOLDER_KEY)
  );
}
