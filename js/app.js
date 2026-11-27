// OpenMixer — applicazione principale
import { Engine, encodeWav, makeZip } from './engine.js';
import { Channel, MasterStrip, fmtTime } from './mixer.js';
import { Midi } from './midi.js';
import { onAnyChange } from './controls.js';

const SCENE_KEY = 'openmixer.scene.v1';
const $ = (s) => document.querySelector(s);

class App {
  constructor() {
    this.engine = new Engine();
    this.channels = [];
    this.devices = { inputs: [], outputs: [] };
    this.nextId = 1;
    this.$strips = $('#strips');
    this.$masterSlot = $('#master-slot');
  }

  async start() {
    await this.engine.start();
    await this.refreshDevices();
    navigator.mediaDevices?.addEventListener?.('devicechange', () => this.refreshDevices());

    this.master = new MasterStrip(this);
    this.$masterSlot.append(this.master.el);

    if (!this.loadScene(localStorage.getItem(SCENE_KEY))) {
      for (let i = 0; i < 4; i++) this.addChannel();
    }

    this.setupToolbar();
    this.setupMidi();
    onAnyChange(() => this.changed());
    requestAnimationFrame(this.loop);
    $('#latency').textContent = `Latenza ~${Math.round(this.engine.latencyMs)} ms · ${this.engine.ctx.sampleRate} Hz`;
    document.body.classList.add('running');
  }

  loop = (now) => {
    for (const ch of this.channels) ch.draw(now);
    this.master.draw(now);
    requestAnimationFrame(this.loop);
  };

  // ---------- Canali ----------
  addChannel(data) {
    const id = data?.id || `ch${this.nextId}`;
    const n = parseInt(id.slice(2), 10);
    if (n >= this.nextId) this.nextId = n + 1;
    const ch = new Channel(this, { id, name: data?.name || `Canale ${n}` });
    this.channels.push(ch);
    this.$strips.append(ch.el);
    if (data) {
      ch.restore(data);
      if (data.source?.type === 'device' || data.source?.type === 'tone') ch.setSource(data.source);
    }
    this.updateSolo();
    this.changed();
    return ch;
  }
  removeChannel(ch) {
    ch.destroy();
    this.channels = this.channels.filter((c) => c !== ch);
    if (!this.bufferChannels.length && this.demoPlaying) this.stopDemo();
    this.updateTransportUI?.();
    this.updateSolo();
    this.changed();
  }
  updateSolo() {
    const anySolo = this.channels.some((c) => c.c.solo.on);
    for (const c of this.channels) c.applyMute(!c.c.mute.on && (!anySolo || c.c.solo.on));
  }

