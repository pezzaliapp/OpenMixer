"""Genera le demo multitraccia di OpenMixer (composizioni originali, pubblico dominio CC0).

Uso:   python3 demo/genera-demo.py            (richiede numpy, scipy e ffmpeg)
Crea:  demo/<id>/NN-nome.mp3, demo/<id>/demo.json e demo/index.json
"""
import json, os, subprocess
import numpy as np
import scipy.signal as ss

SR = 44100
HERE = os.path.dirname(os.path.abspath(__file__))


# ---------------------------------------------------------------- strumenti di base
def mtof(m): return 440 * 2 ** ((m - 69) / 12)

class Song:
    def __init__(self, bpm, bars, seed):
        self.bpm, self.bars = bpm, bars
        self.beat = 60 / bpm
        self.n = int(round(bars * 4 * self.beat * SR))
        self.rng = np.random.default_rng(seed)
    def t(self, bar, beat): return (bar * 4 + beat) * self.beat
    def track(self): return np.zeros(self.n)
    def add(self, buf, sig, t):
        i = int(round(t * SR))
        if i >= len(buf) or i < 0: return
        j = min(len(buf), i + len(sig)); buf[i:j] += sig[: j - i]
    def noise(self, n): return self.rng.uniform(-1, 1, n)

def ar(n, a, r):
    """inviluppo con attacco lineare e decadimento esponenziale"""
    a = max(1, int(a * SR)); e = np.ones(n)
    e[:a] = np.linspace(0, 1, a); e[a:] = np.exp(-np.arange(n - a) / (r * SR))
    return e
def fade(sig, ms=4):
    k = min(len(sig), int(ms / 1000 * SR)); sig[-k:] *= np.linspace(1, 0, k); return sig
def saw(f, n, ph=0.0): return 2 * ((np.arange(n) / SR * f + ph) % 1) - 1
def sq(f, n, duty=0.5): return np.where((np.arange(n) / SR * f) % 1 < duty, 1.0, -1.0)
def lp(x, fc, o=2): return ss.sosfilt(ss.butter(o, min(fc, SR / 2.2), 'low', fs=SR, output='sos'), x)
def hp(x, fc, o=2): return ss.sosfilt(ss.butter(o, fc, 'high', fs=SR, output='sos'), x)
def bp(x, lo, hi, o=2): return ss.sosfilt(ss.butter(o, [lo, hi], 'band', fs=SR, output='sos'), x)
def sweep_sin(f_of_t):
    return np.sin(2 * np.pi * np.cumsum(f_of_t) / SR)

def kick(song, length=0.45, f0=48, punch=110, decay=7, click=0.3):
    n = int(length * SR); tt = np.arange(n) / SR
    return sweep_sin(f0 + punch * np.exp(-tt * 28)) * np.exp(-tt * decay) + click * np.exp(-tt * 300) * song.noise(n)
def snare(song, tone=190, length=0.3, snap=1.4):
    n = int(length * SR); tt = np.arange(n) / SR
    return np.sin(2 * np.pi * tone * tt) * np.exp(-tt * 25) * 0.6 + bp(song.noise(n), 1500, 9000) * np.exp(-tt * 16) * snap
def clap(song, length=0.25):
    n = int(length * SR); tt = np.arange(n) / SR
    out = np.zeros(n)
    for d in (0, 0.011, 0.022):
        k = int(d * SR); m = n - k
        out[k:] += bp(song.noise(m), 900, 3200) * np.exp(-np.arange(m) / SR * (22 if d == 0.022 else 80))
    return out
def hat(song, open_=False, bright=7000):
    n = int((0.35 if open_ else 0.06) * SR); tt = np.arange(n) / SR
    return hp(song.noise(n), bright, 4) * np.exp(-tt * (9 if open_ else 70)) * 0.6
