"""Converte le demo drum+bass di DrumAPPBass (pezzaliapp/DrumAPPBass, licenza MIT) in demo
multitraccia per OpenMixer, usando la sintesi ORIGINALE di DrumAPPBass (funzioni estratte da app.js)
renderizzata offline in Chrome.

Uso:  python3 tools/import-drumappbass.py /percorso/DrumAPPBass
Requisiti: playwright (con Chrome/Chromium), ffmpeg.
"""
import asyncio, json, os, re, subprocess, sys, base64
import numpy as np
from playwright.async_api import async_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = sys.argv[1]
CHROME = os.environ.get('CHROME_PATH')
SR = 44100

DEMOS = [  # file, id, titolo, genere, tonalità
    ('demo-bass-funk.json', 'dab-funk', 'Funk in Mi minore', 'Funk', 'Mi minore'),
    ('demo-bass-house.json', 'dab-house', 'House + Bass', 'House', 'La minore'),
    ('demo-bass-onedrop.json', 'dab-onedrop', 'Reggae One-drop', 'Reggae', 'La minore'),
    ('demo-bass-boombap.json', 'dab-boombap', 'Boom Bap + Bass', 'Hip hop', 'Re minore'),
    ('demo-bass-trap.json', 'dab-trap', 'Trap 808 Bass', 'Trap', 'Fa minore'),
    ('demo-bass-synthwave.json', 'dab-synthwave', 'Synthwave', 'Synthwave', 'Si minore'),
    ('demo-bass-synthpop.json', 'dab-synthpop', 'Synth-Pop', 'Synth-pop', 'Do minore'),
    ('demo-bass-neosoul.json', 'dab-neosoul', 'Neo-Soul', 'Neo-soul', 'Fa# minore'),
    ('demo-bass-dub.json', 'dab-dub', 'Dub Rolling', 'Dub', 'Sol minore'),
]
# Tracce di DrumAPPBass: 0 kick 1 snare 2 hihat 3 openhat 4 clap 5 tom 6 rim 7 cow
STEMS = [('Cassa', [0], 0.0), ('Rullante e clap', [1, 4], 0.0), ('Charleston', [2, 3], 0.3),
         ('Percussioni', [5, 6, 7], 0.2), ('Basso', 'bass', 0.0)]

def extract_js():
    js = open(os.path.join(SRC, 'app.js'), encoding='utf-8').read()
    def block(start, end):
        a = js.index(start); b = js.index(end, a); return js[a:b]
    parts = [
        block('const PERFORMANCE_MODES = {', 'const PERFORMANCE_MODE_KEYS'),
        block('const NOTE_NAMES =', '// ============'),
        block('function makeDriveCurve(', '/** Applica bassParams'),
        block('const semi = s =>', '/** Ritorna il nodo di uscita'),
        block('function playKick(', 'const VOICES = {'),
        block('function playBassNote(', '// ============================================================\n  // 6)'),
    ]
    return '\n'.join(parts)

RENDER = r"""
window.renderStem = async function (demo, which, seed) {
  // PRNG deterministico per humanize / probability / rumore
  let s = seed >>> 0;
  const rand = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  const bpm = demo.bpm, swing = demo.swing || 0, humanize = !!demo.humanize;
  const L = demo.patternLength || 16, sps = 60 / bpm / 4;
  const seq = demo.songSequence || ['A'];
  const loopSec = seq.length * L * sps;
  const tail = 2.5;
  const ctx = new OfflineAudioContext(1, Math.ceil((loopSec + tail) * %SR%), %SR%);
  audioCtx = ctx;
  noiseBuffer = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
  const nd = noiseBuffer.getChannelData(0); for (let i = 0; i < nd.length; i++) nd[i] = rand() * 2 - 1;
  const swingOff = (i) => (i % 2 === 1 && swing > 0 ? (swing / 100) * sps * 0.5 : 0);
  const bus = ctx.createGain(); bus.connect(ctx.destination);
  if (which === 'bass') {
    const b = demo.bass;
    bassParams = Object.assign({ volume: 0.75, cutoff: 0.5, resonance: 3, envAmount: 0.5, decay: 150, drive: 0.2, pan: 0 }, b.trackParams);
    performanceMode = demo.performanceMode || 'classic';
    bassLastVoice = null;
    bassFilter = ctx.createBiquadFilter(); bassFilter.type = 'lowpass'; bassFilter.frequency.value = 800; bassFilter.Q.value = bassParams.resonance;
    const drive = ctx.createWaveShaper(); drive.curve = makeDriveCurve(bassParams.drive); drive.oversample = '2x';
    const g = ctx.createGain(); g.gain.value = bassParams.volume * (demo.masterBass ?? 0.8);
    bassFilter.connect(drive).connect(g).connect(bus);
    bassPanner = null;
    seq.forEach((pid, bar) => {
      const pat = b.patterns[pid] || [];
      for (let i = 0; i < L; i++) {
        const cell = pat[i]; if (!cell) continue;
        const t = bar * L * sps + i * sps + swingOff(i) + (humanize ? (rand() - 0.5) * 0.012 : 0);
        const hv = humanize ? (rand() - 0.5) * 0.15 : 0;
        const prev = pat[(i - 1 + L) % L];
        playBassNote(Math.max(0, t), { note: cell.note, vel: Math.max(0.05, Math.min(1, cell.vel + hv)), len: cell.len,
          durationSec: Math.max(0.05, (cell.len || 0.5) * sps), accent: cell.accent,
          slideFromVoice: !!(prev && prev.slide) && !(bar === 0 && i === 0), willSlideNext: !!cell.slide });
      }
    });
  } else {
    const ids = ['kick','snare','hihat','openhat','clap','tom','rim','cow'];
    const VO = { kick: playKick, snare: playSnare, hihat: playHihat, openhat: playOpenhat, clap: playClap, tom: playTom, rim: playRim, cow: playCow };
    for (const ti of which) {
      const tp = demo.trackParams[ti];
      if (tp.mute) continue;
      const g = ctx.createGain(); g.gain.value = tp.volume * (demo.masterDrum ?? 0.9); g.connect(bus);
      trackOutNode = g;
      seq.forEach((pid, bar) => {
        const pat = (demo.patterns[pid] || [])[ti] || [];
        for (let i = 0; i < L; i++) {
          const cell = pat[i]; if (!cell) continue;
          if (cell.prob < 100 && rand() * 100 >= cell.prob) continue;
          const ht = humanize ? (rand() - 0.5) * 0.012 : 0, hv = humanize ? (rand() - 0.5) * 0.15 : 0;
          const ratch = cell.ratch || 1, gap = (sps * 0.9) / ratch;
          for (let r = 0; r < ratch; r++) {
            const t = bar * L * sps + i * sps + swingOff(i) + (cell.nudge || 0) / 1000 + ht + r * gap;
            VO[ids[ti]](Math.max(0, t), { trackIdx: ti, pitch: tp.pitch, decayMul: tp.decay,
              vel: Math.max(0.05, Math.min(1, cell.vel + hv)) * (r === 0 ? 1 : 0.7) });
          }
        }
      });
    }
  }
  const out = (await ctx.startRendering()).getChannelData(0);
  // loop senza stacchi: la coda oltre la fine del giro viene sommata all'inizio
  const n = Math.round(loopSec * ctx.sampleRate), res = new Float32Array(n);
  res.set(out.subarray(0, n));
  for (let i = n; i < out.length; i++) res[i - n] += out[i];
  const bytes = new Uint8Array(res.buffer); let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return { b64: btoa(bin), seconds: loopSec };
};
"""

