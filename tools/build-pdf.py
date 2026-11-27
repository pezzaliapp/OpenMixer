"""Genera docs/Guida-OpenMixer.pdf a partire da guida.html.

Requisiti: pip install playwright pyphen beautifulsoup4 pypdf && playwright install chromium
Uso:       python3 tools/build-pdf.py
"""
import asyncio, copy, io, os, re, sys
import pyphen
from bs4 import BeautifulSoup, NavigableString
from pypdf import PdfReader, PdfWriter
from playwright.async_api import async_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SITE = 'https://www.alessandropezzali.it/OpenMixer/'
OUT = os.path.join(ROOT, 'docs', 'Guida-OpenMixer.pdf')
CHROME = os.environ.get('CHROME_PATH')  # facoltativo
EDITION = 'Edizione 1.0 · novembre 2026'

hy = pyphen.Pyphen(lang='it_IT', left=2, right=3)
WORD = re.compile(r"[A-Za-zÀ-ÿ]{7,}")
NOHY = {'OpenMixer', 'Firefox', 'Chrome', 'Safari', 'Android', 'Behringer', 'Focusrite', 'Scarlett', 'Steinberg',
        'Arturia', 'BeatStep', 'nanoKONTROL', 'MIDImix', 'GitHub', 'Windows'}

def hyphenate(soup, root):
    """Inserisce trattini morbidi (&shy;): il browser va a capo con «-» solo dove serve."""
    for node in root.find_all(string=True):
        if node.find_parent(['h1', 'h2', 'h3', 'code', 'kbd', 'style', 'script']) or node.find_parent(class_=['btn', 'chain']):
            continue
        new = WORD.sub(lambda m: m.group(0) if m.group(0) in NOHY or re.search(r'[a-z][A-Z]', m.group(0)) else hy.inserted(m.group(0), hyphen='\u00ad'), str(node))
        if new != str(node):
            node.replace_with(NavigableString(new))

