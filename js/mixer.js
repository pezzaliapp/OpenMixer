// Canali del mixer e strip master: nodi audio + interfaccia.
import { Knob, Fader, Toggle, fmtDb } from './controls.js';
import { dbToGain, gainToDb, Recorder } from './engine.js';

const $ = (html) => {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content.firstElementChild;
};
const ramp = (param, v, ctx) => param.setTargetAtTime(v, ctx.currentTime, 0.015);
export const fmtTime = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const fmtHz = (f) => (f >= 1000 ? (f / 1000).toFixed(f >= 10000 ? 0 : 1) + 'k' : Math.round(f) + '');

// ---------------- Misuratore ----------------
export class Meter {
  constructor(analysers, height = 170) {
    this.analysers = analysers;
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'meter';
    this.canvas.width = analysers.length * 8 + (analysers.length - 1) * 2;
    this.canvas.height = height;
    this.g = this.canvas.getContext('2d');
    this.buf = new Float32Array(1024);
    this.levels = analysers.map(() => -90);
    this.holds = analysers.map(() => ({ db: -90, t: 0 }));
    this.clip = false;
  }
  static dbToY(db, h) { return h - Math.max(0, Math.min(1, (db + 60) / 66)) * h; }
  draw(now) {
    const { g, canvas } = this;
    const h = canvas.height;
    g.clearRect(0, 0, canvas.width, h);
    this.analysers.forEach((a, i) => {
      a.getFloatTimeDomainData(this.buf);
      let peak = 0;
      for (let k = 0; k < this.buf.length; k++) { const x = Math.abs(this.buf[k]); if (x > peak) peak = x; }
      const db = gainToDb(peak);
      if (db > -0.1) this.clip = true;
      this.levels[i] = Math.max(db, this.levels[i] - 1.2); // caduta morbida
      const hold = this.holds[i];
      if (db >= hold.db || now - hold.t > 1500) { hold.db = db; hold.t = now; }
      const x = i * 10;
      g.fillStyle = '#1a1f27';
      g.fillRect(x, 0, 8, h);
      const y = Meter.dbToY(this.levels[i], h);
      const grad = g.createLinearGradient(0, h, 0, 0);
      grad.addColorStop(0, '#2fd27a'); grad.addColorStop(0.72, '#2fd27a');
      grad.addColorStop(0.85, '#f5c542'); grad.addColorStop(0.93, '#ff4d4d');
      g.fillStyle = grad;
      g.fillRect(x, y, 8, h - y);
      g.fillStyle = hold.db > -3 ? '#ff4d4d' : '#e8edf3';
      g.fillRect(x, Meter.dbToY(hold.db, h), 8, 2);
    });
  }
}

// ---------------- Canale ----------------
export class Channel {
  constructor(app, { id, name }) {
    this.app = app;
    this.id = id;
    this.name = name;
    this.source = { type: 'none' };
    const ctx = (this.ctx = app.engine.ctx);

    // Catena: sorgente → trim → HPF → EQ (3 bande) → fader → mute → pan → master (+ mandata FX)
    this.trim = ctx.createGain();
    this.hpf = Object.assign(ctx.createBiquadFilter(), { type: 'highpass' });
    this.hpf.frequency.value = 20;
    this.low = Object.assign(ctx.createBiquadFilter(), { type: 'lowshelf' });
    this.low.frequency.value = 100;
    this.mid = Object.assign(ctx.createBiquadFilter(), { type: 'peaking' });
    this.mid.frequency.value = 1000;
    this.mid.Q.value = 1;
    this.high = Object.assign(ctx.createBiquadFilter(), { type: 'highshelf' });
    this.high.frequency.value = 8000;
    this.fader = ctx.createGain();
    this.muteGain = ctx.createGain();
    this.pan = ctx.createStereoPanner();
    this.send = ctx.createGain();
    this.send.gain.value = 0;
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 1024;

    this.trim.connect(this.hpf).connect(this.low).connect(this.mid).connect(this.high).connect(this.fader);
    this.fader.connect(this.analyser);
    this.fader.connect(this.muteGain).connect(this.pan).connect(app.engine.sum);
    this.pan.connect(this.send).connect(app.engine.fxBus);
    // Registratore della traccia (post-fader, post-pan) per la registrazione multitraccia
    if (app.engine.canRecord) this.rec = new Recorder(app.engine, this.pan);

    this.buildUI();
  }

