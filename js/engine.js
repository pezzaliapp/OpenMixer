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

// Misura (in campioni) il ritardo introdotto da limiter + clipper, per allineare
// la traccia master alle tracce dei canali nella registrazione multitraccia.
async function measureLimiterLatency(sampleRate) {
  try {
    const off = new OfflineAudioContext(1, 4096, sampleRate);
    const buf = off.createBuffer(1, 4096, sampleRate);
    buf.getChannelData(0)[0] = 0.01;
    const src = off.createBufferSource();
    src.buffer = buf;
    const lim = off.createDynamicsCompressor();
    lim.threshold.value = -1; lim.knee.value = 0; lim.ratio.value = 20; lim.attack.value = 0.002; lim.release.value = 0.1;
    const clip = off.createWaveShaper();
    clip.curve = softClipCurve(0.965);
    clip.oversample = '4x';
    src.connect(lim).connect(clip).connect(off.destination);
    src.start();
    const out = (await off.startRendering()).getChannelData(0);
    let best = 0;
    for (let i = 1; i < out.length; i++) if (Math.abs(out[i]) > Math.abs(out[best])) best = i;
    return best;
  } catch { return 0; }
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

    // Registrazione: worklet allineati al campione (master + eventuali canali)
    this.silent = ctx.createGain();
    this.silent.gain.value = 0;
    this.silent.connect(ctx.destination);
    try {
      await ctx.audioWorklet.addModule(new URL('./recorder-worklet.js', import.meta.url));
      this.canRecord = true;
      this.masterRec = new Recorder(this, this.out);
      this.masterLatency = await measureLimiterLatency(ctx.sampleRate);
    } catch (err) {
      this.canRecord = false;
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

  // Frame audio di riferimento comune a tutti i registratori
  frameIn(seconds) { return Math.round((this.ctx.currentTime + seconds) * this.ctx.sampleRate); }
}

// Registratore collegato a un punto del grafo audio. Start/stop avvengono a un frame preciso,
// così le tracce di una registrazione multitraccia sono allineate al campione.
export class Recorder {
  constructor(engine, source) {
    this.engine = engine;
    this.node = new AudioWorkletNode(engine.ctx, 'recorder', {
      numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1],
      channelCount: 2, channelCountMode: 'explicit', channelInterpretation: 'speakers',
    });
    source.connect(this.node);
    this.node.connect(engine.silent);
    this.chunks = [];
    this.node.port.onmessage = (e) => {
      if (e.data.l) this.chunks.push(e.data);
      if (e.data.done) this._done?.();
    };
  }
  start(frame) { this.chunks = []; this.node.port.postMessage({ cmd: 'start', frame }); }
  stop(frame) {
    return new Promise((resolve) => {
      this._done = () => { const c = this.chunks; this.chunks = []; resolve(c); };
      this.node.port.postMessage({ cmd: 'stop', frame });
    });
  }
  dispose() { try { this.node.disconnect(); } catch {} this.node.port.onmessage = null; }
}

// Formati: '16' (PCM 16 bit), '24' (PCM 24 bit), '32f' (32 bit float)
export function encodeWav(chunks, sampleRate, format = '24') {
  const frames = chunks.reduce((n, c) => n + c.l.length, 0);
  const isFloat = format === '32f';
  const bytes = isFloat ? 4 : format === '24' ? 3 : 2;
  const block = bytes * 2;
  const fmtSize = isFloat ? 18 : 16;
  const factSize = isFloat ? 12 : 0;
  const header = 12 + 8 + fmtSize + factSize + 8;
  const dataLen = frames * block;
  const buf = new ArrayBuffer(header + dataLen + (dataLen & 1));
  const v = new DataView(buf);
  const str = (o, s) => [...s].forEach((ch, i) => v.setUint8(o + i, ch.charCodeAt(0)));
  let o = 0;
  str(o, 'RIFF'); v.setUint32(4, buf.byteLength - 8, true); str(8, 'WAVE'); o = 12;
  str(o, 'fmt '); v.setUint32(o + 4, fmtSize, true); o += 8;
  v.setUint16(o, isFloat ? 3 : 1, true); v.setUint16(o + 2, 2, true);
  v.setUint32(o + 4, sampleRate, true); v.setUint32(o + 8, sampleRate * block, true);
  v.setUint16(o + 12, block, true); v.setUint16(o + 14, bytes * 8, true); o += 16;
  if (isFloat) { v.setUint16(o, 0, true); o += 2; str(o, 'fact'); v.setUint32(o + 4, 4, true); v.setUint32(o + 8, frames, true); o += 12; }
  str(o, 'data'); v.setUint32(o + 4, dataLen, true); o += 8;
  const clamp = (x) => (x > 1 ? 1 : x < -1 ? -1 : x);
  for (const c of chunks) {
    for (let i = 0; i < c.l.length; i++) {
      for (const x of [c.l[i], c.r[i]]) {
        if (isFloat) { v.setFloat32(o, x, true); o += 4; }
        else if (bytes === 3) {
          let s = Math.round(clamp(x) * 8388607);
          if (s < 0) s += 0x1000000;
          v.setUint8(o, s & 255); v.setUint8(o + 1, (s >> 8) & 255); v.setUint8(o + 2, (s >> 16) & 255); o += 3;
        } else { v.setInt16(o, Math.round(clamp(x) * 32767), true); o += 2; }
      }
    }
  }
  return new Blob([buf], { type: 'audio/wav' });
}

// ZIP minimale (senza compressione) per scaricare più WAV in un solo file
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
function crc32(u8) {
  let c = 0xffffffff;
  for (let i = 0; i < u8.length; i++) c = CRC_TABLE[(c ^ u8[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
export async function makeZip(files) {
  const enc = new TextEncoder();
  const parts = [], central = [];
  let offset = 0;
  const d = new Date();
  const dosTime = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
  const dosDate = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  for (const f of files) {
    const data = new Uint8Array(await f.blob.arrayBuffer());
    const name = enc.encode(f.name);
    const crc = crc32(data);
    const lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true);
    lh.setUint16(10, dosTime, true); lh.setUint16(12, dosDate, true);
    lh.setUint32(14, crc, true); lh.setUint32(18, data.length, true); lh.setUint32(22, data.length, true);
    lh.setUint16(26, name.length, true);
    parts.push(lh.buffer, name, data);
    const ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true);
    ch.setUint16(12, dosTime, true); ch.setUint16(14, dosDate, true);
    ch.setUint32(16, crc, true); ch.setUint32(20, data.length, true); ch.setUint32(24, data.length, true);
    ch.setUint16(28, name.length, true); ch.setUint32(42, offset, true);
    central.push(ch.buffer, name);
    offset += 30 + name.length + data.length;
  }
  const cdSize = central.reduce((n, p) => n + (p.byteLength ?? p.length), 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
  end.setUint32(12, cdSize, true); end.setUint32(16, offset, true);
  return new Blob([...parts, ...central, end.buffer], { type: 'application/zip' });
}
