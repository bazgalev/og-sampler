const extend = function() {
  //helper function to merge objects
  let target = arguments[0],
    sources = [].slice.call(arguments, 1);
  for (let i = 0; i < sources.length; ++i) {
    let src = sources[i];
    for (const key in src) {
      let val = src[key];
      target[key] =
        typeof val === "object"
          ? extend(typeof target[key] === "object" ? target[key] : {}, val)
          : val;
    }
  }
  return target;
};

const WORKER_FILE = {
  wav: "WavWorker.js",
  mp3: "Mp3Worker.js"
};
const CAPTURE_BUFFER_SIZE = 4096;
const CAPTURE_FLUSH_TIMEOUT = 1000;

// default configs
const CONFIGS = {
  workerDir: "/workers/", // worker scripts dir (end with /)
  numChannels: 2, // number of channels
  encoding: "mp3", // encoding (can be changed at runtime)

  // runtime options
  options: {
    timeLimit: 1200, // recording time limit (sec)
    encodeAfterRecord: true, // process encoding after recording
    progressInterval: 1000, // encoding progress report interval (millisec)

    // encoding-specific options
    wav: {
      mimeType: "audio/wav"
    },
    mp3: {
      mimeType: "audio/mpeg",
      bitRate: 192 // (CBR only): bit rate = [64 .. 320]
    }
  }
};

class Recorder {
  constructor(source, configs) {
    //creates audio context from the source and connects it to the worker
    extend(this, CONFIGS, configs || {});
    this.context = source.context;
    this.input = this.context.createGain();
    source.connect(this.input);
    this.initWorker();
  }

  startRecording() {
    const numChannels = this.numChannels;
    const processor = new AudioWorkletNode(this.context, "capture-processor", {
      channelCount: numChannels,
      channelCountMode: "explicit",
      processorOptions: { bufferSize: CAPTURE_BUFFER_SIZE, numChannels }
    });
    this.processor = processor;
    processor.onprocessorerror = () => {
      if (this.finishResult) this.finishInput();
      else this.onError("Audio processing failed.");
    };
    processor.port.onmessage = ({ data }) => {
      if (data.command === "record") {
        this.worker.postMessage(data, data.buffer.map(channel => channel.buffer));
      } else if (data.command === "finish") {
        this.finishInput();
      }
    };

    this.worker.postMessage({ command: "start", bufferSize: CAPTURE_BUFFER_SIZE });
    this.startTime = Date.now();
    this.input.connect(processor);
    // The worklet emits silence. Tab playback is routed independently.
    processor.connect(this.context.destination);
  }

  dispose() {
    this.disconnectProcessor();
    this.worker.terminate();
    this.finishResult = null;
  }

  finishRecording() {
    return new Promise((resolve, reject) => {
      this.finishResult = { resolve, reject };
      this.input.disconnect();
      // Keep the audio already received if the worklet stops responding.
      this.flushTimer = setTimeout(() => this.finishInput(), CAPTURE_FLUSH_TIMEOUT);
      this.processor.port.postMessage("finish");
    });
  }

  finishInput() {
    if (!this.processor) return;
    this.disconnectProcessor();
    this.worker.postMessage({ command: "finish" });
    this.onInputFinished();
  }

  disconnectProcessor() {
    clearTimeout(this.flushTimer);
    if (!this.processor) return;
    this.input.disconnect();
    this.processor.disconnect();
    this.processor.port.close();
    this.processor = null;
  }

  reportEncoderError(message) {
    if (this.finishResult) this.finishResult.reject(new Error(message));
    else this.onError(message);
  }

