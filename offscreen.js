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
    processor.onprocessorerror = () => this.onError("Audio processing failed.");
    processor.port.onmessage = ({ data }) => {
      if (data.command === "record") {
        this.worker.postMessage(data, data.buffer.map(channel => channel.buffer));
      } else if (data.command === "finish") {
        this.worker.postMessage(data);
        this.disconnectProcessor();
      }
    };

    this.worker.postMessage({ command: "start", bufferSize: CAPTURE_BUFFER_SIZE });
    this.startTime = Date.now();
    this.input.connect(processor);
    // The worklet emits silence. Tab playback is routed independently.
    processor.connect(this.context.destination);
  }

  cancelRecording() {
    this.disconnectProcessor();
    this.worker.terminate();
  }

  finishRecording() {
    return new Promise(resolve => {
      this.resolveFlush = resolve;
      this.processor.port.postMessage("finish");
    });
  }

  disconnectProcessor() {
    if (!this.processor) return;
    this.input.disconnect();
    this.processor.disconnect();
    this.processor.port.close();
    this.processor = null;
    this.resolveFlush?.();
    this.resolveFlush = null;
  }

  initWorker() {
    if (this.worker != null) this.worker.terminate();
    this.onEncoderLoading(this, this.encoding);
    this.worker = new Worker(this.workerDir + WORKER_FILE[this.encoding]);
    this.worker.onerror = event => this.onError(event.message);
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
          _this.onComplete(_this, data.blob);
          break;
        case "error":
          _this.onError(data.message);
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
  onComplete(_recorder, _blob) {}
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
  let saveAs = false;
  try {
    const folder = await getRecordingFolder();
    if (folder) {
      if ((await folder.queryPermission(RECORDING_FOLDER_ACCESS)) !== "granted") {
        throw new Error("Access to the recording folder has expired.");
      }
      const file = await createRecordingFile(folder, name, format);
      await blob.stream().pipeTo(await file.createWritable());
      return;
    }
  } catch (error) {
    console.warn("Could not save to the recording folder.", error);
    saveAs = true;
  }

  const url = URL.createObjectURL(blob);
  try {
    const response = await chrome.runtime.sendMessage({
      target: "background",
      type: "download",
      url,
      filename: `${name}.${format}`,
      saveAs
    });
    if (!response?.ok) {
      throw new Error(response?.error || "The download could not start.");
    }
  } finally {
    URL.revokeObjectURL(url);
  }
}

// Serializing writes prevents two captures from choosing the same filename.
let recordingSaves = Promise.resolve();

const captures = new Map();

function reportCapture(tabId, capture, error) {
  chrome.runtime.sendMessage({
    target: "popup",
    type: "captureStatus",
    tabId,
    capture,
    error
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
    if (audioContext) audioContext.close().catch(console.warn);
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
    let captureError;
    const stop = cancel => {
      if (stopping) return stopping;
      stopping = (async () => {
        try {
          if (cancel) recorder.cancelRecording();
          else await recorder.finishRecording();
        } finally {
          releaseAudio();
          captures.delete(tabId);
          reportCapture(tabId, null, captureError);
        }
      })();
      return stopping;
    };

    recorder.onTimeout = () => stop(false);
    recorder.onComplete = (finishedRecorder, blob) => {
      finishedRecorder.worker.terminate();
      const name = recordingName(finishedRecorder.startTime, tabTitle);
      recordingSaves = recordingSaves
        .then(() => saveRecording(blob, name, options.format))
        .catch(error => {
          console.error("Could not save recording.", error);
          reportCapture(tabId, captures.get(tabId)?.status || null, error.message);
        });
    };
    recorder.onError = error => {
      captureError = error;
      if (captures.get(tabId)?.stop === stop) {
        if (stopping) recorder.cancelRecording();
        else stop(true);
      } else {
        recorder.worker.terminate();
        reportCapture(tabId, captures.get(tabId)?.status || null, error);
      }
    };
    recorder.startRecording();

    const status = {
      startTime: recorder.startTime,
      timeLimit: options.limitRemoved ? null : timeLimit
    };
    captures.set(tabId, { status, stop });
    track.addEventListener("ended", () => {
      if (captures.get(tabId)?.stop === stop) stop(false);
    });
    reportCapture(tabId, status);
    return status;
  } catch (error) {
    recorder?.cancelRecording();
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
      () => sendResponse({ ok: true }),
      error => sendResponse({ ok: false, error: error.message })
    );
    return true;
  }
  sendResponse({ ok: true, capture: captures.get(tabId)?.status || null });
});
