// AudioWorklet che cattura l'uscita master (stereo, float32) per la registrazione WAV.
class RecorderProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.recording = false;
    this.port.onmessage = (e) => {
      if (e.data === 'start') this.recording = true;
      if (e.data === 'stop') {
        this.recording = false;
        this.port.postMessage({ done: true });
      }
    };
  }
  process(inputs) {
    const input = inputs[0];
    if (this.recording && input && input.length) {
      const l = input[0].slice();
      const r = (input[1] || input[0]).slice();
      this.port.postMessage({ l, r }, [l.buffer, r.buffer]);
    }
    return true;
  }
}
registerProcessor('recorder', RecorderProcessor);
