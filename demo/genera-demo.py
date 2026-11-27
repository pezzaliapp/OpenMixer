# Genera la demo "Prima Luce" (composizione originale, licenza CC0) in 5 tracce separate.
import numpy as np, scipy.signal as ss, subprocess, json, os, sys

SR = 44100
BPM = 112
BEAT = 60 / BPM
BARS = 16
N = int(round(BARS * 4 * BEAT * SR))
rng = np.random.default_rng(7)
OUT = sys.argv[1]
os.makedirs(OUT, exist_ok=True)

def mtof(m): return 440 * 2 ** ((m - 69) / 12)
def t_of(bar, beat): return (bar * 4 + beat) * BEAT
def env_ad(n, a, d):
    a = max(1, int(a * SR)); e = np.ones(n)
    e[:a] = np.linspace(0, 1, a)
    e[a:] = np.exp(-np.arange(n - a) / (d * SR))
    return e
def add(buf, sig, t):
    i = int(t * SR)
    if i >= len(buf): return
    j = min(len(buf), i + len(sig)); buf[i:j] += sig[: j - i]
def saw(f, n, phase=0):
    t = np.arange(n) / SR
    return 2 * ((t * f + phase) % 1) - 1
def lp(x, fc, order=2): return ss.sosfilt(ss.butter(order, fc, 'low', fs=SR, output='sos'), x)
def hp(x, fc, order=2): return ss.sosfilt(ss.butter(order, fc, 'high', fs=SR, output='sos'), x)
def bp(x, lo, hi): return ss.sosfilt(ss.butter(2, [lo, hi], 'band', fs=SR, output='sos'), x)

# Progressione: Am – F – C – G
CHORDS = [[57, 60, 64], [53, 57, 60], [48, 52, 55], [55, 59, 62]]
ROOTS = [45, 41, 48, 43]

# ---------------- Batteria (cassa, rullante, charleston) ----------------
def kick():
    n = int(0.45 * SR); t = np.arange(n) / SR
    f = 48 + 110 * np.exp(-t * 28)
    ph = 2 * np.pi * np.cumsum(f) / SR
    return np.sin(ph) * np.exp(-t * 7) + 0.3 * np.exp(-t * 300) * rng.uniform(-1, 1, n)
def snare():
    n = int(0.3 * SR); t = np.arange(n) / SR
    body = np.sin(2 * np.pi * 190 * t) * np.exp(-t * 25) * 0.6
    noise = bp(rng.uniform(-1, 1, n), 1500, 9000) * np.exp(-t * 16)
    return body + noise * 1.4
def hat(open_=False):
    n = int((0.35 if open_ else 0.06) * SR); t = np.arange(n) / SR
    return hp(rng.uniform(-1, 1, n), 7000, 4) * np.exp(-t * (9 if open_ else 70)) * 0.6

drums = np.zeros(N)
K, S = kick(), snare()
for bar in range(BARS):
    intro = bar < 4
    for b8 in range(8):
        beat = b8 / 2
        open_ = (b8 % 2 == 1) and (b8 == 7)
        add(drums, hat(open_) * (0.9 if b8 % 2 == 0 else 0.6), t_of(bar, beat))
    if intro:
        if bar % 2 == 1: add(drums, K * 0.8, t_of(bar, 0))
        continue
    for beat in (0, 2.5) if bar % 2 == 0 else (0, 1.75, 2.5):
        add(drums, K, t_of(bar, beat))
    for beat in (1, 3):
        add(drums, S, t_of(bar, beat))
    if bar == BARS - 1:  # rullata finale
        for k in range(4): add(drums, S * (0.4 + 0.15 * k), t_of(bar, 3 + k * 0.25))

# ---------------- Basso ----------------
bass = np.zeros(N)
for bar in range(4, BARS):
    root = ROOTS[bar % 4]
    pattern = [(0, 0, .45), (0.75, 0, .2), (1.5, 0, .4), (2.5, 12, .2), (3, 0, .3), (3.5, 7, .3)]
    for beat, iv, dur in pattern:
        n = int(dur * SR); f = mtof(root + iv)
        s = saw(f, n) * 0.6 + np.sin(2 * np.pi * f * np.arange(n) / SR)
        s = lp(s, 900) * env_ad(n, 0.004, dur * 0.7)
        add(bass, s, t_of(bar, beat))