def piano_note(m, dur, vel=1.0):
    """pianoforte semplice: parziali leggermente inarmoniche con decadimento diverso"""
    n = int((dur + 0.6) * SR); tt = np.arange(n) / SR; f = mtof(m); out = np.zeros(n)
    for k in range(1, 9):
        fk = f * k * np.sqrt(1 + 0.0004 * k * k)
        if fk > SR / 2.5: break
        out += np.sin(2 * np.pi * fk * tt) * (0.9 ** k) / k ** 0.6 * np.exp(-tt * (1.2 + 0.9 * k))
    out *= np.minimum(1, tt / 0.004) * vel
    rel = int(dur * SR)
    out[rel:] *= np.exp(-np.arange(n - rel) / (0.08 * SR))
    return out
def vinyl(song, n):
    crack = np.zeros(n)
    pos = song.rng.integers(0, n, size=int(n / SR * 22))
    crack[pos] = song.rng.uniform(-1, 1, len(pos)) * song.rng.uniform(0.2, 1, len(pos))
    crack = hp(crack, 1500)
    hiss = lp(hp(song.noise(n), 3000), 9000) * 0.05
    return crack + hiss


def export(folder, meta, stems):
    out = os.path.join(HERE, folder); os.makedirs(out, exist_ok=True)
    tracks = []
    mix = 0
    for i, (label, x, peak_db) in enumerate(stems, 1):
        x = x / (np.max(np.abs(x)) + 1e-9) * 10 ** (peak_db / 20)
        mix = mix + x
        slug = label.lower().replace(' ', '-').replace('&', 'e').replace('à', 'a')
        fname = f'{i:02d}-{slug}.mp3'
        pcm = (np.clip(x, -1, 1) * 32767).astype('<i2').tobytes()
        subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-f', 's16le', '-ar', str(SR), '-ac', '1', '-i', '-',
                        '-c:a', 'libmp3lame', '-b:a', '128k', os.path.join(out, fname)], input=pcm, check=True)
        tracks.append({'file': fname, 'name': label})
    meta = {**meta, 'license': 'CC0 1.0', 'author': 'PezzaliApp / OpenMixer', 'tracks': tracks}
    json.dump(meta, open(os.path.join(out, 'demo.json'), 'w'), ensure_ascii=False, indent=2)
    print(f"{meta['title']}: {len(tracks)} tracce, {meta['duration']:.1f} s, picco somma {20*np.log10(np.max(np.abs(mix))):.1f} dBFS")
    return meta


