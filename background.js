const extend = function() {
  //helper function to merge objects
  let target = arguments[0],
    sources = [].slice.call(arguments, 1);
  for (let i = 0; i < sources.length; ++i) {
    let src = sources[i];
    for (key in src) {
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
    bufferSize: undefined, // buffer size (use browser default)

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
    if (this.context.createScriptProcessor == null)
      this.context.createScriptProcessor = this.context.createJavaScriptNode;
    this.input = this.context.createGain();
    source.connect(this.input);
    this.buffer = [];
    this.initWorker();
  }

  isRecording() {
    return this.processor != null;
  }

  setEncoding(encoding) {
    if (!this.isRecording() && this.encoding !== encoding) {
      this.encoding = encoding;
      this.initWorker();
    }
  }

  setOptions(options) {
    if (!this.isRecording()) {
      extend(this.options, options);
      this.worker.postMessage({ command: "options", options: this.options });
    }
  }

  startRecording() {
    if (!this.isRecording()) {
      let numChannels = this.numChannels;
      let buffer = this.buffer;
      let worker = this.worker;
      this.processor = this.context.createScriptProcessor(
        this.options.bufferSize,
        this.numChannels,
        this.numChannels
      );
      this.input.connect(this.processor);
      this.processor.connect(this.context.destination);
      this.processor.onaudioprocess = function(event) {
        for (var ch = 0; ch < numChannels; ++ch)
          buffer[ch] = event.inputBuffer.getChannelData(ch);
        worker.postMessage({ command: "record", buffer: buffer });
      };
      this.worker.postMessage({
        command: "start",
        bufferSize: this.processor.bufferSize
      });
      this.startTime = Date.now();
    }
  }

  cancelRecording() {
    if (this.isRecording()) {
      this.input.disconnect();
      this.processor.disconnect();
      delete this.processor;
      this.worker.postMessage({ command: "cancel" });
    }
  }

  finishRecording() {
    if (this.isRecording()) {
      this.input.disconnect();
      this.processor.disconnect();
      delete this.processor;
      this.worker.postMessage({ command: "finish" });
    }
  }

  cancelEncoding() {
    if (this.options.encodeAfterRecord)
      if (!this.isRecording()) {
        this.onEncodingCanceled(this);
        this.initWorker();
      }
  }

  initWorker() {
    if (this.worker != null) this.worker.terminate();
    this.onEncoderLoading(this, this.encoding);
    this.worker = new Worker(this.workerDir + WORKER_FILE[this.encoding]);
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
  onEncodingCanceled(_recorder) {}
  onComplete(_recorder, _blob) {}
}

function recordingName(startTime) {
  const date = new Date(startTime);
  const pad = value => String(value).padStart(2, "0");
  const yearMonth = [date.getFullYear() % 100, date.getMonth() + 1].map(pad);
  const time = [date.getHours(), date.getMinutes(), date.getSeconds()].map(pad);
  return `${yearMonth.join("")}_${time.join("")}`;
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

  const url = window.URL.createObjectURL(blob);
  chrome.downloads.download(
    { url, filename: `${name}.${format}`, conflictAction: "uniquify", saveAs },
    () => {
      window.URL.revokeObjectURL(url);
      if (chrome.runtime.lastError) {
        console.warn(chrome.runtime.lastError.message);
      }
    }
  );
}

// Serializing writes prevents two captures from choosing the same filename.
let recordingSaves = Promise.resolve();

const audioCapture = (timeLimit, muteTab, format, quality, limitRemoved) => {
  chrome.tabCapture.capture({ audio: true }, stream => {
    // sets up stream for capture
    let startTabId; //tab when the capture is started

    chrome.tabs.query({ active: true, currentWindow: true }, tabs => {
      startTabId = tabs[0].id;
    });

    const liveStream = stream;
    const audioCtx = new AudioContext();
    const source = audioCtx.createMediaStreamSource(stream);
    let mediaRecorder = new Recorder(source); //initiates the recorder based on the current stream
    mediaRecorder.setEncoding(format); //sets encoding based on options
    if (limitRemoved) {
      //removes time limit
      mediaRecorder.setOptions({ timeLimit: 10800 });
    } else {
      mediaRecorder.setOptions({ timeLimit: timeLimit / 1000 });
    }
    if (format === "mp3") {
      mediaRecorder.setOptions({ mp3: { bitRate: quality } });
    }
    mediaRecorder.startRecording();

    function onStopCommand(command) {
      //keypress
      if (command === "stopCaptureByShortcut") {
        stopCapture();
      }
    }
    function onStopClick(request) {
      //click on popup
      if (request === "stopCaptureFromPopupButton") {
        stopCapture();
      } else if (request === "cancelCapture") {
        cancelCapture();
      } else if (request.cancelEncodeID) {
        if (request.cancelEncodeID === startTabId && mediaRecorder) {
          mediaRecorder.cancelEncoding();
        }
      }
    }
    chrome.commands.onCommand.addListener(onStopCommand);
    chrome.runtime.onMessage.addListener(onStopClick);

    mediaRecorder.onComplete = (recorder, blob) => {
      const name = recordingName(recorder.startTime);
      recordingSaves = recordingSaves
        .then(() => saveRecording(blob, name, format))
        .catch(error => console.error("Could not save recording.", error));
      mediaRecorder = null;
    };

    const stopCapture = function() {
      let endTabId;
      //check to make sure the current tab is the tab being captured
      chrome.tabs.query({ active: true, currentWindow: true }, tabs => {
        endTabId = tabs[0].id;
        if (mediaRecorder && startTabId === endTabId) {
          mediaRecorder.finishRecording();
          closeStream(endTabId);
        }
      });
    };

    const cancelCapture = function() {
      let endTabId;
      chrome.tabs.query({ active: true, currentWindow: true }, tabs => {
        endTabId = tabs[0].id;
        if (mediaRecorder && startTabId === endTabId) {
          mediaRecorder.cancelRecording();
          closeStream(endTabId);
        }
      });
    };

    //removes the audio context and closes recorder to save memory
    const closeStream = function(endTabId) {
      chrome.commands.onCommand.removeListener(onStopCommand);
      chrome.runtime.onMessage.removeListener(onStopClick);
      mediaRecorder.onTimeout = () => {};
      audioCtx.close();
      liveStream.getAudioTracks()[0].stop();
      sessionStorage.removeItem(endTabId);
      chrome.runtime.sendMessage({ captureStopped: endTabId });
    };

    mediaRecorder.onTimeout = stopCapture;

    if (!muteTab) {
      let audio = new Audio();
      audio.srcObject = liveStream;
      audio.play();
    }
  });
};

//sends reponses to and from the popup menu
chrome.runtime.onMessage.addListener((request, _sender, sendResponse) => {
  if (request.currentTab && sessionStorage.getItem(request.currentTab)) {
    sendResponse(sessionStorage.getItem(request.currentTab));
  } else if (request.currentTab) {
    sendResponse(false);
  } else if (request === "startCaptureFromPopupButton") {
    startCapture();
  }
});

const startCapture = function() {
  chrome.tabs.query({ active: true, currentWindow: true }, tabs => {
    // CODE TO BLOCK CAPTURE ON YOUTUBE, DO NOT REMOVE
    // if(tabs[0].url.toLowerCase().includes("youtube")) {
    //   chrome.tabs.create({url: "error.html"});
    // } else {
    if (!sessionStorage.getItem(tabs[0].id)) {
      sessionStorage.setItem(tabs[0].id, Date.now());
      chrome.storage.sync.get(
        {
          maxTime: 1200000,
          muteTab: false,
          format: "mp3",
          quality: 192,
          limitRemoved: false
        },
        options => {
          let time = options.maxTime;
          if (time > 1200000) {
            time = 1200000;
          }
          audioCapture(
            time,
            options.muteTab,
            options.format,
            options.quality,
            options.limitRemoved
          );
        }
      );
      chrome.runtime.sendMessage({
        captureStarted: tabs[0].id,
        startTime: Date.now()
      });
    }
    // }
  });
};

chrome.commands.onCommand.addListener(command => {
  if (command === "startCaptureByShortcut") {
    startCapture();
  }
});
