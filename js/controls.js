// Controlli dell'interfaccia (knob, fader, pulsanti) con registro globale.
// Ogni controllo ha un id univoco: serve per MIDI learn e per salvare le scene.

export const registry = new Map();
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const listeners = new Set();
export const onAnyChange = (fn) => listeners.add(fn);

class Control {
  constructor(o) {
    this.id = o.id;
    this.min = o.min ?? 0;
    this.max = o.max ?? 1;
    this.step = o.step ?? 0;
    this.def = o.def ?? o.value ?? this.min;
    this.value = o.value ?? this.def;
    this.format = o.format ?? ((v) => v.toFixed(1));
    this.onChange = o.onChange;
    this.label = o.label ?? '';
    registry.set(this.id, this);
  }
  get norm() { return (this.value - this.min) / (this.max - this.min); }
  setNormalized(n) { this.set(this.min + clamp(n, 0, 1) * (this.max - this.min)); }
  set(v, emit = true) {
    v = clamp(v, this.min, this.max);
    if (this.step) v = Math.round(v / this.step) * this.step;
    this.value = v;
    this.render();
    if (emit) {
      this.onChange?.(v);
      listeners.forEach((fn) => fn(this));
    }
  }
  reset() { this.set(this.def); }
  render() {}
  destroy() { registry.delete(this.id); }
}

function arc(cx, cy, r, a0, a1) {
  if (Math.abs(a1 - a0) < 0.001) return '';
  const p = (a) => [cx + r * Math.cos(a), cy + r * Math.sin(a)];
  const [x0, y0] = p(a0);
  const [x1, y1] = p(a1);
  const large = Math.abs(a1 - a0) > Math.PI ? 1 : 0;
  const sweep = a1 > a0 ? 1 : 0;
  return `M${x0.toFixed(2)} ${y0.toFixed(2)} A${r} ${r} 0 ${large} ${sweep} ${x1.toFixed(2)} ${y1.toFixed(2)}`;
}

const A0 = 0.75 * Math.PI;
const SWEEP = 1.5 * Math.PI;

export class Knob extends Control {
  constructor(o) {
    super(o);
    this.bipolar = !!o.bipolar;
    this.color = o.color || 'var(--accent)';
    const el = (this.el = document.createElement('div'));
    el.className = 'knob';
    el.dataset.cid = this.id;
    el.title = `${this.label} — trascina, rotella, doppio clic = reset`;
    el.innerHTML = `
      <svg viewBox="0 0 40 40" aria-hidden="true">
        <path class="track" d="${arc(20, 20, 15, A0, A0 + SWEEP)}"/>
        <path class="val" style="stroke:${this.color}"/>
        <line class="ptr" x1="20" y1="20" x2="20" y2="8"/>
      </svg>
      <span class="klabel">${this.label}</span>
      <span class="kval"></span>`;
    el.tabIndex = 0;
    el.setAttribute('role', 'slider');
    el.setAttribute('aria-label', this.label);
    this.$val = el.querySelector('.val');
    this.$ptr = el.querySelector('.ptr');
    this.$txt = el.querySelector('.kval');

    let startY = 0, startN = 0;
    el.addEventListener('pointerdown', (e) => {
      if (e.defaultPrevented) return;
      el.setPointerCapture(e.pointerId);
      startY = e.clientY; startN = this.norm;
      el.classList.add('active');
    });
    el.addEventListener('pointermove', (e) => {
      if (!el.hasPointerCapture(e.pointerId)) return;
      const fine = e.shiftKey ? 0.2 : 1;
      this.setNormalized(startN + ((startY - e.clientY) / 180) * fine);
    });
    const end = (e) => { el.releasePointerCapture?.(e.pointerId); el.classList.remove('active'); };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    el.addEventListener('dblclick', () => this.reset());
    el.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.setNormalized(this.norm - Math.sign(e.deltaY) * (e.shiftKey ? 0.005 : 0.02));
    }, { passive: false });
    el.addEventListener('keydown', (e) => {
      const d = { ArrowUp: 0.02, ArrowRight: 0.02, ArrowDown: -0.02, ArrowLeft: -0.02 }[e.key];
      if (d) { e.preventDefault(); this.setNormalized(this.norm + d); }
    });
    this.render();
  }
  render() {
    const a = A0 + this.norm * SWEEP;
    const from = this.bipolar ? A0 + SWEEP / 2 : A0;
    this.$val.setAttribute('d', arc(20, 20, 15, Math.min(from, a), Math.max(from, a)));
    const deg = (a * 180) / Math.PI + 90;
    this.$ptr.setAttribute('transform', `rotate(${deg} 20 20)`);
    this.$txt.textContent = this.format(this.value);
    this.el.setAttribute('aria-valuenow', this.value.toFixed(2));
  }
}

// Curva del fader: posizione 0..1 → dB (più risoluzione vicino a 0 dB)
const TAPER = [[0, -Infinity], [0.04, -60], [0.25, -30], [0.5, -10], [0.75, 0], [1, 10]];
export function posToDb(p) {
  if (p <= 0) return -Infinity;
  for (let i = 1; i < TAPER.length; i++) {
    const [p1, d1] = TAPER[i];
    if (p <= p1) {
      const [p0, d0] = TAPER[i - 1];
      if (d0 === -Infinity) return -60 - (1 - p / p1) * 40;
      return d0 + ((p - p0) / (p1 - p0)) * (d1 - d0);
    }
  }
  return 10;
}
export const fmtDb = (db) => (db === -Infinity || db < -90 ? '-∞' : (db > 0 ? '+' : '') + db.toFixed(1));

export class Fader extends Control {
  constructor(o) {
    super({ min: 0, max: 1, def: 0.75, ...o });
    const el = (this.el = document.createElement('div'));
    el.className = 'fader';
    el.dataset.cid = this.id;
    el.innerHTML = `<input type="range" min="0" max="1" step="0.001" aria-label="${this.label}"><span class="fval"></span>`;
    this.$in = el.querySelector('input');
    this.$txt = el.querySelector('.fval');
    this.$in.addEventListener('input', () => this.set(parseFloat(this.$in.value)));
    this.$in.addEventListener('dblclick', () => this.reset());
    this.$in.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.setNormalized(this.norm - Math.sign(e.deltaY) * 0.01);
    }, { passive: false });
    this.render();
  }
  get db() { return posToDb(this.value); }
  render() {
    this.$in.value = this.value;
    this.$txt.textContent = fmtDb(this.db);
  }
}

export class Toggle extends Control {
  constructor(o) {
    super({ min: 0, max: 1, step: 1, ...o });
    this.kind = 'toggle';
    const el = (this.el = document.createElement('button'));
    el.className = `toggle ${o.cls || ''}`;
    el.dataset.cid = this.id;
    el.textContent = this.label;
    el.title = o.title || this.label;
    el.setAttribute('aria-pressed', 'false');
    el.addEventListener('click', (e) => { if (!e.defaultPrevented) this.toggle(); });
    this.render();
  }
  get on() { return this.value >= 0.5; }
  toggle() { this.set(this.on ? 0 : 1); }
  setNormalized(n) { this.set(n >= 0.5 ? 1 : 0); }
  render() {
    this.el.classList.toggle('on', this.on);
    this.el.setAttribute('aria-pressed', String(this.on));
  }
}