  // ---------- Demo multitraccia ----------
  async loadDemo(id) {
    const btn = $('#demo');
    btn.disabled = true;
    this.toast('Caricamento demo…');
    try {
      const songs = await loadDemoIndex();
      const song = songs.find((s) => s.id === id) || songs[0];
      const base = new URL(`demo/${song.id}/`, location.href);
      const meta = await (await fetch(new URL('demo.json', base))).json();
      const buffers = await Promise.all(meta.tracks.map(async (t) => {
        const data = await (await fetch(new URL(t.file, base))).arrayBuffer();
        return this.engine.ctx.decodeAudioData(data);
      }));
      this.stopDemo();
      [...this.channels].forEach((c) => this.removeChannel(c));
      this.nextId = 1;
      meta.tracks.forEach((t, i) => {
        const ch = this.addChannel();
        ch.name = t.name;
        ch.el.querySelector('.ch-name').value = t.name;
        ch.setBuffer(buffers[i], { kind: 'demo', length: meta.duration });
        if (typeof t.pan === 'number') ch.c.pan.set(t.pan);
      });
      Object.values(this.master.c).forEach((c) => c.reset());
      this.demoMeta = meta;
      this.looping = true;
      this.tp = null;
      this.updateTransportUI();
      $('#tp-time').textContent = `0:00 / ${fmtTime(meta.duration)}`;
      $('#demo-title').textContent = `«${meta.title}» · ${meta.genre} · ${meta.bpm} BPM`;
      btn.value = song.id;
      this.toast(`Demo «${meta.title}» caricata: ${meta.tracks.length} tracce. Premi ▶ o la barra spaziatrice`);
      return true;
    } catch (err) {
      this.toast('Impossibile caricare la demo: ' + err.message);
      return false;
    } finally {
      btn.disabled = false;
    }
  }
  // ---------- Trasporto: suona insieme tutte le tracce in memoria (demo e file) ----------
  get bufferChannels() { return this.channels.filter((c) => c.buffer); }
  updateTransportUI() {
    const has = this.bufferChannels.length > 0;
    $('#demo-play').hidden = $('#loop').hidden = !has;
    $('#loop').classList.toggle('on', !!this.looping);
    if (!has) { $('#demo-title').textContent = ''; $('#tp-time').textContent = ''; }
  }
  playDemo() {
    const chs = this.bufferChannels;
    if (!chs.length) return;
    this.stopDemo();
    const L = Math.max(...chs.map((c) => c.bufLen));
    const T0 = this.engine.ctx.currentTime + 0.1;
    this.tp = { T0, L, k: 0, next: false };
    chs.forEach((c) => c.playBuffer(T0, 0, L));
    this.demoPlaying = true;
    $('#demo-play').textContent = '■ Stop';
    $('#demo-play').classList.add('on');
    this.tpTimer = setInterval(() => this.tick(), 100);
  }
  tick() {
    const tp = this.tp;
    const pos = this.engine.ctx.currentTime - tp.T0 - tp.k * tp.L;
    if (this.looping && !tp.next && pos > tp.L - 0.6) {
      // giro successivo programmato al campione: loop senza stacchi
      const at = tp.T0 + (tp.k + 1) * tp.L;
      this.bufferChannels.forEach((c) => c.playBuffer(at, 0, tp.L));
      tp.next = true;
    }
    if (pos >= tp.L) {
      if (!tp.next) { this.stopDemo(); return; }
      tp.k++; tp.next = false;
    }
    $('#tp-time').textContent = `${fmtTime(Math.max(0, pos))} / ${fmtTime(tp.L)}`;
  }
  stopDemo() {
    clearInterval(this.tpTimer);
    this.channels.forEach((c) => c.stopBuffer());
    this.demoPlaying = false;
    const b = $('#demo-play');
    b.textContent = '▶ Play';
    b.classList.remove('on');
    $('#tp-time').textContent = this.tp ? `0:00 / ${fmtTime(this.tp.L)}` : '';
  }
  toggleDemo() {
    if (!this.bufferChannels.length) return;
    this.demoPlaying ? this.stopDemo() : this.playDemo();
  }

  // ---------- File audio dell'utente ----------
  // Un file per canale: il primo va sul canale indicato (se c'è), gli altri su canali vuoti o nuovi.
  async loadFiles(files, target) {
    files = files.filter((f) => f.type.startsWith('audio/') || /\.(mp3|wav|flac|ogg|oga|opus|m4a|aac|aif|aiff|webm|caf)$/i.test(f.name));
    if (!files.length) { this.toast('Nessun file audio riconosciuto'); return; }
    const wasPlaying = this.demoPlaying;
    this.toast(files.length > 1 ? `Caricamento di ${files.length} file…` : `Caricamento di «${files[0].name}»…`);
    const results = await Promise.all(files.map(async (f) => {
      try { return { f, buf: await this.engine.ctx.decodeAudioData(await f.arrayBuffer()) }; }
      catch { return { f, err: true }; }
    }));
    const bad = results.filter((r) => r.err).map((r) => r.f.name);
    const ok = results.filter((r) => !r.err);
    if (this.channels.some((c) => c.source.type === 'demo')) {
      // si passa dai brani demo ai propri file: tolgo i canali della demo
      this.stopDemo();
      this.channels.filter((c) => c.source.type === 'demo' && c !== target).forEach((c) => this.removeChannel(c));
      this.demoMeta = null;
      $('#demo').value = '';
    }
    const free = this.channels.filter((c) => c !== target && c.source.type === 'none');
    ok.forEach((r, i) => {
      const ch = (i === 0 && target) || free.shift() || this.addChannel();
      const name = r.f.name.replace(/\.[^.]+$/, '');
      ch.setBuffer(r.buf, { kind: 'file', label: r.f.name });
      ch.name = name.slice(0, 16);
      ch.el.querySelector('.ch-name').value = ch.name;
    });
    if (ok.length) {
      this.looping = false;
      $('#demo-title').textContent = ok.length > 1 ? `${ok.length} file caricati` : `«${ok[0].f.name}»`;
      this.updateTransportUI();
      const L = Math.max(...this.bufferChannels.map((c) => c.bufLen));
      $('#tp-time').textContent = `0:00 / ${fmtTime(L)}`;
      if (wasPlaying) this.playDemo();
      this.toast(`${ok.length === 1 ? 'File caricato' : ok.length + ' file caricati'}: premi ▶ Play o la barra spaziatrice`);
    }
    if (bad.length) this.toast(`Formato non supportato da questo browser: ${bad.join(', ')}. Prova MP3, WAV o FLAC.`);
    this.changed();
  }