  buildUI() {
    const id = this.id;
    const el = (this.el = $(`
      <section class="strip" data-ch="${id}">
        <div class="strip-head">
          <input class="ch-name" value="" maxlength="16" aria-label="Nome canale">
          <button class="icon rm" title="Rimuovi canale" aria-label="Rimuovi canale">✕</button>
        </div>
        <select class="src" aria-label="Sorgente"></select>
        <select class="inch" aria-label="Canale d'ingresso" hidden></select>
        <div class="src-extra">
        <button class="load-btn" title="Carica un file audio su questo canale">📂 Carica file…</button>
        <div class="transport" hidden>
          <button class="icon reload" title="Carica un altro file su questo canale">📂</button>
          <span class="fname"></span>
        </div>
        </div>
        <input type="file" class="ch-file" accept="audio/*,.mp3,.wav,.flac,.ogg,.oga,.opus,.m4a,.aac,.aif,.aiff,.webm" hidden>
        <div class="row k-trim"></div>
        <div class="eq">
          <div class="row k-high"></div>
          <div class="row k-mid"></div>
          <div class="row k-low"></div>
        </div>
        <div class="row k-fx"></div>
        <div class="row buttons"></div>
        <div class="fader-area"><div class="fslot"></div><div class="mslot"></div></div>
        <div class="clip" title="Clip: clic per azzerare">CLIP</div>
      </section>`));
    const nameIn = el.querySelector('.ch-name');
    nameIn.value = this.name;
    nameIn.addEventListener('change', () => { this.name = nameIn.value; this.app.changed(); });
    el.querySelector('.rm').addEventListener('click', () => this.app.removeChannel(this));

    const ctx = this.ctx;
    const k = (slot, o) => { const c = new Knob({ ...o, id: `${id}.${o.key}` }); el.querySelector(slot).append(c.el); return c; };

    this.c = {};
    this.c.trim = k('.k-trim', { key: 'trim', label: 'Gain', min: -24, max: 24, def: 0, bipolar: true,
      format: (v) => (v > 0 ? '+' : '') + v.toFixed(1), onChange: (v) => ramp(this.trim.gain, dbToGain(v), ctx) });
    this.c.hpf = new Toggle({ id: `${id}.hpf`, label: 'HPF', title: 'Filtro passa-alto 80 Hz',
      onChange: (v) => ramp(this.hpf.frequency, v ? 80 : 20, ctx) });
    el.querySelector('.k-trim').append(this.c.hpf.el);

    this.c.high = k('.k-high', { key: 'high', label: 'Alti', min: -15, max: 15, def: 0, bipolar: true, color: 'var(--eq-hi)',
      onChange: (v) => ramp(this.high.gain, v, ctx) });
    this.c.midg = k('.k-mid', { key: 'midg', label: 'Medi', min: -15, max: 15, def: 0, bipolar: true, color: 'var(--eq-mid)',
      onChange: (v) => ramp(this.mid.gain, v, ctx) });
    this.c.midf = k('.k-mid', { key: 'midf', label: 'Freq', min: 0, max: 1, def: 0.5, color: 'var(--eq-mid)',
      format: (v) => fmtHz(200 * Math.pow(25, v)), onChange: (v) => ramp(this.mid.frequency, 200 * Math.pow(25, v), ctx) });
    this.c.low = k('.k-low', { key: 'low', label: 'Bassi', min: -15, max: 15, def: 0, bipolar: true, color: 'var(--eq-lo)',
      onChange: (v) => ramp(this.low.gain, v, ctx) });
    this.c.fx = k('.k-fx', { key: 'fx', label: 'Riverb', min: 0, max: 1, def: 0, color: 'var(--fx)',
      format: (v) => Math.round(v * 100) + '%', onChange: (v) => ramp(this.send.gain, v * v, ctx) });
    this.c.pan = k('.k-fx', { key: 'pan', label: 'Pan', min: -1, max: 1, def: 0, bipolar: true,
      format: (v) => (Math.abs(v) < 0.02 ? 'C' : (v < 0 ? 'L' : 'R') + Math.round(Math.abs(v) * 100)),
      onChange: (v) => ramp(this.pan.pan, v, ctx) });

    this.c.mute = new Toggle({ id: `${id}.mute`, label: 'M', cls: 'mute', title: 'Mute', onChange: () => this.app.updateSolo() });
    this.c.solo = new Toggle({ id: `${id}.solo`, label: 'S', cls: 'solo', title: 'Solo', onChange: () => this.app.updateSolo() });
    el.querySelector('.buttons').append(this.c.mute.el, this.c.solo.el);

    this.c.fader = new Fader({ id: `${id}.fader`, label: 'Volume', onChange: () => ramp(this.fader.gain, dbToGain(this.c.fader.db), ctx) });
    el.querySelector('.fslot').append(this.c.fader.el);
    this.meter = new Meter([this.analyser]);
    el.querySelector('.mslot').append(this.meter.canvas);
    const clipEl = el.querySelector('.clip');
    clipEl.addEventListener('click', () => { this.meter.clip = false; });
    this.clipEl = clipEl;

    // Sorgente
    this.$src = el.querySelector('.src');
    this.$inch = el.querySelector('.inch');
    this.$transport = el.querySelector('.transport');
    this.$file = el.querySelector('.ch-file');
    this.$src.addEventListener('change', () => this.onSourceSelect());
    this.$inch.addEventListener('change', () => this.setSource({ ...this.source, inputCh: this.$inch.value }));
    this.$file.addEventListener('change', () => {
      if (this.$file.files.length) this.app.loadFiles([...this.$file.files], this);
      this.$file.value = '';
    });
    el.querySelector('.reload').addEventListener('click', () => this.$file.click());
    this.$loadBtn = el.querySelector('.load-btn');
    this.$loadBtn.addEventListener('click', () => this.$file.click());
    el.addEventListener('dragover', (e) => { e.preventDefault(); e.stopPropagation(); el.classList.add('drop'); });
    el.addEventListener('dragleave', () => el.classList.remove('drop'));
    el.addEventListener('drop', (e) => {
      e.preventDefault(); e.stopPropagation(); el.classList.remove('drop');
      if (e.dataTransfer.files.length) this.app.loadFiles([...e.dataTransfer.files], this);
    });
    this.refreshSources();
  }