CSS = r"""
@page { size: A4; margin: 20mm 19mm 22mm 19mm; }
* { box-sizing: border-box; }
html { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
body { margin: 0; font: 10.2pt/1.55 'Inter', 'DejaVu Sans', sans-serif; color: #1d232b; }
p, li, td { text-align: justify; hyphens: manual; }
th, td { text-align: left; }
td strong { font-weight: inherit; }
a { color: #1769aa; text-decoration: none; }
code { font: 9pt 'DejaVu Sans Mono', monospace; background: #eef1f4; padding: 0 3px; border-radius: 3px; }

/* --- sommario --- */
.toc-page { page-break-after: always; }
.toc-page h1 { font-size: 26pt; margin: 0 0 4mm; letter-spacing: -.5px; }
.toc-page .lead { font-size: 11.5pt; color: #4a5562; margin-bottom: 9mm; }
.applink { margin: -3mm 0 9mm; padding: 4mm 5mm; border-radius: 2.5mm; background: #0f1a24; border-left: 1.6mm solid #2fd27a; display: flex; flex-direction: column; gap: 1mm; }
.applink-label { font: 700 7.5pt 'DejaVu Sans Mono', monospace; letter-spacing: 2px; text-transform: uppercase; color: #9fd8ff; }
.applink a { font: 700 15pt 'Inter'; color: #ffffff; text-decoration: none; }
.applink-note { font-size: 8.8pt; color: #9aa6b5; text-align: left; }
.toc-title { font: 700 9pt 'Inter'; letter-spacing: 2px; text-transform: uppercase; color: #7a8796; margin-bottom: 3mm; }
.toc { width: 100%; border-collapse: collapse; }
.toc td { padding: 2.6mm 0; border-bottom: 1px solid #e3e7ec; font-size: 11pt; text-align: left; }
.toc .n { width: 13mm; font: 700 12pt 'DejaVu Sans Mono', monospace; color: #e0a526; }
.toc .p { width: 12mm; text-align: right; font: 600 10.5pt 'DejaVu Sans Mono', monospace; color: #5d6977; }
.toc-strip { display: flex; gap: 2mm; margin-top: 12mm; }
.toc-strip span { flex: 1; height: 3mm; border-radius: 1mm; }

/* --- titoli di sezione come canali di una console --- */
h2 { break-after: avoid; page-break-after: avoid; margin: 10mm 0 6mm; padding: 4.5mm 5mm 4.5mm 22mm; position: relative;
     background: linear-gradient(90deg, #141920, #1f2731); color: #f1f4f7; font: 700 16pt 'Inter'; border-radius: 2.5mm;
     border-bottom: 1.2mm solid #2fd27a; letter-spacing: -.2px; }
h2.first { margin-top: 0; }
h2.newpage { page-break-before: always; margin-top: 0; }
h2 .num { position: absolute; left: 4.5mm; top: 50%; transform: translateY(-50%); width: 12mm; height: 9mm; border-radius: 1.5mm;
          background: #0b0e12; color: #f5b335; font: 700 13pt 'DejaVu Sans Mono', monospace; display: flex; align-items: center; justify-content: center;
          box-shadow: inset 0 0 0 .3mm #313b47; }
h2 .leds { position: absolute; right: 5mm; top: 50%; transform: translateY(-50%); display: flex; gap: 1mm; }
h2 .leds i { width: 1.6mm; height: 5mm; border-radius: .4mm; background: #2fd27a; }
h2 .leds i:nth-child(n+5) { background: #f5c542; } h2 .leds i:nth-child(7) { background: #ff4d4d; } h2 .leds i.off { background: #2b333d; }
h3 { font: 700 11.5pt 'Inter'; margin: 6mm 0 2mm; page-break-after: avoid; color: #141920; }
h3::before { content: ''; display: inline-block; width: 2.2mm; height: 2.2mm; border-radius: 50%; background: #2fd27a;
             box-shadow: 0 0 1.5mm #2fd27a; margin-right: 2.2mm; vertical-align: .3mm; }

/* --- tabelle stile rack --- */
table { width: 100%; border-collapse: collapse; margin: 3mm 0 4mm; font-size: 9.3pt; page-break-inside: auto; }
tr { page-break-inside: avoid; }
th { background: #1b222b; color: #dfe6ee; font-weight: 600; padding: 2mm 2.5mm; font-size: 8.6pt; letter-spacing: .3px; }
th:first-child { border-top-left-radius: 1.5mm; } th:last-child { border-top-right-radius: 1.5mm; }
td { padding: 2mm 2.5mm; border-bottom: .3mm solid #dfe4ea; vertical-align: top; }
tr:nth-child(even) td { background: #f5f7f9; }
td:first-child { font-weight: 600; color: #141920; }

/* --- box --- */
.tip, .warn { padding: 3mm 4mm 3mm 5mm; border-radius: 1.8mm; margin: 4mm 0; page-break-inside: avoid; position: relative; }
.tip { background: #eaf8f0; border-left: 1.4mm solid #2fd27a; }
.warn { background: #fff5dc; border-left: 1.4mm solid #f5b335; }
.chain { font: 8.8pt 'DejaVu Sans Mono', monospace; background: #0d1116; color: #59e39a; padding: 3mm 4mm; border-radius: 1.8mm;
         text-align: left; border: .4mm solid #2a333e; box-shadow: inset 0 0 3mm #000; }
.btn { display: inline-block; font: 600 8.3pt 'Inter'; background: linear-gradient(#3a4451, #232a33); color: #f1f4f7;
       border-radius: 1.2mm; padding: .1mm 1.8mm; border: .2mm solid #11161c; white-space: nowrap; }
kbd { font: 600 8.3pt 'Inter'; background: #f3f5f7; border: .3mm solid #b9c2cc; border-bottom-width: .8mm; border-radius: 1mm; padding: 0 1.5mm; }
.ex { border: .3mm solid #d7dde4; border-radius: 2mm; padding: 0 4mm 1mm; margin: 4mm 0; page-break-inside: avoid; position: relative; overflow: hidden; }
.ex::before { content: ''; position: absolute; left: 0; top: 0; bottom: 0; width: 1.4mm; background: linear-gradient(#2fd27a, #f5c542 70%, #ff4d4d); }
.ex h3 { margin-top: 3.5mm; } .ex h3::before { background: #4fb3ff; box-shadow: 0 0 1.5mm #4fb3ff; }
ol, ul { padding-left: 6mm; } li { margin-bottom: 1.2mm; }
ol.steps { counter-reset: s; list-style: none; padding-left: 0; }
ol.steps > li { counter-increment: s; position: relative; padding-left: 9mm; }
ol.steps > li::before { content: counter(s); position: absolute; left: 0; top: .2mm; width: 6mm; height: 6mm; border-radius: 50%;
     background: #1b222b; color: #f5b335; font: 700 8.5pt 'DejaVu Sans Mono', monospace; display: flex; align-items: center; justify-content: center; }
.endnote { margin-top: 10mm; padding-top: 4mm; border-top: .3mm solid #d7dde4; font-size: 8.8pt; color: #5d6977; }
"""