  initWorker() {
    if (this.worker != null) this.worker.terminate();
    this.onEncoderLoading(this, this.encoding);
    this.worker = new Worker(this.workerDir + WORKER_FILE[this.encoding]);
    this.worker.onerror = event => this.reportEncoderError(event.message);
    let _this = this;
    this.worker.onmessage = function(event) {
      let data = event.data;
      switch (data.command) {
        case "loaded":
          _this.onEncoderLoaded(_this, _this.encoding);
          break;
        case "timeout":
          _this.onTimeout(_this);
          break;
        case "progress":
          _this.onEncodingProgress(_this, data.progress);
          break;
        case "complete":
          _this.finishResult?.resolve(data.blob);
          break;
        case "error":
          _this.reportEncoderError(data.message);
      }
    };
    this.worker.postMessage({
      command: "init",
      config: {
        sampleRate: this.context.sampleRate,
        numChannels: this.numChannels
      },
      options: this.options
    });
  }

  onEncoderLoading(_recorder, _encoding) {}
  onEncoderLoaded(_recorder, _encoding) {}
  onTimeout(_recorder) {}
  onEncodingProgress(_recorder, _progress) {}
  onInputFinished() {}
  onError(_message) {}
}

function recordingName(startTime, tabTitle = "") {
  const cleanTitle = tabTitle
    .replace(/[<>:"/\\|?*%\x00-\x1f\x7f]+/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^[. ]+|[. ]+$/g, "");
  // Leave room for the timestamp, extension, and collision suffix on disk.
  const title = Array.from(cleanTitle).slice(0, 55).join("").trimEnd() || "Recording";
  const safeTitle = /^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]) *\./i.test(title)
    ? `_${title}`
    : title;
  const date = new Date(startTime);
  const pad = value => String(value).padStart(2, "0");
  const monthDay = [date.getMonth() + 1, date.getDate()].map(pad);
  const time = [date.getHours(), date.getMinutes(), date.getSeconds()].map(pad);
  return `${safeTitle} - ${monthDay.join("")}_${time.join("")}`;
}

async function createRecordingFile(folder, name, format) {
  for (let index = 1; ; index++) {
    const suffix = index === 1 ? "" : ` (${index})`;
    const filename = `${name}${suffix}.${format}`;
    try {
      await folder.getFileHandle(filename);
    } catch (error) {
      if (error.name === "NotFoundError") {
        return folder.getFileHandle(filename, { create: true });
      }
      if (error.name !== "TypeMismatchError") {
        throw error;
      }
    }
  }
}

async function saveRecording(blob, name, format) {
  const folder = await getRecordingFolder();
  if (folder) {
    // Serialize filename selection and writes so simultaneous captures cannot collide.
    const save = folderSaves.then(async () => {
      const permission = await folder.queryPermission(RECORDING_FOLDER_ACCESS).catch(() => "unknown");
      if (permission !== "granted") {
        throw new Error(`Restore access to “${folder.name}” in Settings, then retry.`);
      }
      try {
        const file = await createRecordingFile(folder, name, format);
        await blob.stream().pipeTo(await file.createWritable());
        return { filename: file.name, folder: folder.name };
      } catch (error) {
        throw new Error(`Could not write to “${folder.name}”. Check the folder in Settings, then retry.`, { cause: error });
      }
    });
    folderSaves = save.catch(() => {});
    return save;
  }

  const url = URL.createObjectURL(blob);
  try {
    const response = await chrome.runtime.sendMessage({
      target: "background",
      type: "download",
      url,
      filename: `${name}.${format}`
    });
    if (!response?.ok) {
      throw new Error(response?.error || "The download could not start.");
    }

    for (;;) {
      const result = await chrome.runtime.sendMessage({
        target: "background",
        type: "downloadStatus",
        id: response.id
      });
      if (!result?.ok) throw new Error(result?.error || "The download could not be checked.");
      if (result.state === "complete") {
        return { filename: result.filename || `${name}.${format}`, folder: result.folder };
      }
      if (result.state === "interrupted") {
        throw new Error("Chrome interrupted the download. Retry to save the recording.");
      }
      await new Promise(resolve => setTimeout(resolve, 500));
    }
  } finally {
    URL.revokeObjectURL(url);
  }
}

let folderSaves = Promise.resolve();

const captures = new Map();

function setCaptureBadge(tabId, state, saved) {
  return chrome.runtime.sendMessage({ target: "background", type: "captureBadge", tabId, state, saved })
    .catch(console.warn);
}

