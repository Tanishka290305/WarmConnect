class WarmConnectPcm extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buffer = new DataView(new ArrayBuffer(sampleRate / 5));
    this.position = 0;
    this.finished = false;
    this.port.onmessage = () => {
      this.finished = true;
      this.flush();
      this.port.postMessage({done: true});
    };
  }

  flush() {
    if (!this.position) return;
    const data = this.buffer.buffer.slice(0, this.position);
    this.port.postMessage({data}, [data]);
    this.position = 0;
  }

  process(inputs) {
    const channel = inputs[0]?.[0];
    if (this.finished || !channel) return true;
    for (const value of channel) {
      const sample = Math.max(-1, Math.min(1, value));
      this.buffer.setInt16(this.position, sample * (sample < 0 ? 32768 : 32767), true);
      this.position += 2;
      if (this.position === this.buffer.byteLength) this.flush();
    }
    return true;
  }
}

registerProcessor('warmconnect-pcm', WarmConnectPcm);