COVER = r"""<!DOCTYPE html><html lang="it"><head><meta charset="utf-8"><style>
@page { size: A4; margin: 0; }
html,body { margin:0; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
body { width:210mm; height:297mm; overflow:hidden; font-family:'Inter',sans-serif; color:#eef2f6;
  background: radial-gradient(120% 70% at 50% 0%, #243142 0%, #121820 55%, #0a0d11 100%); position:relative; }
.top { position:absolute; top:22mm; left:20mm; right:20mm; display:flex; justify-content:space-between; align-items:center;
  font: 600 9pt 'DejaVu Sans Mono',monospace; letter-spacing:2px; color:#7f8ea0; text-transform:uppercase; }
.top .rec { color:#ff4d4d; } .top .rec::before { content:'●'; margin-right:2mm; }
.title { position:absolute; top:46mm; left:20mm; right:20mm; }
.title .kick { font: 700 10pt 'DejaVu Sans Mono',monospace; color:#f5b335; letter-spacing:3px; text-transform:uppercase; }
.title h1 { font: 800 58pt/1 'Inter'; margin: 4mm 0 3mm; letter-spacing:-2px; }
.title h1 b { color:#4fb3ff; }
.title p { font-size: 15pt; color:#b9c5d3; margin:0; max-width:150mm; line-height:1.4; }
.title a.app { display:inline-flex; flex-direction:column; margin-top:7mm; padding:3mm 5mm; border-radius:2.5mm; text-decoration:none;
  background:#14324d; border:.4mm solid #2f6aa3; border-left:1.6mm solid #2fd27a; color:#fff; font:700 14pt 'Inter'; }
.title a.app span { font:700 7.5pt 'DejaVu Sans Mono',monospace; letter-spacing:2px; text-transform:uppercase; color:#9fd8ff; margin-bottom:1mm; }
.desk { position:absolute; left:20mm; right:20mm; top:136mm; height:110mm; border-radius:4mm;
  background: linear-gradient(#1c232c,#12171d); border:.5mm solid #2c3643; box-shadow: 0 6mm 18mm #000a, inset 0 .4mm 0 #3a4655; padding:7mm 6mm; display:flex; gap:3.2mm; }
.ch { flex:1; background:linear-gradient(#202833,#171d25); border-radius:2mm; border:.3mm solid #2a3440; position:relative; display:flex; flex-direction:column; align-items:center; padding-top:3mm; }
.ch.m { flex:1.35; border-color:#34507a; }
.knob { width:8.5mm; height:8.5mm; border-radius:50%; background:radial-gradient(circle at 35% 30%,#56616f,#1a2028 70%); border:.5mm solid #0d1015; margin-bottom:2.4mm; position:relative; }
.knob::after { content:''; position:absolute; left:50%; top:.6mm; width:.6mm; height:3mm; background:#eef2f6; transform-origin:50% 3.65mm; transform:translateX(-50%) rotate(var(--r)); border-radius:.3mm; }
.btns { display:flex; gap:1mm; margin:1mm 0 3mm; } .btns span { width:4.2mm; height:3.2mm; border-radius:.6mm; background:#2b3440; }
.btns .mu { background:#ff4d4d; } .btns .so { background:#f5c542; }
.fz { position:relative; width:100%; flex:1; margin-bottom:5mm; }
.slot { position:absolute; left:38%; top:0; bottom:0; width:1.1mm; background:#07090c; border-radius:.5mm; }
.cap { position:absolute; left:calc(38% - 3.4mm); width:7.8mm; height:4.6mm; border-radius:.7mm; top:var(--y);
  background:linear-gradient(#e4e8ed,#9aa4b1 45%,#2b3440 48%,#2b3440 52%,#9aa4b1 55%,#e4e8ed); box-shadow:0 .8mm 1.5mm #000a; }
.vu { position:absolute; right:14%; bottom:0; width:1.5mm; height:100%; display:flex; flex-direction:column-reverse; gap:.45mm; }
.vu i { height:1.6mm; border-radius:.3mm; background:#222a33; }
.vu i.g { background:#2fd27a; box-shadow:0 0 1.2mm #2fd27a; } .vu i.y { background:#f5c542; box-shadow:0 0 1.2mm #f5c542; } .vu i.r { background:#ff4d4d; box-shadow:0 0 1.2mm #ff4d4d; }
.lbl { position:absolute; bottom:1.2mm; font:600 5.5pt 'DejaVu Sans Mono',monospace; color:#7f8ea0; letter-spacing:.5px; }
.bottom { position:absolute; left:20mm; right:20mm; bottom:20mm; display:flex; justify-content:space-between; align-items:flex-end; font-size:9.5pt; color:#8d9bab; }
.bottom b { color:#eef2f6; font-weight:600; display:block; font-size:11pt; margin-bottom:1mm; }
.tags { display:flex; gap:2mm; } .tags span { border:.3mm solid #3a4757; border-radius:5mm; padding:1mm 3.5mm; font-size:8.5pt; color:#b9c5d3; }
</style></head><body>
<div class="top"><span>Mixer digitale open source</span><span class="rec">Guida all'uso</span></div>
<div class="title"><div class="kick">Manuale utente</div><h1>Open<b>Mixer</b></h1>
<p>Dal primo avvio al collegamento di microfoni, schede audio e controller MIDI. Con tre demo multitraccia (pop, rap e house) ed esercizi pratici.</p>
<a class="app" href="https://www.alessandropezzali.it/OpenMixer/"><span>Apri l'app</span>https://www.alessandropezzali.it/OpenMixer/</a></div>
<div class="desk">%STRIPS%</div>
<div class="bottom"><div><b><a href="https://www.alessandropezzali.it/OpenMixer/" style="color:#eef2f6;text-decoration:none">www.alessandropezzali.it/OpenMixer</a></b>%EDITION%</div><div class="tags"><span>Gratuito</span><span>Open source MIT</span><span>Web Audio · MIDI</span></div></div>
</body></html>"""

