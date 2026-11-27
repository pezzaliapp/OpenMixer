// Web MIDI: controller fisici in ingresso (MIDI learn) e uscita MIDI verso una DAW (es. Logic Pro).
import { registry } from './controls.js';

const STORE = 'openmixer.midi.v1';
const OUT_STORE = 'openmixer.midiout.v1';

// Mappa fissa dell'uscita MIDI: canale MIDI = numero del canale del mixer (1–15), master = canale 16.
export const OUT_CC = {
  fader: 7, pan: 10, trim: 20, high: 21, midg: 22, midf: 23, low: 24, hpf: 25, mute: 26, solo: 27, fx: 91,
};
export const OUT_CC_MASTER = { fader: 7, thr: 20, ratio: 21, makeup: 22, comp: 26, fxret: 91 };

export class Midi {
  constructor({ onStatus, onMessage, onOutputs }) {
    this.map = {};
    try { this.map = JSON.parse(localStorage.getItem(STORE)) || {}; } catch {}
    this.learning = false;
    this.target = null;
    this.onStatus = onStatus;
    this.onMessage = onMessage;
    this.onOutputs = onOutputs;
    this.access = null;
    this.out = null;
    this.lastSent = new Map();
    this.applying = false;
  }

  get supported() { return typeof navigator.requestMIDIAccess === 'function'; }

  async init() {
    if (!this.supported) { this.onStatus('MIDI non supportato (usa Chrome o Edge)', false); return; }
    try {
      this.access = await navigator.requestMIDIAccess({ sysex: false });
      this.hook();
      this.access.onstatechange = () => this.hook();
    } catch (err) {
      this.onStatus('MIDI negato: ' + err.message, false);
    }
  }

  hook() {
    const names = [];
    for (const input of this.access.inputs.values()) {
      // Anti-loop: non ascoltiamo la stessa porta su cui trasmettiamo (es. stesso bus IAC)
      input.onmidimessage = (e) => {
        if (this.out && input.name === this.out.name) return;
        this.handle(e.data);
      };
      names.push(input.name);
    }
    this.onStatus(names.length ? 'MIDI: ' + names.join(', ') : 'MIDI: nessun controller collegato', names.length > 0);
    const outs = [...this.access.outputs.values()];
    const saved = localStorage.getItem(OUT_STORE);
    if (!this.out && saved) this.out = outs.find((o) => o.name === saved) || null;
    if (this.out && !outs.includes(this.out)) this.out = outs.find((o) => o.name === this.out.name) || null;
    this.onOutputs?.(outs, this.out);
  }

  setOutput(id) {
    this.out = id ? this.access?.outputs.get(id) || null : null;
    this.lastSent.clear();
    if (this.out) localStorage.setItem(OUT_STORE, this.out.name);
    else localStorage.removeItem(OUT_STORE);
  }

  // Invia lo stato di un controllo all'uscita MIDI (se attiva)
  sendControl(c) {
    if (!this.out || this.applying) return;
    let ch, cc;
    const m = /^ch(\d+)\.(\w+)$/.exec(c.id);
    if (m) {
      const n = +m[1];
      if (n > 15) return;
      ch = n; cc = OUT_CC[m[2]];
    } else if (c.id.startsWith('master.')) {
      ch = 16; cc = OUT_CC_MASTER[c.id.slice(7)];
    }
    if (cc === undefined) return;
    const v = Math.round(c.norm * 127);
    const key = ch * 128 + cc;
    if (this.lastSent.get(key) === v) return;
    this.lastSent.set(key, v);
    try { this.out.send([0xb0 | (ch - 1), cc, v]); } catch {}
  }

  // Reinvia tutti i valori (utile dopo aver aperto Logic)
  sendAll() {
    this.lastSent.clear();
    for (const c of registry.values()) this.sendControl(c);
  }

  handle([st, d1 = 0, d2 = 0]) {
    const type = st & 0xf0;
    const ch = (st & 0x0f) + 1;
    let key, val, press = true;
    if (type === 0xb0) { key = `cc:${ch}:${d1}`; val = d2 / 127; press = d2 >= 64; }
    else if (type === 0x90 && d2 > 0) { key = `note:${ch}:${d1}`; val = 1; }
    else if (type === 0xe0) { key = `pb:${ch}`; val = ((d2 << 7) | d1) / 16383; } // fader motorizzati (Mackie/HUI)
    else return;

    this.onMessage?.(key, val);

    if (this.learning && this.target) {
      this.map[key] = this.target;
      this.save();
      const t = this.target;
      this.target = null;
      this.onLearned?.(t, key);
      return;
    }
    const c = registry.get(this.map[key]);
    if (!c) return;
    this.applying = true; // non rimandiamo indietro ciò che arriva dal controller
    try {
      if (c.kind === 'toggle') { if (press) c.toggle(); }
      else c.setNormalized(val);
    } finally { this.applying = false; }
  }

  clearFor(controlId) {
    for (const k of Object.keys(this.map)) if (this.map[k] === controlId) delete this.map[k];
    this.save();
  }
  clearAll() { this.map = {}; this.save(); }
  mappedIds() { return new Set(Object.values(this.map)); }
  save() { localStorage.setItem(STORE, JSON.stringify(this.map)); }
}