# ---------------------------------------------------------------- 1 · Prima Luce (pop, 112 BPM)
def prima_luce():
    s = Song(112, 16, 7)
    CH = [[57, 60, 64], [53, 57, 60], [48, 52, 55], [55, 59, 62]]   # Lam Fa Do Sol
    ROOT = [45, 41, 48, 43]
    drums, bass, pad, lead, perc = (s.track() for _ in range(5))
    K, S = kick(s), snare(s)
    for bar in range(16):
        for b8 in range(8):
            s.add(drums, hat(s, b8 == 7) * (0.9 if b8 % 2 == 0 else 0.6), s.t(bar, b8 / 2))
        if bar < 4:
            if bar % 2: s.add(drums, K * 0.8, s.t(bar, 0))
            continue
        for b in ((0, 2.5) if bar % 2 == 0 else (0, 1.75, 2.5)): s.add(drums, K, s.t(bar, b))
        for b in (1, 3): s.add(drums, S, s.t(bar, b))
        if bar == 15:
            for k in range(4): s.add(drums, S * (0.4 + 0.15 * k), s.t(bar, 3 + k * 0.25))
    for bar in range(4, 16):
        r = ROOT[bar % 4]
        for b, iv, d in [(0, 0, .45), (.75, 0, .2), (1.5, 0, .4), (2.5, 12, .2), (3, 0, .3), (3.5, 7, .3)]:
            n = int(d * SR); f = mtof(r + iv)
            x = saw(f, n) * 0.6 + np.sin(2 * np.pi * f * np.arange(n) / SR)
            s.add(bass, lp(x, 900) * ar(n, 0.004, d * 0.7), s.t(bar, b))
    bar_n = int(4 * s.beat * SR)
    for bar in range(16):
        n = bar_n + int(0.25 * SR); x = np.zeros(n)
        for m in CH[bar % 4]:
            for det in (-0.08, 0.08): x += saw(mtof(m + det), n, s.rng.random())
        x = lp(x, 1800 if bar >= 4 else 1100)
        e = np.minimum(1, np.arange(n) / (0.25 * SR)) * np.minimum(1, (n - np.arange(n)) / (0.3 * SR))
        s.add(pad, x * e, s.t(bar, 0))
    P1 = [(0, 0, 76, 1.5), (0, 1.5, 74, .5), (0, 2, 72, 1), (0, 3, 69, 1), (1, 0, 72, 1.5), (1, 1.5, 69, .5), (1, 2, 67, 2),
          (2, 0, 67, 1), (2, 1, 69, 1), (2, 2, 72, 1), (2, 3, 76, 1), (3, 0, 74, 3), (3, 3, 71, 1)]
    P2 = [(0, 0, 81, 1), (0, 1, 79, .5), (0, 1.5, 76, 1.5), (0, 3, 74, 1), (1, 0, 72, 1), (1, 1, 74, 1), (1, 2, 72, .5),
          (1, 2.5, 69, 1.5), (2, 0, 67, .5), (2, .5, 69, .5), (2, 1, 72, 1), (2, 2, 74, 1), (2, 3, 76, 1),
          (3, 0, 74, 1.5), (3, 1.5, 72, .5), (3, 2, 69, 2)]
    for start, ph in ((4, P1), (8, P2), (12, P1)):
        for b, beat, m, d in ph:
            n = int(d * s.beat * SR * 0.95); tt = np.arange(n) / SR
            f = mtof(m) * (1 + 0.004 * np.sin(2 * np.pi * 5.5 * tt) * np.minimum(1, tt / 0.3))
            phs = 2 * np.pi * np.cumsum(f) / SR
            x = np.sin(phs) + 0.35 * np.sin(2 * phs) + 0.09 * ss.square(phs)
            e = np.minimum(1, tt / 0.015) * np.exp(-tt * 1.2) * np.minimum(1, (n - np.arange(n)) / (0.03 * SR))
            s.add(lead, lp(x, 4500) * e, s.t(start + b, beat))
    for bar in range(4, 16):
        for k in range(16):
            n = int(0.05 * SR)
            s.add(perc, bp(s.noise(n), 4000, 12000) * np.exp(-np.arange(n) / SR * 60) * (1 if k % 2 else 0.45), s.t(bar, k / 4))
        if bar % 2: s.add(perc, clap(s) * 0.9, s.t(bar, 3.5))
    return export('prima-luce',
                  {'id': 'prima-luce', 'title': 'Prima Luce', 'genre': 'Pop', 'bpm': 112, 'key': 'La minore', 'duration': s.n / SR},
                  [('Batteria', drums, -7), ('Basso', bass, -8), ('Accordi', pad, -14), ('Melodia', lead, -11), ('Percussioni', perc, -16)])