def strips():
    names = ['BATT', 'BASSO', 'ACCORDI', 'MELODIA', 'PERC', 'VOCE', 'MASTER']
    caps = [38, 44, 52, 30, 58, 46, 34]
    lvls = [11, 10, 7, 12, 6, 9, 12]
    rots = [[20, -30, 40, 0], [-10, 25, -40, 10], [60, -20, 0, -60], [-30, 50, 20, 0], [10, 0, -50, 70], [0, 30, -10, -20], [80, -40, 20, 0]]
    out = []
    for i, n in enumerate(names):
        knobs = ''.join(f'<div class="knob" style="--r:{r}deg"></div>' for r in rots[i])
        vu = ''.join(f'<i class="{"g" if k < 9 else "y" if k < 12 else "r"}"></i>' if k < lvls[i] else '<i></i>' for k in range(14))
        mu = ' mu' if i == 5 else ''
        so = ' so' if i == 3 else ''
        btn = '' if n == 'MASTER' else f'<div class="btns"><span class="{mu}"></span><span class="{so}"></span></div>'
        out.append(f'<div class="ch{" m" if n == "MASTER" else ""}">{knobs}{btn}<div class="fz"><div class="slot"></div>'
                   f'<div class="cap" style="--y:{caps[i]}%"></div><div class="vu">{vu}</div></div><div class="lbl">{n}</div></div>')
    return ''.join(out)