# ---------------- Accordi (pad) ----------------
pad = np.zeros(N)
bar_n = int(4 * BEAT * SR)
for bar in range(BARS):
    n = bar_n + int(0.25 * SR)
    s = np.zeros(n)
    for m in CHORDS[bar % 4]:
        for det in (-0.08, 0.08):
            s += saw(mtof(m + det), n, rng.random())
    s = lp(s, 1800 if bar >= 4 else 1100)
    e = np.minimum(1, np.arange(n) / (0.25 * SR)) * np.minimum(1, (n - np.arange(n)) / (0.3 * SR))
    add(pad, s * e, t_of(bar, 0))

# ---------------- Melodia ----------------
lead = np.zeros(N)
PHRASE = [  # (battuta nella frase, tempo, nota MIDI, durata in battiti)
    (0, 0, 76, 1.5), (0, 1.5, 74, .5), (0, 2, 72, 1), (0, 3, 69, 1),
    (1, 0, 72, 1.5), (1, 1.5, 69, .5), (1, 2, 67, 2),
    (2, 0, 67, 1), (2, 1, 69, 1), (2, 2, 72, 1), (2, 3, 76, 1),
    (3, 0, 74, 3), (3, 3, 71, 1),
]
PHRASE2 = [
    (0, 0, 81, 1), (0, 1, 79, .5), (0, 1.5, 76, 1.5), (0, 3, 74, 1),
    (1, 0, 72, 1), (1, 1, 74, 1), (1, 2, 72, .5), (1, 2.5, 69, 1.5),
    (2, 0, 67, .5), (2, .5, 69, .5), (2, 1, 72, 1), (2, 2, 74, 1), (2, 3, 76, 1),
    (3, 0, 74, 1.5), (3, 1.5, 72, .5), (3, 2, 69, 2),
]
for start, phrase in ((4, PHRASE), (8, PHRASE2), (12, PHRASE)):
    for b, beat, m, dur in phrase:
        n = int(dur * BEAT * SR * 0.95); t = np.arange(n) / SR
        vib = 1 + 0.004 * np.sin(2 * np.pi * 5.5 * t) * np.minimum(1, t / 0.3)
        f = mtof(m) * vib
        ph = 2 * np.pi * np.cumsum(f) / SR
        s = np.sin(ph) + 0.35 * np.sin(2 * ph) + 0.18 * ss.square(ph) * 0.5
        e = np.minimum(1, t / 0.015) * np.exp(-t * 1.2) * np.minimum(1, (n - np.arange(n)) / (0.03 * SR))
        add(lead, lp(s, 4500) * e, t_of(start + b, beat))

# ---------------- Percussioni (shaker + clap) ----------------
perc = np.zeros(N)
for bar in range(4, BARS):
    for k in range(16):
        n = int(0.05 * SR); t = np.arange(n) / SR
        s = bp(rng.uniform(-1, 1, n), 4000, 12000) * np.exp(-t * 60) * (1 if k % 2 else 0.45)
        add(perc, s, t_of(bar, k / 4))
    if bar % 2 == 1:
        for d in (0, 0.012, 0.024):
            n = int(0.2 * SR); t = np.arange(n) / SR
            add(perc, bp(rng.uniform(-1, 1, n), 900, 3000) * np.exp(-t * 22) * 0.9, t_of(bar, 3.5) + d)

STEMS = [
    ('01-batteria', 'Batteria', drums, -7),
    ('02-basso', 'Basso', bass, -8),
    ('03-accordi', 'Accordi', pad, -14),
    ('04-melodia', 'Melodia', lead, -11),
    ('05-percussioni', 'Percussioni', perc, -16),
]
manifest = {'title': 'Prima Luce', 'bpm': BPM, 'license': 'CC0 1.0', 'tracks': []}
for fname, label, x, peak_db in STEMS:
    x = x / (np.max(np.abs(x)) + 1e-9) * 10 ** (peak_db / 20)
    pcm = (np.clip(x, -1, 1) * 32767).astype('<i2').tobytes()
    out = os.path.join(OUT, fname + '.mp3')
    subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-f', 's16le', '-ar', str(SR), '-ac', '1', '-i', '-',
                    '-c:a', 'libmp3lame', '-b:a', '128k', out], input=pcm, check=True)
    manifest['tracks'].append({'file': fname + '.mp3', 'name': label})
    print(fname, os.path.getsize(out) // 1024, 'KB')
# mix completo di riferimento
mix = sum(x / (np.max(np.abs(x)) + 1e-9) * 10 ** (p / 20) for _, _, x, p in STEMS)
print('mix peak dBFS', round(20 * np.log10(np.max(np.abs(mix))), 1), 'durata', round(N / SR, 2), 's')
json.dump(manifest, open(os.path.join(OUT, 'demo.json'), 'w'), ensure_ascii=False, indent=2)
