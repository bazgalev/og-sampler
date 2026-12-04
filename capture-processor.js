class CaptureProcessor extends AudioWorkletProcessor {
  constructor({ processorOptions: { bufferSize, numChannels } }) {
    super();
    this.bufferSize = bufferSize;
    this.numChannels = numChannels;
    this.frames = 0;
    this.allocateBuffer();
    this.port.onmessage = ({ data }) => {
      if (data !== "finish") return;
      if (this.frames > 0) this.sendBuffer();
      this.buffer = null;
      this.port.postMessage({ command: "finish" });
    };
  }

  allocateBuffer() {
    this.buffer = Array.from({ length: this.numChannels }, () =>
      new Float32Array(this.bufferSize)
    );
  }

  sendBuffer() {
    const buffer = this.buffer.map(channel => channel.subarray(0, this.frames));
    this.port.postMessage({ command: "record", buffer }, buffer.map(channel => channel.buffer));
    this.frames = 0;
  }

  process([input]) {
    if (!this.buffer) return false;
    if (!input.length) return true;

    const frameCount = input[0].length;
    let offset = 0;
    while (offset < frameCount) {
      const count = Math.min(frameCount - offset, this.bufferSize - this.frames);
      for (let channel = 0; channel < this.numChannels; channel++) {
        this.buffer[channel].set(input[channel].subarray(offset, offset + count), this.frames);
      }
      offset += count;
      this.frames += count;
      if (this.frames === this.bufferSize) {
        this.sendBuffer();
        this.allocateBuffer();
      }
    }
    return true;
  }
}

registerProcessor("capture-processor", CaptureProcessor);