  refreshSources() {
    const inputs = this.app.devices.inputs;
    const opts = [
      ['none', '— Nessuna sorgente —'],
      ...inputs.map((d, i) => [`dev:${d.deviceId}`, '🎤 ' + (d.label || `Ingresso ${i + 1}`)]),
      ...(this.source.type === 'demo' ? [['demo', '🎵 Traccia demo']] : []),
      ...(this.source.type === 'file' ? [['file-cur', '🎵 ' + (this.fileLabel || 'File audio')]] : []),
      ['file', '📂 Carica file audio…'],
      ['tone', '〰 Tono di prova 440 Hz'],
    ];
    if (!inputs.length) opts.splice(1, 0, ['dev:default', '🎤 Ingresso predefinito']);
    this.$loadBtn.hidden = this.source.type !== 'none';
    this.$src.innerHTML = opts.map(([v, l]) => `<option value="${v}">${l.replace(/</g, '&lt;')}</option>`).join('');
    this.$src.value = this.srcValue();
    if (this.$src.value === '' ) this.$src.value = 'none';
  }
  srcValue() {
    const s = this.source;
    return s.type === 'device' ? `dev:${s.deviceId}` : s.type === 'file' ? 'file-cur' : s.type;
  }

  onSourceSelect() {
    const v = this.$src.value;
    if (v === 'file') {
      this.$src.value = this.srcValue(); // così la voce si può scegliere di nuovo
      this.$file.click();
      return;
    }
    if (v === 'demo' || v === 'file-cur') return;
    if (v.startsWith('dev:')) this.setSource({ type: 'device', deviceId: v.slice(4), inputCh: 'mix' });
    else this.setSource({ type: v });
  }

