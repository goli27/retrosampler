# RetroSampler

Prototyp: Aus einer alten, gemeinfreien Solo-Aufnahme ein spielbares Sampling-Instrument bauen.
Die Unsauberkeiten der Aufnahme (Rauschen, Raum, Nachklang des vorigen Tons) sind gewollt.

## Ausprobieren

`dist/retrosampler.html` herunterladen und im Browser öffnen (Chrome, Safari, Firefox). Kein Server, keine Installation.

1. **Aufnahme laden:** Datei hineinziehen oder eine der Demo-Aufnahmen von Wikimedia Commons laden
   (Banjo 1917, Zither, Hawaii-Gitarre 1916).
2. **Spielen:** mit der Maus, der Computertastatur (`A`–`Ö` weiße Tasten, `W E T Z U O P` schwarze, Oktave `Y`/`X`)
   oder einem MIDI-Keyboard (Chrome/Edge). Standardmäßig ist nur der Tonumfang spielbar, der in der Aufnahme vorkommt;
   Lücken darin werden vom nächsten Nachbarton geliehen.
3. **Experimentell:** schaltet den ganzen Tonraum frei. Alles außerhalb des Originalumfangs wird per
   Tempo-Pitchshift gespielt (wie ein Band schneller oder langsamer abspielen). Dazu „Streuung“ (zufälliger Quellton)
   und „Zufall Position“.
4. **Korrigieren:** In der Snippet-Ansicht jeden erkannten Ton anhören, sperren oder um eine Oktave verschieben
   (Tonhöhenerkennung verrutscht bei alten Aufnahmen gern um eine Oktave).
5. **Export:** ZIP mit WAV-Samples und `.sfz`-Datei (Velocity-Layer, Round-Robins) für sfizz, Sforzando usw.

## Wie es funktioniert

Standard ist die **KI-Erkennung mit [Basic Pitch](https://github.com/spotify/basic-pitch)** (Spotify, Apache-2.0).
Das Modell (0,9 MB) wird beim ersten Mal von jsDelivr geladen und läuft lokal im Browser; die Audiodatei verlässt den Rechner nicht.
Vorher wird die Grundstimmung der Aufnahme geschätzt und das Audio für die Erkennung auf 440 Hz gezogen,
damit Töne einer zu schnell oder zu langsam laufenden Platte nicht zwischen den Halbtönen landen.
Gleichzeitig angeschlagene Töne werden zu Akkorden gruppiert und auf ihren obersten Ton gemappt (eigene, zuschaltbare Ebene).

Die schnelle eigene Analyse (ohne Netz, ungenauer) ist weiterhin wählbar:

`web/analysis.js`
- Heruntertakten auf ca. 11 kHz
- Toneinsätze per Spectral Flux mit adaptiver Schwelle, auf volle Abtastrate verfeinert
- Tonhöhe pro Ton per YIN in den ersten ~350 ms, Median + Streuung ergeben Tonhöhe und „Sicherheit“
- Oktavprüfung am Spektrum: erklären die Harmonischen von 2f das Spektrum genauso gut, war f eine Unterperiode
- Mehrstimmigkeit (Akkorde, Doppelgriffe) wird erkannt; diese Snippets sind standardmäßig aus, weil ihre Tonhöhe mehrdeutig ist

`web/app.js`
- pro MIDI-Taste alle brauchbaren Snippets, nach Pegel in bis zu 3 Velocity-Bänder geteilt, darin Round-Robin
- Wiedergabe direkt aus der Originaldatei (Vorlauf, Ausklang, Release einstellbar)
- SFZ/WAV/ZIP-Export ohne Bibliotheken

## Resonanzkörper (zweiter Prototyp)

`dist/resonator.html` dreht das Prinzip um: Die Taste gibt die Tonhöhe vor, die Aufnahme liefert den Klang.
Jede Taste ist eine Bank schmaler Bandpässe auf Grundton und bis zu 14 Teiltönen, durch die die Aufnahme läuft.
Es gibt keine Tonerkennung; nur die Grundstimmung der Platte wird geschätzt und ausgeglichen.
Der Pegel jedes Teiltons gleicht aus, wie viel Energie die Aufnahme dort hat, damit alle Tasten ähnlich laut sind.
Beim Tastendruck stößt ein echter Anschlag aus der Aufnahme die Filter an.
Quellen in `web/resonator/`, Demo: Vess L. Ossman, The Buffalo Rag (1906, gemeinfrei, Free Music Archive).

## Entwickeln

```
node test/analysis.test.js        # synthetischer Test der Analyse
node test/octave.test.js          # Oktavfehler bei schwachem Grundton
python3 tools/build_single.py     # web/* -> dist/retrosampler.html
python3 tools/build_resonator.py  # web/resonator/* -> dist/resonator.html
```

## Rechte

Nur gemeinfreie oder frei lizenzierte Aufnahmen verwenden. Die Demo-Links zeigen jeweils Quelle und Lizenz.
