# Sanftweg – Fahrradnavi mit Höhenmeter-Optimum

Ein Fahrrad-Routenplaner auf Basis von OpenStreetMap. Er rechnet nicht nur „mit“ oder
„ohne Berge“, sondern sucht das **beste Verhältnis zwischen Distanz und Höhenmetern** und
exportiert das Ergebnis als **GPX-Datei** für Garmin, Wahoo, Komoot, OsmAnd & Co.

![Screenshot: Zuffenhausen → Leutershausen](docs/screenshot.jpg)

## Das Problem

Gängige Planer bieten meist nur einen Schalter „Höhenmeter reduzieren / steile Anstiege
meiden“. Dann wird jeder Berg um fast jeden Preis umfahren, und die Strecke wird oft
viel länger. Gewünscht ist meist etwas dazwischen: *„Ein paar Kilometer mehr sind okay,
wenn dafür der große Anstieg wegfällt – aber nicht 30 km Umweg für 50 Hm.“*

## Die Lösung

1. **Variantenfeld statt Einzelroute.** Für Start → Ziel werden nacheinander mehrere
   Routen mit unterschiedlicher „Bergscheu“ berechnet:
   - Valhalla (FOSSGIS) mit `use_hills` von 1 (Berge egal) bis 0 (maximal flach) und
     unterschiedlicher Straßenvorliebe,
   - eine **Umgehungssuche**, die die größten Anstiege der direkten Route erkennt und
     gezielt links und rechts daran vorbei routet (in mehreren Abständen),
   - **Korridore** links und rechts der Luftlinie, die ganz andere Täler finden,
   - optional BRouter mit verschiedenen `uphillcost`-Werten.
2. **Einheitliche Bewertung.** Jede Variante wird mit demselben Höhenmodell neu
   ausgewertet (Glättung über 150 m, Hysterese 3 m). Ermittelt werden Höhenmeter,
   maximale Steigung (100-m-Fenster), steile Höhenmeter und die Fahrzeit aus einem
   physikalischen Leistungsmodell (Rollwiderstand, Luftwiderstand, Hangabtrieb,
   Fitness-Leistung, E-Bike-Unterstützung bis 25 km/h).
3. **Pareto-Front.** Verworfen wird jede Variante, zu der es eine andere gibt, die
   gleichzeitig kürzer **und** flacher ist. Übrig bleiben die sinnvollen Kompromisse.
4. **Persönliches Optimum.** Aus der Front wählt eine Kostenfunktion:

   ```
   Kosten = km + w · (Hm + Steil-Hm) / 100
   ```

   `w` stellst du mit einem Regler ein: *„100 Hm weniger sind mir bis zu X km Umweg
   wert“*. Der Regler reicht von 0 (kürzeste) über ≈ 1,4 (ausgewogen) bis „flachste um
   jeden Preis“. Optional zählen Höhenmeter über einer Steilheitsschwelle mehrfach,
   gewichtet mit Steigung/Schwelle (bei Schwelle 8 %: eine 16-%-Rampe zählt dreifach).
5. **Harte Grenzen.** Mit **Höhenmeter-Limit** und **maximalem Umweg (%)** lässt sich
   der Lösungsraum zusätzlich begrenzen. Liegt das Limit zwischen zwei bekannten
   Varianten, rechnet die App per **Bisektion** über `use_hills` gezielt Zwischenvarianten
   nach.

6. **Nachoptimierung bei jeder Regleränderung.** Die Regler wählen nicht nur aus, sie lösen
   echtes Neurouting aus: Um die gerade gewählte Route werden ihre größten verbliebenen
   Anstiege in neuen Abständen umfahren (bisherige Umgehungen bleiben erhalten). Das
   wirkt wie eine lokale Suche und ist auf 24 Zusatzanfragen je Start/Ziel begrenzt.

Eine **Leiste unter dem Regler** zeigt, in welchem Reglerbereich welche Route gewinnt und
wo der Regler tatsächlich umschaltet; ein Klick springt in den Bereich.