  // ---------- Dispositivi ----------
  async refreshDevices() {
    this.devices = await this.engine.listDevices();
    this.channels.forEach((c) => c.refreshSources());
    const sel = $('#output');
    if (!sel) return;
    const cur = sel.value;
    const outs = this.devices.outputs;
    sel.innerHTML = outs.length
      ? outs.map((d, i) => `<option value="${d.deviceId}">🔊 ${(d.label || 'Uscita ' + (i + 1)).replace(/</g, '&lt;')}</option>`).join('')
      : '<option value="default">🔊 Uscita predefinita</option>';
    if (cur) sel.value = cur;
    sel.disabled = !this.engine.canChooseOutput;
    sel.title = this.engine.canChooseOutput ? 'Scheda audio di uscita' : 'Scelta uscita non supportata da questo browser (usa Chrome/Edge)';
  }
  async askInputPermission() {
    try {
      const s = await navigator.mediaDevices.getUserMedia({ audio: true });
      s.getTracks().forEach((t) => t.stop());
      await this.refreshDevices();
      this.toast(`Trovati ${this.devices.inputs.length} ingressi e ${this.devices.outputs.length} uscite`);
    } catch (err) {
      this.toast('Accesso agli ingressi negato: ' + err.message);
    }
  }

  // ---------- Scene ----------
  serialize() {
    return { app: 'OpenMixer', version: 1, channels: this.channels.map((c) => c.serialize()), master: this.master.serialize() };
  }
  changed() {
    clearTimeout(this._saveT);
    this._saveT = setTimeout(() => {
      if (this.master) localStorage.setItem(SCENE_KEY, JSON.stringify(this.serialize()));
    }, 400);
  }
  loadScene(json) {
    if (!json) return false;
    let data;
    try { data = typeof json === 'string' ? JSON.parse(json) : json; } catch { return false; }
    if (data?.app !== 'OpenMixer' || !Array.isArray(data.channels)) return false;
    [...this.channels].forEach((c) => this.removeChannel(c));
    this.nextId = 1;
    data.channels.forEach((c) => this.addChannel(c));
    this.master.restore(data.master);
    return true;
  }