PAGE = """<!DOCTYPE html><html><body><script>
let audioCtx, noiseBuffer, bassFilter, bassPanner, bassParams, bassLastVoice, performanceMode, trackOutNode;
function trackOut() { return trackOutNode; }
function bassIn() { return bassFilter; }
function getPerfMode() { return PERFORMANCE_MODES[performanceMode] || PERFORMANCE_MODES.classic; }
function sendBassMidi() {} function sendMidiForTrack() {}
%LIB%
%RENDER%
</script></body></html>"""

async def main():
    html = PAGE.replace('%LIB%', extract_js()).replace('%RENDER%', RENDER.replace('%SR%', str(SR)))
    tmp = '/tmp/dab-render.html'; open(tmp, 'w').write(html)
    index_path = os.path.join(ROOT, 'demo', 'index.json')
    index = json.load(open(index_path))
    index['songs'] = [s for s in index['songs'] if not s['id'].startswith('dab-')]
    async with async_playwright() as p:
        b = await p.chromium.launch(**({'executable_path': CHROME} if CHROME else {}))
        pg = await b.new_page()
        errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
        await pg.goto('file://' + tmp)
        if errs: raise SystemExit(errs)
        for i, (fname, did, title, genre, key) in enumerate(DEMOS):
            demo = json.load(open(os.path.join(SRC, 'examples', fname)))
            stems = []
            for k, (label, which, pan) in enumerate(STEMS):
                r = await pg.evaluate('([d, w, s]) => renderStem(d, w, s)', [demo, which, 1000 + i * 10 + k])
                x = np.frombuffer(base64.b64decode(r['b64']), dtype='<f4').astype(np.float64)
                stems.append((label, x, pan)); secs = r['seconds']
            peak = np.max(np.abs(sum(x for _, x, _ in stems)))
            gain = 10 ** (-3 / 20) / max(peak, 1e-9)  # stesso guadagno per tutte: il bilanciamento di DrumAPPBass resta
            out = os.path.join(ROOT, 'demo', did); os.makedirs(out, exist_ok=True)
            tracks = []
            for k, (label, x, pan) in enumerate(stems, 1):
                if np.max(np.abs(x)) < 1e-4: continue  # traccia vuota in questa demo
                slug = label.lower().replace(' ', '-')
                f = f'{k:02d}-{slug}.mp3'
                pcm = (np.clip(x * gain, -1, 1) * 32767).astype('<i2').tobytes()
                subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-f', 's16le', '-ar', str(SR), '-ac', '1', '-i', '-',
                                '-c:a', 'libmp3lame', '-b:a', '128k', os.path.join(out, f)], input=pcm, check=True)
                tracks.append({'file': f, 'name': label, 'pan': pan})
            meta = {'id': did, 'title': title, 'genre': genre, 'bpm': demo['bpm'], 'key': key, 'duration': secs,
                    'collection': 'DrumAPPBass', 'source': f'https://github.com/pezzaliapp/DrumAPPBass/blob/main/examples/{fname}',
                    'license': 'MIT', 'author': 'PezzaliApp / DrumAPPBass', 'tracks': tracks}
            json.dump(meta, open(os.path.join(out, 'demo.json'), 'w'), ensure_ascii=False, indent=2)
            index['songs'].append({k: meta[k] for k in ('id', 'title', 'genre', 'bpm', 'key', 'collection')})
            print(f'{title}: {len(tracks)} tracce, {secs:.1f} s')
        await b.close()
    json.dump(index, open(index_path, 'w'), ensure_ascii=False, indent=2)

asyncio.run(main())