Das Abwägungs-Diagramm zeigt alle Varianten (x: Distanz, y: Höhenmeter), die Pareto-Front
und die Linie gleicher Bewertung, auf der die Empfehlung liegt. Jede Variante lässt sich per
Klick (Diagramm, Liste oder Karte) auch manuell wählen.

## Funktionen

- Planer im Stil gängiger Tourenplaner: Sportart (Fahrrad, Rennrad, Gravel, E-Bike),
  Fitness, Ortssuche mit Vorschlägen (Photon), Klick in die Karte, ziehbare Marker,
  Zwischenziele, Richtung umkehren
- Karte: OSM Standard, CyclOSM, OpenTopoMap; Route nach Steigung eingefärbt,
  Alternativen grau
- Höhenprofil mit Steigungsfarben, Hover synchron zur Karte
- Wegtypen und Beläge der gewählten Route
- **GPX-Export** (GPX 1.1, Track mit Höhen, Start/Ziel/Zwischenziele als Wegpunkte,
  optional `<rte>`)
- Teilbare Links: der komplette Planungszustand steht im URL-Hash
- Mobile Ansicht

## Schnellstart

Voraussetzung: Node.js ≥ 22.12

```bash
npm install
npm run dev        # http://localhost:5181
npm test           # Unit-Tests des Rechenkerns
npm run build      # Produktions-Build nach dist/ (mit CSP)
```

## Architektur

```
src/
  core/          UI-freier, getesteter Rechenkern
    elevation.ts   Profil, Glättung, Höhenmeter (Hysterese), Steigungen
    optimize.ts    Pareto-Front, Kostenfunktion, Grenzen, Bisektion
    detours.ts     Anstiegserkennung, Umgehungspunkte
    timeModel.ts   Leistungsmodell → Fahrzeit
    gpx.ts         GPX-1.1-Erzeugung
    geo.ts         Haversine, Polyline, Interpolation, Routenvergleich
    wayTypes.ts    OSM-/Valhalla-Attribute → Wegtyp/Belag
  api/           Anbindung Valhalla, BRouter, Photon (serielle Warteschlange, Retry)
  components/    React-UI (Leaflet-Karte, Profil, Diagramm, Panels)
  state/         URL-Zustand
```

### Eigene Server

Die öffentlichen Instanzen sind Gemeinschaftsressourcen mit Fair-Use-Regeln. Für
regelmäßige Nutzung empfiehlt sich ein eigener Valhalla- oder BRouter-Server
([Valhalla Docker](https://github.com/gis-ops/docker-valhalla),
[BRouter](https://github.com/abrensch/brouter)). Die URLs lassen sich per `.env`
setzen (siehe `.env.example`); die Content-Security-Policy übernimmt sie beim Build
automatisch.

## Grenzen und Ideen

- Der öffentliche BRouter-Server bricht lange Routen bei hoher Last ab
  („thread-priority-watchdog“). Deshalb ist BRouter optional; Valhalla ist der Standard.
- Korridore werden nur für Routen ohne Zwischenziele erzeugt.
- Höhendaten stammen aus den DEMs der Routing-Server (SRTM-basiert, ~30–90 m Raster).
  Höhenmeter können daher um einige Prozent von anderen Apps abweichen.
- Ideen: Rundtouren, Turn-by-Turn-Navigation, GPX-Import, eigene Profile.

## Daten & Lizenzen

- Code: MIT (siehe [LICENSE](LICENSE))
- Karten- und Wegedaten © [OpenStreetMap-Mitwirkende](https://www.openstreetmap.org/copyright), ODbL
- Routing: [Valhalla](https://github.com/valhalla/valhalla) (FOSSGIS-Instanz),
  [BRouter](https://brouter.de); Suche: [Photon](https://photon.komoot.io)
- Kartenstile: OSM Standard, [CyclOSM](https://www.cyclosm.org),
  [OpenTopoMap](https://opentopomap.org) (CC-BY-SA)

Sicherheit: siehe [SECURITY.md](SECURITY.md).