  // ---------- Barra strumenti ----------
  setupToolbar() {
    $('#add-ch').addEventListener('click', () => {
      const ch = this.addChannel();
      ch.el.scrollIntoView({ behavior: 'smooth', inline: 'end' });
    });
    $('#perm').addEventListener('click', () => this.askInputPermission());
    const demoSel = $('#demo');
    loadDemoIndex().then((songs) => {
      demoSel.innerHTML = '<option value="">🎵 Demo…</option>' + demoOptions(songs, (s) => `${s.title} · ${s.genre}`);
      if (this.demoMeta) demoSel.value = this.demoMeta.id;
    }).catch(() => {});
    demoSel.addEventListener('change', async () => {
      if (!demoSel.value) return;
      if (await this.loadDemo(demoSel.value)) this.playDemo();
    });
    $('#demo-play').addEventListener('click', () => this.toggleDemo());
    $('#loop').addEventListener('click', () => { this.looping = !this.looping; this.updateTransportUI(); });
    const af = $('#audio-files');
    $('#open-audio').addEventListener('click', () => af.click());
    af.addEventListener('change', () => { if (af.files.length) this.loadFiles([...af.files]); af.value = ''; });
    // file audio trascinati in un punto qualsiasi della pagina: un canale per file
    const desk = $('.desk');
    window.addEventListener('dragover', (e) => { e.preventDefault(); desk.classList.add('drop'); });
    window.addEventListener('dragleave', (e) => { if (!e.relatedTarget) desk.classList.remove('drop'); });
    window.addEventListener('drop', (e) => {
      e.preventDefault(); desk.classList.remove('drop');
      if (e.dataTransfer.files.length) this.loadFiles([...e.dataTransfer.files]);
    });
    document.addEventListener('keydown', (e) => {
      if (e.code !== 'Space' || e.target.closest('input, select, textarea, button')) return;
      e.preventDefault();
      this.toggleDemo();
    });
    $('#output').addEventListener('change', async (e) => {
      try { await this.engine.setOutput(e.target.value); this.toast('Uscita cambiata'); }
      catch (err) { this.toast(err.message); }
    });

    const rec = $('#rec');
    const fmtSel = $('#rec-fmt');
    const modeSel = $('#rec-mode');
    try {
      fmtSel.value = localStorage.getItem('openmixer.recfmt') || '24';
      modeSel.value = localStorage.getItem('openmixer.recmode') || 'master';
    } catch {}
    fmtSel.addEventListener('change', () => localStorage.setItem('openmixer.recfmt', fmtSel.value));
    modeSel.addEventListener('change', () => localStorage.setItem('openmixer.recmode', modeSel.value));
    let t0 = 0, timer = 0, session = null;
    rec.addEventListener('click', async () => {
      const e = this.engine;
      if (!session) {
        if (!e.canRecord) { this.toast('Registrazione non supportata da questo browser'); return; }
        const tracks = [{ name: 'Master', rec: e.masterRec }];
        if (modeSel.value === 'multi') this.channels.forEach((c) => c.rec && tracks.push({ name: c.name, rec: c.rec }));
        const frame = e.frameIn(0.15);
        // in multitraccia il master parte dopo quanto il limiter lo ritarda: tracce allineate
        const lat = modeSel.value === 'multi' ? e.masterLatency || 0 : 0;
        tracks.forEach((t, i) => t.rec.start(frame + (i === 0 ? lat : 0)));
        session = { tracks, format: fmtSel.value, multi: modeSel.value === 'multi', started: new Date() };
        rec.classList.add('on');
        fmtSel.disabled = modeSel.disabled = true;
        t0 = performance.now();
        timer = setInterval(() => {
          const s = Math.floor((performance.now() - t0) / 1000);
          rec.textContent = `■ ${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
        }, 250);
      } else {
        clearInterval(timer);
        rec.classList.remove('on');
        rec.textContent = '● REC';
        fmtSel.disabled = modeSel.disabled = false;
        const s = session;
        session = null;
        const frame = e.frameIn(0.2);
        const lat = s.multi ? e.masterLatency || 0 : 0;
        const chunks = await Promise.all(s.tracks.map((t, i) => t.rec.stop(frame + (i === 0 ? lat : 0))));
        const sr = e.ctx.sampleRate;
        const stamp = stampOf(s.started);
        const label = { '16': '16bit', '24': '24bit', '32f': '32float' }[s.format];
        if (!s.multi) {
          const blob = encodeWav(chunks[0], sr, s.format);
          download(blob, `openmixer-${stamp}-${label}.wav`);
          this.toast(`Registrazione salvata: WAV ${label}, ${sr} Hz (${(blob.size / 1048576).toFixed(1)} MB)`);
        } else {
          this.toast('Preparazione delle tracce…');
          const used = new Set();
          const files = s.tracks.map((t, i) => {
            let base = `${String(i).padStart(2, '0')}-${safeName(t.name)}`;
            while (used.has(base)) base += '_';
            used.add(base);
            return { name: `${base}.wav`, blob: encodeWav(chunks[i], sr, s.format) };
          });
          const zip = await makeZip(files);
          download(zip, `openmixer-${stamp}-multitraccia-${label}.zip`);
          this.toast(`${files.length} tracce allineate salvate in ZIP (${(zip.size / 1048576).toFixed(1)} MB) · ${sr} Hz`);
        }
      }
    });

    $('#save').addEventListener('click', () => {
      download(new Blob([JSON.stringify(this.serialize(), null, 2)], { type: 'application/json' }), 'scena-openmixer.json');
    });
    const load = $('#load-file');
    $('#load').addEventListener('click', () => load.click());
    load.addEventListener('change', async () => {
      const f = load.files[0];
      if (!f) return;
      if (this.loadScene(await f.text())) this.toast('Scena caricata');
      else this.toast('File di scena non valido');
      load.value = '';
    });
    $('#reset').addEventListener('click', () => {
      if (!confirmReset()) return;
      [...this.channels].forEach((c) => this.removeChannel(c));
      this.nextId = 1;
      for (let i = 0; i < 4; i++) this.addChannel();
      Object.values(this.master.c).forEach((c) => c.reset());
    });
  }

  // ---------- MIDI ----------
  setupMidi() {
    const status = $('#midi-status');
    const learnBtn = $('#learn');
    const outSel = $('#midi-out');
    const midi = (this.midi = new Midi({
      onStatus: (txt, ok) => { status.textContent = txt; status.classList.toggle('ok', ok); },
      onOutputs: (outs, current) => {
        outSel.innerHTML = '<option value="">MIDI out: spento</option>' +
          outs.map((o) => `<option value="${o.id}">➜ ${o.name.replace(/</g, '&lt;')}</option>`).join('');
        outSel.value = current ? current.id : '';
        outSel.disabled = outs.length === 0;
      },
      onMessage: (key, val) => {
        status.dataset.last = `${key} = ${Math.round(val * 127)}`;
        status.classList.add('blink');
        clearTimeout(this._blink);
        this._blink = setTimeout(() => status.classList.remove('blink'), 80);
      },
    }));
    const markMapped = () => {
      const ids = midi.mappedIds();
      document.querySelectorAll('[data-cid]').forEach((el) => el.classList.toggle('mapped', ids.has(el.dataset.cid)));
    };
    midi.onLearned = (id, key) => {
      document.querySelectorAll('.learn-target').forEach((el) => el.classList.remove('learn-target'));
      markMapped();
      this.toast(`Assegnato ${key} → ${id}`);
    };
    learnBtn.addEventListener('click', () => {
      midi.learning = !midi.learning;
      midi.target = null;
      learnBtn.classList.toggle('on', midi.learning);
      document.body.classList.toggle('learning', midi.learning);
      document.querySelectorAll('.learn-target').forEach((el) => el.classList.remove('learn-target'));
      markMapped();
      if (midi.learning) this.toast('MIDI Learn: clicca un controllo, poi muovi il controller. Canc = elimina assegnazione');
    });
    // In modalità learn, il clic seleziona il controllo invece di muoverlo
    document.addEventListener('pointerdown', (e) => {
      if (!midi.learning) return;
      const el = e.target.closest('[data-cid]');
      if (!el) return;
      e.preventDefault();
      e.stopPropagation();
      document.querySelectorAll('.learn-target').forEach((x) => x.classList.remove('learn-target'));
      el.classList.add('learn-target');
      midi.target = el.dataset.cid;
    }, true);
    document.addEventListener('click', (e) => {
      if (midi.learning && e.target.closest('[data-cid]')) { e.preventDefault(); e.stopPropagation(); }
    }, true);
    document.addEventListener('keydown', (e) => {
      if (midi.learning && midi.target && (e.key === 'Delete' || e.key === 'Backspace')) {
        midi.clearFor(midi.target);
        markMapped();
        this.toast('Assegnazione MIDI eliminata');
      }
      if (e.key === 'Escape' && midi.learning) learnBtn.click();
    });
    $('#midi-clear').addEventListener('click', () => { midi.clearAll(); markMapped(); this.toast('Tutte le assegnazioni MIDI eliminate'); });
    outSel.addEventListener('change', () => {
      midi.setOutput(outSel.value);
      if (outSel.value) { midi.sendAll(); this.toast('Uscita MIDI attiva: canale MIDI = numero del canale, master = canale 16'); }
    });
    onAnyChange((c) => midi.sendControl(c));
    midi.init().then(markMapped);
  }

  toast(msg) {
    const t = document.createElement('div');
    t.className = 'toast';
    t.textContent = msg;
    $('#toasts').append(t);
    setTimeout(() => t.classList.add('out'), 3200);
    setTimeout(() => t.remove(), 3700);
  }
}

const COLLECTIONS = { OpenMixer: 'Brani OpenMixer', DrumAPPBass: 'Groove da DrumAPPBass' };
function demoOptions(songs, label) {
  const esc = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const groups = new Map();
  for (const s of songs) {
    const c = s.collection || 'OpenMixer';
    if (!groups.has(c)) groups.set(c, []);
    groups.get(c).push(s);
  }
  return [...groups].map(([c, list]) => `<optgroup label="${esc(COLLECTIONS[c] || c)}">` +
    list.map((s) => `<option value="${s.id}">${esc(label(s))}</option>`).join('') + '</optgroup>').join('');
}

let demoIndexPromise = null;
function loadDemoIndex() {
  demoIndexPromise ??= fetch(new URL('demo/index.json', location.href)).then((r) => r.json()).then((j) => j.songs);
  return demoIndexPromise;
}

function stampOf(d) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}
function safeName(s) {
  return (s || 'Canale').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-').slice(0, 24) || 'Canale';
}

function confirmReset() { return window.confirm('Ripristinare il mixer? Canali e impostazioni torneranno ai valori iniziali.'); }

function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.append(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

const app = new App();
window.openMixer = app; // utile per debug dalla console

async function boot(withDemo) {
  $('#start').disabled = $('#start-demo').disabled = true;
  try {
    const demoId = $('#splash-demo').value;
    await app.start();
    $('#splash').remove();
    if (withDemo && (await app.loadDemo(demoId))) app.playDemo();
  } catch (err) {
    $('#start').disabled = $('#start-demo').disabled = false;
    $('#splash-err').textContent = 'Errore di avvio: ' + err.message;
    console.error(err);
  }
}
$('#start').addEventListener('click', () => boot(false));
// Finché il mixer non è avviato, un file trascinato non deve aprirsi in una scheda di Chrome
const preStart = (e) => { if (!document.body.classList.contains('running')) e.preventDefault(); };
window.addEventListener('dragover', preStart);
window.addEventListener('drop', (e) => {
  if (document.body.classList.contains('running')) return;
  e.preventDefault();
  $('#splash-err').textContent = 'Prima premi «▶ Apri il mixer», poi trascina di nuovo i file sulla pagina.';
});
$('#start-demo').addEventListener('click', () => boot(true));
$('#start-demo').focus();
// Elenco demo nella schermata iniziale; ?demo=id (es. ?demo=strada-maestra) preseleziona un brano
loadDemoIndex().then((songs) => {
  const want = new URLSearchParams(location.search).get('demo');
  const sel = $('#splash-demo');
  sel.innerHTML = demoOptions(songs, (s) => `${s.title} — ${s.genre}, ${s.bpm} BPM`);
  if (songs.some((s) => s.id === want)) sel.value = want;
}).catch(() => { $('.demo-pick').hidden = true; });

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