function reportCapture(tabId, capture, details = {}) {
  chrome.runtime.sendMessage({
    target: "popup",
    type: "captureStatus",
    tabId,
    capture,
    ...details
  }).catch(() => {});
}

async function startCapture({ tabId, tabTitle, streamId, options }) {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      mandatory: {
        chromeMediaSource: "tab",
        chromeMediaSourceId: streamId
      }
    },
    video: false
  });

  let audioContext;
  let recorder;
  const releaseAudio = () => {
    for (const track of stream.getTracks()) track.stop();
    if (audioContext) {
      audioContext.close().catch(console.warn);
      audioContext = null;
    }
  };

  try {
    audioContext = new AudioContext();
    const source = audioContext.createMediaStreamSource(stream);
    if (!options.muteTab) source.connect(audioContext.destination);
    await audioContext.audioWorklet.addModule("capture-processor.js");

    const [track] = stream.getAudioTracks();
    if (track.readyState === "ended") throw new Error("The tab audio stream ended.");

    const timeLimit = options.limitRemoved ? 10800000 : Math.min(options.maxTime, 1200000);
    recorder = new Recorder(source, {
      encoding: options.format,
      options: { timeLimit: timeLimit / 1000, mp3: { bitRate: options.quality } }
    });

    let stopping;
    let blob;
    recorder.onInputFinished = releaseAudio;
    recorder.onError = error => {
      recorder.dispose();
      releaseAudio();
      captures.delete(tabId);
      setCaptureBadge(tabId, "idle");
      reportCapture(tabId, null, { error });
    };
    recorder.startRecording();

    const status = {
      startTime: recorder.startTime,
      timeLimit: options.limitRemoved ? null : timeLimit
    };
    const name = recordingName(recorder.startTime, tabTitle);

    const stop = cancel => {
      if (stopping) return stopping;
      if (cancel) {
        recorder.dispose();
        releaseAudio();
        captures.delete(tabId);
        blob = null;
        setCaptureBadge(tabId, "idle");
        reportCapture(tabId, null);
        return Promise.resolve();
      }

      status.saving = true;
      delete status.saveError;
      setCaptureBadge(tabId, "idle");
      reportCapture(tabId, status);

      stopping = (async () => {
        try {
          if (!blob) {
            try {
              blob = await recorder.finishRecording();
            } finally {
              recorder.dispose();
              releaseAudio();
            }
          }
          const saved = await saveRecording(blob, name, options.format);
          await setCaptureBadge(tabId, "saved", saved);
          captures.delete(tabId);
          blob = null;
          reportCapture(tabId, null, { saved });
          return saved;
        } catch (error) {
          status.saving = false;
          status.saveError = error.message;
          if (!blob) captures.delete(tabId);
          reportCapture(tabId, blob ? status : null, { error: error.message });
          console.warn("Could not finish recording.", error);
          throw error;
        } finally {
          stopping = null;
        }
      })();
      return stopping;
    };

    captures.set(tabId, { status, stop });
    const finish = () => stop(false).catch(() => {});
    recorder.onTimeout = finish;
    track.addEventListener("ended", () => {
      if (captures.get(tabId)?.stop === stop) finish();
    });
    await setCaptureBadge(tabId, "recording");
    reportCapture(tabId, status);
    return status;
  } catch (error) {
    recorder?.dispose();
    releaseAudio();
    throw error;
  }
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.target !== "offscreen") return;

  const { tabId, type } = message;
  const capture = captures.get(tabId);
  if (type === "start" && !capture) {
    startCapture(message).then(
      status => sendResponse({ ok: true, capture: status }),
      error => sendResponse({ ok: false, error: error.message })
    );
    return true;
  }

  if (capture && (type === "stop" || type === "cancel")) {
    capture.stop(type === "cancel").then(
      saved => sendResponse({ ok: true, saved }),
      error => sendResponse({
        ok: false, error: error.message, capture: captures.get(tabId)?.status || null
      })
    );
    return true;
  }
  sendResponse({ ok: true, capture: captures.get(tabId)?.status || null });
});
