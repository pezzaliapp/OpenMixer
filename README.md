# 🎚 OpenMixer

**Mixer audio digitale, gratuito e open source, che funziona nel browser.**
Collega microfoni, strumenti, schede audio USB e controller MIDI veri, mixa, aggiungi effetti e registra in WAV. Non serve installare niente e non ci sono costi: è solo HTML, CSS e JavaScript, pubblicabile gratis con GitHub Pages.

## 👉 [Apri OpenMixer](https://www.alessandropezzali.it/OpenMixer/)

**https://www.alessandropezzali.it/OpenMixer/** — gratuito, nessuna installazione.

---

📖 **Guida:** [online](https://www.alessandropezzali.it/OpenMixer/guida.html) · [PDF](https://www.alessandropezzali.it/OpenMixer/pdf/)
🎵 **Demo multitraccia** (brani originali in 5 tracce, pubblico dominio CC0):
[Prima Luce · pop](https://www.alessandropezzali.it/OpenMixer/?demo=prima-luce) ·
[Strada Maestra · rap](https://www.alessandropezzali.it/OpenMixer/?demo=strada-maestra) ·
[Notte Elettrica · house](https://www.alessandropezzali.it/OpenMixer/?demo=notte-elettrica)
+ 9 groove batteria+basso da [DrumAPPBass](https://github.com/pezzaliapp/DrumAPPBass) (funk, house, reggae, boom bap, trap, synthwave, synth-pop, neo-soul, dub), renderizzati con la sua sintesi originale

## ✨ Funzioni

| Sezione | Cosa fa |
|---|---|
| **Canali illimitati** | Aggiungi/rimuovi canali, rinominali, trascina un file audio su una strip |
| **Sorgenti reali** | Microfono, scheda audio USB (con scelta del singolo ingresso 1/2/…), file audio, tono di prova 440 Hz |
| **Per ogni canale** | Gain d'ingresso ±24 dB, filtro passa-alto 80 Hz, EQ a 3 bande (alti, medi parametrici 200 Hz–5 kHz, bassi), mandata riverbero, pan, Mute, Solo, fader con curva professionale, VU meter con peak hold e spia CLIP |
| **Master** | Ritorno effetti, compressore bus (soglia, ratio, make-up), limiter di sicurezza sempre attivo (picco max ≈ -0,7 dBFS), fader master, VU meter stereo |
| **Uscita reale** | Scelta della scheda/cuffia di uscita (Chrome/Edge) |
| **Registrazione** | WAV **16 bit, 24 bit o 32 bit float**; master stereo o **multitraccia** (una traccia per canale + master, allineate al campione, in un file ZIP) |
| **Integrazione con DAW** | Uscita MIDI con mappa fissa (canale MIDI = canale del mixer, CC7 fader, CC10 pan…) per usare OpenMixer come superficie di controllo di **Logic Pro** via Driver IAC; audio tra programmi con BlackHole |
| **Controller MIDI** | **MIDI Learn**: clicca un controllo e muovi un fader/knob/pulsante del controller. Supporta CC, note e pitch-bend (fader motorizzati Mackie/HUI) |
| **Scene** | Salvataggio automatico + esporta/importa la scena in JSON |
| **App installabile** | PWA: installabile su PC, tablet e telefono, funziona anche offline |

## 🔌 Collegarlo al mondo reale

1. **Microfono o strumento**: collega una scheda audio USB (es. Behringer UMC, Focusrite Scarlett, Steinberg UR) o un microfono USB. Premi **🎤 Ingressi** per autorizzare il browser e vedere i nomi dei dispositivi, poi scegli la sorgente nella strip. Con le schede multi-ingresso scegli “Solo ingresso 1”, “Solo ingresso 2”, ecc.
2. **Uscita**: scegli casse, cuffie o scheda audio dal menu 🔊 in alto.
3. **Controller MIDI** (es. Korg nanoKONTROL, Akai MIDImix, Behringer X-Touch Mini, Arturia BeatStep): collegalo via USB, premi **🎛 MIDI Learn**, clicca un controllo a schermo e muovi il controllo fisico. Le assegnazioni restano salvate. `Canc` elimina l'assegnazione selezionata, `Esc` esce dalla modalità learn.

> 💡 Usa le cuffie quando mixi un microfono dal vivo, per evitare il larsen.
> 💡 L'elaborazione del browser (cancellazione eco, riduzione rumore, guadagno automatico) è **disattivata** per avere un segnale pulito.

### Browser consigliati

| | Audio | Scelta uscita | MIDI |
|---|---|---|---|
| Chrome / Edge (desktop e Android) | ✅ | ✅ | ✅ |
| Firefox | ✅ | — | ✅ (con conferma) |
| Safari (Mac/iPhone/iPad) | ✅ | — | — |

Microfono e MIDI funzionano solo in **HTTPS** o su `localhost` (GitHub Pages è già HTTPS).

## 🚀 Pubblicazione gratuita su GitHub Pages

1. Il codice è nel repository `pezzaliapp/OpenMixer`.
2. Vai su **Settings → Pages**.
3. In *Build and deployment* scegli **Deploy from a branch**, branch **main**, cartella **/ (root)** → **Save**.
4. Dopo circa un minuto il mixer è online su `https://www.alessandropezzali.it/OpenMixer/`.

## 💻 Usarlo in locale

```bash
git clone https://github.com/pezzaliapp/OpenMixer.git
cd OpenMixer
python3 -m http.server 8080
# apri http://localhost:8080
```

Non c'è nessuna dipendenza e nessun passaggio di build.

## 🗂 Struttura

```
index.html               interfaccia
css/style.css            stile
js/app.js                avvio, barra strumenti, scene, MIDI learn
js/engine.js             motore audio: bus master, compressore, limiter, riverbero, registrazione WAV
js/mixer.js              canali, strip master, VU meter
js/controls.js           knob, fader, pulsanti (con registro per MIDI e scene)
js/midi.js               Web MIDI
js/recorder-worklet.js   cattura audio per la registrazione
sw.js, manifest.webmanifest   app installabile / offline
guida.html               guida online
docs/Guida-OpenMixer.pdf guida in PDF (rigenerabile con tools/build-pdf.py)
demo/index.json          elenco delle demo
demo/<brano>/            5 tracce MP3 (CC0) + demo.json per ogni brano
demo/genera-demo.py      script che compone e sintetizza le demo OpenMixer
tools/import-drumappbass.py  converte le demo di DrumAPPBass in tracce per OpenMixer
```

Catena del canale:
`sorgente → gain → HPF → EQ alti/medi/bassi → fader → mute/solo → pan → master` (+ mandata riverbero post-fader).

Catena master:
`somma → [compressore] → fader master → limiter → clipper morbido → uscita / registrazione`.

## 🛣 Idee per il futuro

- Gate/de-esser per canale, delay come secondo effetto
- Feedback MIDI (LED e fader motorizzati)
- Gruppi/sottogruppi e uscite multiple (monitor)
- Registrazione multitraccia

Contributi benvenuti: apri una *issue* o una *pull request*.

## 📄 Licenza

[MIT](LICENSE) © 2026 PezzaliApp
