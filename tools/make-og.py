"""Genera le immagini di anteprima per i link condivisi (WhatsApp, Facebook, Telegram…): 1200x630.
Uso: python3 tools/make-og.py   (richiede playwright)"""
import asyncio, os, sys
from playwright.async_api import async_playwright
sys.path.insert(0, os.path.dirname(__file__))
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CHROME = os.environ.get('CHROME_PATH')

def strips():
    names = ['BATT', 'BASSO', 'ACCORDI', 'VOCE', 'MASTER']
    caps = [40, 50, 30, 46, 34]; lvls = [11, 9, 12, 8, 12]
    rots = [[20, -30, 40], [-10, 25, -40], [60, -20, 0], [-30, 50, 20], [80, -40, 20]]
    out = []
    for i, n in enumerate(names):
        knobs = ''.join(f'<div class="knob" style="--r:{r}deg"></div>' for r in rots[i])
        vu = ''.join(f'<i class="{"g" if k < 9 else "y" if k < 12 else "r"}"></i>' if k < lvls[i] else '<i></i>' for k in range(14))
        out.append(f'<div class="ch{" m" if n == "MASTER" else ""}">{knobs}<div class="fz"><div class="slot"></div>'
                   f'<div class="cap" style="--y:{caps[i]}%"></div><div class="vu">{vu}</div></div><div class="lbl">{n}</div></div>')
    return ''.join(out)

HTML = """<!DOCTYPE html><html><head><meta charset="utf-8"><style>
html,body{margin:0;width:1200px;height:630px;overflow:hidden;font-family:Inter,sans-serif;color:#eef2f6;
 background:radial-gradient(120% 90% at 20% 0%,#243142 0%,#121820 55%,#0a0d11 100%)}
.l{position:absolute;left:64px;top:70px;width:600px}
.kick{font:700 18px 'DejaVu Sans Mono',monospace;letter-spacing:5px;color:#f5b335;text-transform:uppercase}
h1{font:800 104px/1 Inter;margin:18px 0 16px;letter-spacing:-4px} h1 b{color:#4fb3ff}
p{font-size:28px;line-height:1.35;color:#b9c5d3;margin:0}
.url{position:absolute;left:64px;bottom:64px;padding:16px 24px;border-radius:12px;background:#14324d;border:2px solid #2f6aa3;border-left:10px solid #2fd27a;font:700 28px Inter}
.url span{display:block;font:700 14px 'DejaVu Sans Mono',monospace;letter-spacing:3px;color:#9fd8ff;margin-bottom:6px;text-transform:uppercase}
.desk{position:absolute;right:56px;top:60px;bottom:60px;width:430px;border-radius:18px;background:linear-gradient(#1c232c,#12171d);border:2px solid #2c3643;padding:22px 18px;display:flex;gap:12px}
.ch{flex:1;background:linear-gradient(#202833,#171d25);border-radius:10px;border:1px solid #2a3440;display:flex;flex-direction:column;align-items:center;padding-top:14px;position:relative}
.ch.m{border-color:#34507a}
.knob{width:38px;height:38px;border-radius:50%;background:radial-gradient(circle at 35% 30%,#56616f,#1a2028 70%);border:2px solid #0d1015;margin-bottom:10px;position:relative}
.knob::after{content:'';position:absolute;left:50%;top:3px;width:3px;height:13px;background:#eef2f6;transform-origin:50% 16px;transform:translateX(-50%) rotate(var(--r));border-radius:2px}
.fz{position:relative;width:100%;flex:1;margin:8px 0 26px}
.slot{position:absolute;left:36%;top:0;bottom:0;width:5px;background:#07090c;border-radius:3px}
.cap{position:absolute;left:calc(36% - 15px);width:35px;height:20px;border-radius:3px;top:var(--y);background:linear-gradient(#e4e8ed,#9aa4b1 45%,#2b3440 48%,#2b3440 52%,#9aa4b1 55%,#e4e8ed)}
.vu{position:absolute;right:12%;bottom:0;width:7px;height:100%;display:flex;flex-direction:column-reverse;gap:3px}
.vu i{flex:1;border-radius:1px;background:#222a33} .vu i.g{background:#2fd27a} .vu i.y{background:#f5c542} .vu i.r{background:#ff4d4d}
.lbl{position:absolute;bottom:8px;font:600 10px 'DejaVu Sans Mono',monospace;color:#7f8ea0;letter-spacing:1px}
.badge{display:inline-block;margin-top:22px;margin-right:8px;border:2px solid #3a4757;border-radius:30px;padding:6px 16px;font-size:18px;color:#cfd8e3}
</style></head><body>
<div class="l"><div class="kick">%KICK%</div><h1>Open<b>Mixer</b></h1><p>%SUB%</p>%BADGES%</div>
<div class="url"><span>%URLLABEL%</span>%URL%</div>
<div class="desk">%STRIPS%</div></body></html>"""

VARIANTS = {
    'og-app.png': dict(KICK='Mixer digitale open source', SUB='Gratis nel browser: microfoni, schede audio, controller MIDI, 12 demo multitraccia e registrazione WAV.',
                       URLLABEL="Apri l'app", URL='alessandropezzali.it/OpenMixer'),
    'og-guida.png': dict(KICK="Guida all'uso · PDF 17 pagine", SUB='Dal primo avvio al collegamento con microfoni, schede audio, controller MIDI e Logic Pro.',
                         URLLABEL='Guida e app', URL='alessandropezzali.it/OpenMixer'),
}

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(**({'executable_path': CHROME} if CHROME else {}))
        pg = await b.new_page(viewport={'width': 1200, 'height': 630})
        for name, v in VARIANTS.items():
            badges = ''.join(f'<span class="badge">{t}</span>' for t in ('Gratuito', 'Open source', 'Nessuna installazione'))
            html = HTML.replace('%STRIPS%', strips()).replace('%BADGES%', badges)
            for k, val in v.items(): html = html.replace(f'%{k}%', val)
            await pg.set_content(html); await pg.evaluate('document.fonts.ready')
            out = os.path.join(ROOT, 'icons', name)
            await pg.screenshot(path=out, type='png')
            print(name, os.path.getsize(out) // 1024, 'KB')
        await b.close()
asyncio.run(main())
