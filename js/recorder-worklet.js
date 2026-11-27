// AudioWorklet di registrazione. Riceve {cmd:'start'|'stop', frame} e registra esattamente
// i campioni nell'intervallo [start, stop): più registratori avviati con lo stesso frame
// producono tracce allineate al campione.
class RecorderProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.start = -1;
    this.stop = Infinity;
    this.port.onmessage = (e) => {
      const d = e.data;
      if (d.cmd === 'start') { this.start = d.frame; this.stop = Infinity; }
      if (d.cmd === 'stop') this.stop = d.frame;
    };
  }
  process(inputs) {
    if (this.start < 0) return true;
    const f0 = currentFrame;
    const n = 128;
    if (f0 + n <= this.start) return true;
    if (f0 >= this.stop) {
      this.start = -1;
      this.port.postMessage({ done: true });
      return true;
    }
    const a = Math.max(0, this.start - f0);
    const b = Math.min(n, this.stop - f0);
    const input = inputs[0] || [];
    const pick = (ch) => (ch ? ch.slice(a, b) : new Float32Array(b - a));
    const l = pick(input[0]);
    const r = input[1] ? pick(input[1]) : l.slice();
    this.port.postMessage({ l, r }, [l.buffer, r.buffer]);
    return true;
  }
}
registerProcessor('recorder', RecorderProcessor);
