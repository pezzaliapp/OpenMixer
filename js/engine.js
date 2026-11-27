// Motore audio: bus master, compressore, limiter, riverbero (FX), misuratori, registratore.

export const dbToGain = (db) => (db === -Infinity || db <= -90 ? 0 : Math.pow(10, db / 20));
export const gainToDb = (g) => (g <= 0.000001 ? -Infinity : 20 * Math.log10(g));

function buildImpulse(ctx, seconds = 2.4, decay = 3) {
  const len = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const d = buf.getChannelData(c);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
  }
  return buf;
}

function softClipCurve(ceiling) {
  const n = 4096, curve = new Float32Array(n), knee = 0.75 * ceiling;
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1; // il WaveShaper mappa la curva su -1..+1
    const a = Math.abs(x);
    const y = a <= knee ? a : knee + (ceiling - knee) * Math.tanh((a - knee) / (ceiling - knee));
    curve[i] = Math.sign(x) * y;
  }
  return curve;
}

export class Engine {
  constructor() {
    this.ctx = null;
    this.recChunks = null;
  }

  async start() {
    if (this.ctx) { await this.ctx.resume(); return; }
    const ctx = (this.ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive' }));

    // Somma di tutti i canali
    this.sum = ctx.createGain();

    // Compressore bus (inseribile)
    this.compDry = ctx.createGain();
    this.compWet = ctx.createGain();
    this.compWet.gain.value = 0;
    this.comp = ctx.createDynamicsCompressor();
    this.comp.threshold.value = -18;
    this.comp.ratio.value = 3;
    this.comp.attack.value = 0.01;
    this.comp.release.value = 0.25;
    this.comp.knee.value = 6;
    this.makeup = ctx.createGain();

    // Fader master + limiter di sicurezza (sempre attivo)
    this.master = ctx.createGain();
    this.limiter = ctx.createDynamicsCompressor();
    this.limiter.threshold.value = -1;
    this.limiter.knee.value = 0;
    this.limiter.ratio.value = 20;
    this.limiter.attack.value = 0.002;
    this.limiter.release.value = 0.1;
    this.out = ctx.createGain();
    // Il limiter del browser applica un make-up automatico: un trim e un clipper morbido
    // garantiscono che l'uscita resti sotto ~-0,3 dBFS.
    this.limTrim = ctx.createGain();
    this.limTrim.gain.value = dbToGain(-0.5);
    this.clipper = ctx.createWaveShaper();
    this.clipper.curve = softClipCurve(0.965);
    this.clipper.oversample = '4x';

    this.sum.connect(this.compDry).connect(this.master);
    this.sum.connect(this.comp).connect(this.makeup).connect(this.compWet).connect(this.master);
    this.master.connect(this.limiter).connect(this.limTrim).connect(this.clipper).connect(this.out).connect(ctx.destination);

    // Mandata effetti: riverbero a convoluzione
    this.fxBus = ctx.createGain();
    this.reverb = ctx.createConvolver();
    this.reverb.buffer = buildImpulse(ctx);
    this.fxReturn = ctx.createGain();
    this.fxReturn.gain.value = dbToGain(-6);
    this.fxBus.connect(this.reverb).connect(this.fxReturn).connect(this.sum);

    // Misuratori L/R
    const split = ctx.createChannelSplitter(2);
    this.out.connect(split);
    this.meterL = ctx.createAnalyser();
    this.meterR = ctx.createAnalyser();
    this.meterL.fftSize = this.meterR.fftSize = 1024;
    split.connect(this.meterL, 0);
    split.connect(this.meterR, 1);

    // Registratore WAV
    try {
      await ctx.audioWorklet.addModule(new URL('./recorder-worklet.js', import.meta.url));
      this.recNode = new AudioWorkletNode(ctx, 'recorder', {
        numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1],
        channelCount: 2, channelCountMode: 'explicit',
      });
      const silent = ctx.createGain();
      silent.gain.value = 0;
      this.out.connect(this.recNode).connect(silent).connect(ctx.destination);
      this.recNode.port.onmessage = (e) => {
        if (e.data.l && this.recChunks) this.recChunks.push(e.data);
        if (e.data.done) this._finishRec?.();
      };
    } catch (err) {
      console.warn('Registrazione non disponibile:', err);
    }
  }

  setCompressor(on) {
    const t = this.ctx.currentTime;
    this.compWet.gain.setTargetAtTime(on ? 1 : 0, t, 0.02);
    this.compDry.gain.setTargetAtTime(on ? 0 : 1, t, 0.02);
  }

  get latencyMs() {
    if (!this.ctx) return 0;
    return ((this.ctx.baseLatency || 0) + (this.ctx.outputLatency || 0)) * 1000;
  }

  // ---- Dispositivi reali ----
  async listDevices() {
    if (!navigator.mediaDevices?.enumerateDevices) return { inputs: [], outputs: [] };
    const all = await navigator.mediaDevices.enumerateDevices();
    return {
      inputs: all.filter((d) => d.kind === 'audioinput'),
      outputs: all.filter((d) => d.kind === 'audiooutput'),
    };
  }
  get canChooseOutput() { return !!this.ctx && typeof this.ctx.setSinkId === 'function'; }
  async setOutput(deviceId) {
    if (!this.canChooseOutput) throw new Error('Il browser non permette di scegliere l\'uscita');
    await this.ctx.setSinkId(deviceId === 'default' ? '' : deviceId);
  }

  // ---- Registrazione ----
  startRecording() {
    if (!this.recNode) throw new Error('Registrazione non supportata da questo browser');
    this.recChunks = [];
    this.recNode.port.postMessage('start');
  }
  stopRecording() {
    return new Promise((resolve) => {
      this._finishRec = () => {
        const blob = encodeWav(this.recChunks, this.ctx.sampleRate);
        this.recChunks = null;
        resolve(blob);
      };
      this.recNode.port.postMessage('stop');
    });
  }
}

function encodeWav(chunks, sampleRate) {
  const frames = chunks.reduce((n, c) => n + c.l.length, 0);
  const buf = new ArrayBuffer(44 + frames * 4);
  const v = new DataView(buf);
  const str = (o, s) => [...s].forEach((ch, i) => v.setUint8(o + i, ch.charCodeAt(0)));
  str(0, 'RIFF'); v.setUint32(4, 36 + frames * 4, true); str(8, 'WAVE');
  str(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 2, true);
  v.setUint32(24, sampleRate, true); v.setUint32(28, sampleRate * 4, true);
  v.setUint16(32, 4, true); v.setUint16(34, 16, true);
  str(36, 'data'); v.setUint32(40, frames * 4, true);
  let o = 44;
  const s16 = (x) => Math.max(-1, Math.min(1, x)) * 0x7fff;
  for (const c of chunks) {
    for (let i = 0; i < c.l.length; i++) {
      v.setInt16(o, s16(c.l[i]), true); o += 2;
      v.setInt16(o, s16(c.r[i]), true); o += 2;
    }
  }
  return new Blob([buf], { type: 'audio/wav' });
}