  disconnectSource() {
    try { this.srcNode?.disconnect(); } catch {}
    try { this.splitter?.disconnect(); } catch {}
    this.stream?.getTracks().forEach((t) => t.stop());
    this.osc?.stop();
    this.stopBuffer();
    this.buffer = null;
    this.fileLabel = '';
    this.srcNode = this.splitter = this.stream = this.osc = null;
    this.$transport.hidden = true;
    this.$inch.hidden = true;
  }

  async setSource(spec) {
    const ctx = this.ctx;
    this.disconnectSource();
    this.source = { type: 'none' };
    try {
      if (spec.type === 'device') {
        const id = spec.deviceId;
        this.stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            deviceId: id && id !== 'default' ? { exact: id } : undefined,
            echoCancellation: false, noiseSuppression: false, autoGainControl: false,
            channelCount: { ideal: 2 }, latency: { ideal: 0 },
          },
        });
        this.srcNode = ctx.createMediaStreamSource(this.stream);
        const n = this.stream.getAudioTracks()[0].getSettings().channelCount || 2;
        const inch = n > 1 ? spec.inputCh ?? 'mix' : 'mix';
        if (inch === 'mix') this.srcNode.connect(this.trim);
        else {
          this.splitter = ctx.createChannelSplitter(n);
          this.srcNode.connect(this.splitter);
          this.splitter.connect(this.trim, Math.min(+inch, n - 1));
        }
        this.$inch.innerHTML = `<option value="mix">Stereo / mix</option>` +
          Array.from({ length: n }, (_, i) => `<option value="${i}">Solo ingresso ${i + 1}</option>`).join('');
        this.$inch.value = inch;
        this.$inch.hidden = n < 2;
        this.source = { type: 'device', deviceId: id, inputCh: inch };
        await this.app.refreshDevices(); // ora le etichette dei dispositivi sono visibili
      } else if (spec.type === 'tone') {
        this.osc = ctx.createOscillator();
        this.osc.frequency.value = 440;
        const g = ctx.createGain();
        g.gain.value = dbToGain(-18);
        this.osc.connect(g).connect(this.trim);
        this.srcNode = g;
        this.osc.start();
        this.source = { type: 'tone' };
      }
    } catch (err) {
      this.app.toast(`Impossibile aprire la sorgente: ${err.message}`);
    }
    this.$src.value = this.srcValue();
    this.$loadBtn.hidden = this.source.type !== 'none';
    this.app.changed();
  }

  // Traccia in memoria (demo o file audio): suona in sincrono con gli altri canali col trasporto generale
  setBuffer(buffer, { kind = 'demo', label = '', length } = {}) {
    this.disconnectSource();
    this.buffer = buffer;
    this.bufLen = Math.min(length || buffer.duration, buffer.duration);
    this.source = { type: kind };
    this.fileLabel = label;
    if (kind === 'file') {
      this.$transport.hidden = false;
      const fn = this.$transport.querySelector('.fname');
      fn.textContent = label;
      fn.title = `${label} · ${fmtTime(buffer.duration)} · ${buffer.numberOfChannels === 1 ? 'mono' : 'stereo'}`;
    }
    this.refreshSources();
    this.app.changed();
  }
  playBuffer(when, offset = 0, maxDur) {
    if (!this.buffer || offset >= this.bufLen) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.buffer;
    src.connect(this.trim);
    const dur = Math.min(this.bufLen - offset, maxDur ?? Infinity);
    src.start(when, offset, dur);
    (this.bufSrcs ??= new Set()).add(src);
    src.onended = () => this.bufSrcs?.delete(src);
  }
  stopBuffer() {
    for (const s of this.bufSrcs || []) { try { s.stop(); s.disconnect(); } catch {} }
    this.bufSrcs?.clear();
  }

  applyMute(audible) {
    ramp(this.muteGain.gain, audible ? 1 : 0, this.ctx);
    this.el.classList.toggle('silenced', !audible);
  }

  draw(now) {
    this.meter.draw(now);
    this.clipEl.classList.toggle('on', this.meter.clip);
  }

  serialize() {
    const values = {};
    for (const [k, c] of Object.entries(this.c)) values[k] = c.value;
    const src = this.source.type === 'file' || this.source.type === 'demo' ? { type: 'none' } : this.source;
    return { id: this.id, name: this.name, source: src, values };
  }
  restore(data) {
    for (const [k, v] of Object.entries(data.values || {})) this.c[k]?.set(v);
  }

  destroy() {
    this.disconnectSource();
    Object.values(this.c).forEach((c) => c.destroy());
    this.rec?.dispose();
    [this.fader, this.muteGain, this.pan, this.send].forEach((n) => n.disconnect());
    this.el.remove();
  }
}

