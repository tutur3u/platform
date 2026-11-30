// The browser requests a 16 kHz context; the controller verifies it before use.
class MeetAudioProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.samples = new Float32Array(16000 * 10);
    this.offset = 0;
    this.expiresFrame = this.deadline(options?.processorOptions?.expiresFrame);
    this.port.onmessage = ({ data }) => {
      if (data === 'discard') {
        this.expiresFrame = currentFrame;
        this.offset = 0;
      } else if (Number.isFinite(data?.expiresFrame)) {
        if (currentFrame >= this.expiresFrame) this.offset = 0;
        this.expiresFrame = this.deadline(data.expiresFrame);
      } else if (data === 'flush') {
        this.flush();
        this.port.postMessage({ flushed: true });
      }
    };
  }
  deadline(expiresFrame) {
    return Math.min(
      currentFrame + 8 * sampleRate,
      expiresFrame ?? currentFrame
    );
  }
  flush() {
    if (currentFrame >= this.expiresFrame) this.offset = 0;
    if (this.offset) {
      const samples = this.samples.slice(0, this.offset);
      this.port.postMessage({ samples }, [samples.buffer]);
      this.offset = 0;
    }
  }
  process(inputs, outputs) {
    if (currentFrame >= this.expiresFrame) {
      this.offset = 0;
      return true;
    }
    const input = inputs[0]?.[0];
    const length = input?.length ?? outputs[0]?.[0]?.length ?? 128;
    const permitted = Math.min(length, this.expiresFrame - currentFrame);
    for (let index = 0; index < permitted; index++) {
      this.samples[this.offset++] = input?.[index] ?? 0;
      if (this.offset === this.samples.length) this.flush();
    }
    if (permitted < length) this.offset = 0;
    return true;
  }
}
registerProcessor('meet-audio', MeetAudioProcessor);