# ---------------------------------------------------------------- 2 · Strada Maestra (rap boom bap, 88 BPM)
def strada_maestra():
    s = Song(88, 16, 21)
    SW = 0.18  # swing sulle sedicesime
    def t16(bar, k): return s.t(bar, k / 4 + (SW / 4 if k % 2 else 0))
    # Do minore: Dom – Lab – Fam – Sol
    CH = [[60, 63, 67, 70], [56, 60, 63, 67], [53, 56, 60, 63], [55, 59, 62, 65]]
    ROOT = [36, 32, 29, 31]
    drums, b808, piano, hook, fx = (s.track() for _ in range(5))
    K = kick(s, 0.5, 45, 140, 9, 0.5)
    SN = snare(s, 210, 0.35, 1.6)
    SN[:int(0.25 * SR)] += clap(s) * 0.7
    full = lambda bar: bar >= 2
    for bar in range(16):
        if full(bar):
            pat = [0, 7, 10] if bar % 2 == 0 else [0, 3, 10, 14]
            for k in pat: s.add(drums, K * (1 if k in (0, 10) else 0.75), t16(bar, k))
            for k in (4, 12): s.add(drums, SN, t16(bar, k))
            if bar % 4 == 3: s.add(drums, SN * 0.35, t16(bar, 15))
        for k in range(16):
            if not full(bar) and k % 2: continue
            v = 0.55 if k % 4 == 0 else 0.38 if k % 2 == 0 else 0.25
            s.add(drums, hat(s, False, 8000) * v, t16(bar, k))
    # 808 con glide e leggera saturazione
    for bar in range(2, 16):
        r = ROOT[bar % 4]
        notes = [(0, 0, 1.4), (1.75, 0, 0.6), (2.5, 0, 1.0), (3.5, 12 if bar % 2 else 7, 0.45)]
        for b, iv, d in notes:
            n = int(d * s.beat * SR); tt = np.arange(n) / SR
            f = mtof(r + iv) * (1 + 0.5 * np.exp(-tt * 40))
            x = np.tanh(2.2 * sweep_sin(f)) * ar(n, 0.003, d * s.beat * 0.9)
            s.add(b808, fade(x), t16(bar, int(b * 4)))
    # piano: accordi spezzati malinconici
    for bar in range(16):
        ch = CH[bar % 4]
        for b, idx, d, v in [(0, None, 1.5, 0.9), (1.5, 2, .5, .5), (2, 1, 1, .55), (3, 3, .75, .5), (3.5, 2, .5, .4)]:
            ms = ch if idx is None else [ch[idx] + 12]
            for m in ms: s.add(piano, piano_note(m, d * s.beat, v), t16(bar, int(b * 4)))
    piano = lp(piano, 3800)
    # hook: campanella sintetica, entra alla battuta 8
    H = [(0, 0, 75, .5), (0, .75, 74, .25), (0, 1, 72, .5), (0, 2, 67, 1), (1, 0, 68, .5), (1, .75, 67, .25), (1, 1, 63, 1.5),
         (2, 0, 65, .5), (2, .5, 67, .5), (2, 1, 68, .5), (2, 2, 72, 1.25), (3, 0, 71, .5), (3, .5, 67, .5), (3, 1, 62, 2)]
    for start in (8, 12):
        for b, beat, m, d in H:
            n = int((d * s.beat + 0.8) * SR); tt = np.arange(n) / SR; f = mtof(m)
            x = (np.sin(2 * np.pi * f * tt) + 0.5 * np.sin(2 * np.pi * f * 3.01 * tt) * np.exp(-tt * 6)
                 + 0.25 * np.sin(2 * np.pi * f * 5.4 * tt) * np.exp(-tt * 12)) * np.exp(-tt * 2.2) * np.minimum(1, tt / 0.002)
            s.add(hook, x, s.t(start + b, beat))
    # vinile e FX: fruscio continuo, colpi di nastro e riser prima del ritornello
    fx += vinyl(s, s.n)
    rn = int(4 * s.beat * SR); tt = np.arange(rn) / SR
    riser = bp(s.noise(rn), 800, 6000) * (tt / tt[-1]) ** 2
    s.add(fx, riser * 0.6, s.t(7, 0))
    for bar in (0, 8):
        n = int(1.2 * SR); tt = np.arange(n) / SR
        s.add(fx, sweep_sin(900 * np.exp(-tt * 3) + 60) * np.exp(-tt * 3) * 0.35, s.t(bar, 0))
    return export('strada-maestra',
                  {'id': 'strada-maestra', 'title': 'Strada Maestra', 'genre': 'Rap / Hip hop (strumentale)', 'bpm': 88,
                   'key': 'Do minore', 'duration': s.n / SR},
                  [('Batteria', drums, -5), ('808', b808, -13), ('Piano', piano, -8), ('Hook', hook, -12), ('Vinile e FX', fx, -17)])


