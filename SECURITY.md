# Sicherheit

## Grundsätze

- **Keine Secrets.** Die App nutzt ausschließlich öffentliche, schlüssellose OSM-Dienste
  (Valhalla/FOSSGIS, BRouter, Photon, Kachelserver). Im Repository und im Frontend-Bundle
  gibt es keine API-Keys oder Tokens. `.env*` ist in `.gitignore`; `.env.example` enthält
  nur optionale Server-URLs.
- **Content-Security-Policy** im Produktions-Build: Skripte nur von der eigenen Origin,
  Netzwerkzugriffe nur zu den konfigurierten Routing-/Suchdiensten, Bilder nur von den
  Kachelservern, keine Formulare, keine Plugins.
- **Untrusted Input:** URL-Hash, Suchergebnisse und Server-Antworten werden validiert bzw.
  begrenzt (Koordinatenbereiche, Längen, Typprüfung). Externe Texte werden nur über React
  (escaped) gerendert, nie per `innerHTML`. GPX-Ausgabe ist XML-escaped, Dateinamen sind
  bereinigt.
- **Datenschutz:** Keine Cookies, kein Tracking, keine eigene Datenhaltung. Anfragen an die
  Dienste gehen ohne Credentials und mit `strict-origin`-Referrer. Start/Ziel werden nur an
  die Routing- und Suchdienste übermittelt.
- **Fair Use:** Anfragen an öffentliche Server laufen strikt seriell mit Pause und
  begrenzten Wiederholungen.
- **CI:** Typprüfung, Tests, Build, `npm audit` (Produktion), Gitleaks-Secret-Scan über die
  gesamte Historie; Dependabot für npm und GitHub Actions.

## Schwachstellen melden

Bitte **kein** öffentliches Issue, sondern über
[GitHub Security Advisories](../../security/advisories/new) dieses Repositorys melden.
