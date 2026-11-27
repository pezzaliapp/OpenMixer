// Web MIDI: collega controller fisici (fader, knob, pulsanti) con MIDI learn.
import { registry } from './controls.js';

const STORE = 'openmixer.midi.v1';

export class Midi {
  constructor({ onStatus, onMessage }) {
    this.map = {};
    try { this.map = JSON.parse(localStorage.getItem(STORE)) || {}; } catch {}
    this.learning = false;
    this.target = null;
    this.onStatus = onStatus;
    this.onMessage = onMessage;
    this.access = null;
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
      input.onmidimessage = (e) => this.handle(e.data);
      names.push(input.name);
    }
    this.onStatus(names.length ? 'MIDI: ' + names.join(', ') : 'MIDI: nessun controller collegato', names.length > 0);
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
    if (c.kind === 'toggle') { if (press) c.toggle(); }
    else c.setNormalized(val);
  }

  clearFor(controlId) {
    for (const k of Object.keys(this.map)) if (this.map[k] === controlId) delete this.map[k];
    this.save();
  }
  clearAll() { this.map = {}; this.save(); }
  mappedIds() { return new Set(Object.values(this.map)); }
  save() { localStorage.setItem(STORE, JSON.stringify(this.map)); }
}