# ---------------------------------------------------------------- 3 · Notte Elettrica (house, 124 BPM)
def notte_elettrica():
    s = Song(124, 16, 33)
    # Re minore: Rem7 – Sib maj7 – Fa – Do
    CH = [[62, 65, 69, 72], [58, 62, 65, 69], [60, 65, 69, 72], [60, 64, 67, 72]]
    ROOT = [38, 34, 41, 36]
    kickt, perc, bass, chords, arp = (s.track() for _ in range(5))
    K = kick(s, 0.38, 50, 120, 9, 0.25)
    for bar in range(16):
        for b in range(4): s.add(kickt, K, s.t(bar, b))
        if bar >= 4:
            for b in (1, 3): s.add(perc, clap(s) * 0.9, s.t(bar, b))
        for b in range(4):
            s.add(perc, hat(s, True, 6500) * 0.5, s.t(bar, b + 0.5))
            if bar >= 8:
                for k in (0.25, 0.75): s.add(perc, hat(s, False, 9000) * 0.3, s.t(bar, b + k))
    # basso in levare
    for bar in range(4, 16):
        r = ROOT[bar % 4]
        for b in range(4):
            for off, iv in ((0.5, 0), (0.75, 12 if b == 3 else 0)):
                n = int(0.22 * s.beat * 4 * SR / 4 * 1.0) + 2000; f = mtof(r + iv)
                x = saw(f, n) * 0.5 + sq(f, n) * 0.3
                x = lp(x, 650) * ar(n, 0.002, 0.08)
                s.add(bass, fade(x), s.t(bar, b + off))
    # accordi stab filtrati (si aprono nella seconda metà)
    for bar in range(16):
        ch = CH[bar % 4]
        cut = 900 + 2400 * max(0, (bar - 4) / 11)
        for b in (0.5, 1.75, 2.5, 3.5):
            n = int(0.35 * SR); x = np.zeros(n)
            for m in ch:
                for det in (-0.1, 0.1): x += saw(mtof(m + det), n, s.rng.random())
            s.add(chords, lp(x, cut) * ar(n, 0.004, 0.12), s.t(bar, b))
    # arpeggio in sedicesimi dalla battuta 8
    for bar in range(8, 16):
        ch = CH[bar % 4]
        seq = [ch[0] + 12, ch[1] + 12, ch[2] + 12, ch[3] + 12, ch[2] + 12, ch[1] + 12, ch[0] + 24, ch[2] + 12]
        for k in range(16):
            n = int(0.18 * SR); m = seq[k % 8]
            x = sq(mtof(m), n, 0.3) * 0.6 + saw(mtof(m) * 1.005, n) * 0.4
            s.add(arp, lp(x, 2600 + 1600 * np.sin(k / 16 * np.pi)) * ar(n, 0.002, 0.06), s.t(bar, k / 4))
    # eco semplice sull'arpeggio (3/16)
    d = int(0.75 * s.beat * SR)
    echo = np.zeros_like(arp); echo[d:] = arp[:-d] * 0.35; echo[2 * d:] += arp[:-2 * d] * 0.15
    arp = arp + lp(echo, 2500)
    return export('notte-elettrica',
                  {'id': 'notte-elettrica', 'title': 'Notte Elettrica', 'genre': 'House / Elettronica', 'bpm': 124,
                   'key': 'Re minore', 'duration': s.n / SR},
                  [('Cassa', kickt, -6), ('Percussioni', perc, -10), ('Basso', bass, -9), ('Accordi', chords, -10), ('Arpeggio', arp, -13)])


if __name__ == '__main__':
    songs = [prima_luce(), strada_maestra(), notte_elettrica()]
    path = os.path.join(HERE, 'index.json')
    old = json.load(open(path))['songs'] if os.path.exists(path) else []
    mine = [{**{k: m[k] for k in ('id', 'title', 'genre', 'bpm', 'key')}, 'collection': 'OpenMixer'} for m in songs]
    ids = {m['id'] for m in mine}
    json.dump({'songs': mine + [o for o in old if o['id'] not in ids]}, open(path, 'w'), ensure_ascii=False, indent=2)
    print('indice scritto:', [m['id'] for m in songs])