def build_body(toc_pages=None):
    src = BeautifulSoup(open(os.path.join(ROOT, 'guida.html'), encoding='utf-8').read(), 'html.parser')
    main = src.find('main')
    main.find('nav', class_='toc').decompose()
    h1 = main.find('h1').extract()
    lead = main.find('p', class_='lead').extract()
    applink = main.find('div', class_='applink')
    applink = applink.extract() if applink else None
    if applink:
        lab = applink.find('span', class_='applink-label')
        if lab: lab.string = "Apri l'app"  # niente emoji nel PDF
    for a in main.find_all('a', href=True):
        h = a['href']
        if h.startswith('#'): a.unwrap(); continue
        if not h.startswith('http'): a['href'] = SITE + h.lstrip('./')
        if a.get_text(strip=True) in ('il mixer',):
            pass
    h2s = main.find_all('h2')
    sections = []
    for i, h in enumerate(h2s):
        txt = h.get_text()
        m = re.match(r'(\d+)\.\s*(.*)', txt)
        num, title = (m.group(1), m.group(2)) if m else (str(i + 1), txt)
        sections.append(title)
        h.clear()
        h.append(BeautifulSoup(f'<span class="num">{int(num):02d}</span>{title}'
                               f'<span class="leds">{"<i></i>" * (3 + i % 4)}{"<i class=off></i>" * (7 - 3 - i % 4)}</span>', 'html.parser'))
        if i == 0: h['class'] = h.get('class', []) + ['first']
        elif i in (3, 5, 9): h['class'] = h.get('class', []) + ['newpage']
    hyphenate(src, main)
    toc_rows = ''.join(
        f'<tr><td class="n">{i+1:02d}</td><td>{t}</td><td class="p">{(toc_pages or {}).get(i, "")}</td></tr>' for i, t in enumerate(sections))
    leadtxt = hy.inserted(lead.get_text(), hyphen='\u00ad') if lead else ''
    toc = (f'<section class="toc-page"><h1>{h1.get_text()}</h1><p class="lead">{leadtxt}</p>{applink or ""}'
           f'<div class="toc-title">Sommario</div><table class="toc">{toc_rows}</table>'
           '<div class="toc-strip"><span style="background:#2fd27a"></span><span style="background:#2fd27a"></span><span style="background:#2fd27a"></span>'
           '<span style="background:#f5c542"></span><span style="background:#f5c542"></span><span style="background:#ff4d4d"></span></div></section>')
    end = ('<p class="endnote">OpenMixer è software libero con licenza MIT. Codice sorgente: '
           '<a href="https://github.com/pezzaliapp/OpenMixer">github.com/pezzaliapp/OpenMixer</a>. '
           f'Le demo sono in pubblico dominio (CC0). {EDITION}.</p>')
    html = (f'<!DOCTYPE html><html lang="it"><head><meta charset="utf-8"><title>Guida di OpenMixer</title><style>{CSS}</style></head>'
            f'<body>{toc}{main.decode_contents()}{end}</body></html>')
    return html, sections

FOOTER = """<div style="width:100%;padding:0 19mm;font:7.5pt Inter,sans-serif;color:#7a8796;display:flex;justify-content:space-between;align-items:center;">
<span><b style="color:#1d232b">Open</b><b style="color:#1769aa">Mixer</b> &nbsp;·&nbsp; Guida all'uso</span>
<span style="display:flex;gap:1.2mm;align-items:center"><i style="display:inline-block;width:5mm;height:1.2mm;background:#2fd27a;border-radius:.4mm"></i>
<i style="display:inline-block;width:3mm;height:1.2mm;background:#f5c542;border-radius:.4mm"></i>
<i style="display:inline-block;width:1.5mm;height:1.2mm;background:#ff4d4d;border-radius:.4mm"></i>
<span style="font:600 8pt 'DejaVu Sans Mono',monospace;color:#1d232b;margin-left:2mm" class="pageNumber"></span></span></div>"""

async def render(page, html, **kw):
    await page.set_content(html, wait_until='networkidle')
    await page.evaluate('document.fonts.ready')
    return await page.pdf(format='A4', print_background=True, prefer_css_page_size=True, **kw)

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(**({'executable_path': CHROME} if CHROME else {}))
        page = await b.new_page()
        cover = await render(page, COVER.replace('%STRIPS%', strips()).replace('%EDITION%', EDITION))
        opts = dict(display_header_footer=True, header_template='<span></span>', footer_template=FOOTER)
        html, sections = build_body()
        body = await render(page, html, **opts)
        # secondo passaggio: numeri di pagina reali nel sommario
        reader = PdfReader(io.BytesIO(body))
        texts = [re.sub(r'\s+', ' ', pg.extract_text() or '') for pg in reader.pages]
        toc_pages = {}
        for i, t in enumerate(sections):
            key = t[:22].replace(' ', '')
            for pn, tx in enumerate(texts[1:], start=2):
                if key in tx.replace(' ', '').replace('­', ''):
                    toc_pages[i] = pn; break
        html, _ = build_body(toc_pages)
        body = await render(page, html, **opts)
        await b.close()
    w = PdfWriter()
    for src in (cover, body):
        for pg in PdfReader(io.BytesIO(src)).pages: w.add_page(pg)
    w.add_metadata({'/Title': 'OpenMixer — Guida all\'uso', '/Author': 'PezzaliApp', '/Subject': 'Mixer digitale open source nel browser'})
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, 'wb') as f: w.write(f)
    print('PDF:', OUT, len(w.pages), 'pagine', 'sommario:', toc_pages)

asyncio.run(main())