// ---------------- Master ----------------
export class MasterStrip {
  constructor(app) {
    this.app = app;
    const e = app.engine;
    const ctx = e.ctx;
    const el = (this.el = $(`
      <section class="strip master">
        <div class="strip-head"><strong>MASTER</strong></div>
        <div class="row k-fx"></div>
        <div class="row k-comp"></div>
        <div class="row k-comp2"></div>
        <div class="row leds"><span class="led comp-led" title="Riduzione compressore">COMP</span><span class="led lim-led" title="Limiter in azione">LIMIT</span></div>
        <div class="fader-area"><div class="fslot"></div><div class="mslot"></div></div>
        <div class="clip" title="Clip: clic per azzerare">CLIP</div>
      </section>`));
    this.c = {};
    const k = (slot, o) => { const c = new Knob({ ...o, id: `master.${o.key}` }); el.querySelector(slot).append(c.el); return c; };
    this.c.fxret = k('.k-fx', { key: 'fxret', label: 'Ritorno FX', min: -40, max: 6, def: -6, color: 'var(--fx)',
      format: fmtDb, onChange: (v) => ramp(e.fxReturn.gain, dbToGain(v), ctx) });
    this.c.comp = new Toggle({ id: 'master.comp', label: 'COMP', title: 'Compressore bus', onChange: (v) => e.setCompressor(!!v) });
    el.querySelector('.k-fx').append(this.c.comp.el);
    this.c.thr = k('.k-comp', { key: 'thr', label: 'Soglia', min: -40, max: 0, def: -18,
      onChange: (v) => ramp(e.comp.threshold, v, ctx) });
    this.c.ratio = k('.k-comp', { key: 'ratio', label: 'Ratio', min: 1, max: 12, def: 3,
      format: (v) => v.toFixed(1) + ':1', onChange: (v) => ramp(e.comp.ratio, v, ctx) });
    this.c.makeup = k('.k-comp2', { key: 'makeup', label: 'Make-up', min: 0, max: 18, def: 0,
      format: (v) => '+' + v.toFixed(1), onChange: (v) => ramp(e.makeup.gain, dbToGain(v), ctx) });
    this.c.fader = new Fader({ id: 'master.fader', label: 'Master', onChange: () => ramp(e.master.gain, dbToGain(this.c.fader.db), ctx) });
    el.querySelector('.fslot').append(this.c.fader.el);
    this.meter = new Meter([e.meterL, e.meterR]);
    el.querySelector('.mslot').append(this.meter.canvas);
    this.clipEl = el.querySelector('.clip');
    this.clipEl.addEventListener('click', () => (this.meter.clip = false));
    this.compLed = el.querySelector('.comp-led');
    this.limLed = el.querySelector('.lim-led');
  }
  draw(now) {
    const e = this.app.engine;
    this.meter.draw(now);
    this.clipEl.classList.toggle('on', this.meter.clip);
    this.compLed.classList.toggle('on', this.c.comp.on && e.comp.reduction < -1);
    this.limLed.classList.toggle('on', e.limiter.reduction < -0.5);
  }
  serialize() {
    const values = {};
    for (const [k, c] of Object.entries(this.c)) values[k] = c.value;
    return values;
  }
  restore(values = {}) {
    for (const [k, v] of Object.entries(values)) this.c[k]?.set(v);
  }
}
