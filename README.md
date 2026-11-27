# LewNet

**Modulare Verwaltungsplattform** mit Nutzersystem, Lizenzverwaltung, Kontakten, Inventar und einer
Excel-ähnlichen Tabellenkalkulation mit Echtzeit-Zusammenarbeit – als eine Anwendung, die Sie selbst
betreiben (Docker oder Node.js) und über Module, Rollen, eigene Felder und eine REST-API an Ihre
Abläufe anpassen.

![Dashboard](docs/screenshots/dashboard.webp)

## Funktionen

**Nutzersystem & Administration**
- Anmeldung mit Sitzungen, optionaler **Zwei-Faktor-Authentifizierung** (TOTP, Wiederherstellungscodes),
  Kontosperre nach Fehlversuchen, Passwort-vergessen-Ablauf, erzwungene Passwortänderung
- Benutzer einladen (Einladungslink per E-Mail), Registrierung optional, Sitzungen verwalten
- **Rollen & Rechte** (Administrator, Manager, Benutzer, Betrachter + eigene Rollen) mit feingranularen Berechtigungen
- **API-Tokens** pro Benutzer mit eingeschränkten Rechten und Ablaufdatum
- **Zusatzfelder** (eigene Felder) für Lizenzen, Produkte, Organisationen, Personen und Geräte
- Anhänge, Benachrichtigungen, globale Suche (Strg+K), **Audit-Protokoll** mit Änderungsdetails
- Module einzeln ein-/ausschaltbar, Plattformname, Akzentfarbe, Sprache (Deutsch/Englisch), Hell/Dunkel

**Lizenzverwaltung**
- Produkte (Fremdsoftware und **eigene Produkte**) und Lizenzen: erworbene (eingehend) und vergebene (an Kunden)
- Status automatisch: gültig, **läuft bald ab**, abgelaufen, gekündigt, widerrufen …
- Kosten pro Zeitraum → **Jahreskosten**, Kündigungsfristen, automatische Verlängerung, Plätze & Zuweisungen
- **Erinnerungen** an Abläufe und Kündigungsfristen (Benachrichtigung + E-Mail)
- **Lizenzschlüssel-Generator** mit Vorlagen (z. B. `LN-XXXX-XXXX-XXXX`)
- **Öffentliche Lizenz-API** für eigene Software: Aktivieren, Prüfen, Deaktivieren pro Gerät, mit
  Ed25519-signierten Tokens zur Offline-Prüfung ([Integration](docs/API.md#öffentliche-lizenz-api))
- Import/Export (CSV, Excel)

![Lizenzen](docs/screenshots/lizenzen.webp)

**Verwaltung**
- **Kontakte**: Organisationen (Kunden, Lieferanten, Partner) und Ansprechpartner
- **Inventar**: Geräte mit Kategorie, Status, Standort, Seriennummer, Zuordnung, Garantie-Erinnerung
- Listen mit Suche, Filtern, Sortierung, Import und Export

**Tabellen (Excel-System)**
- Tabellenkalkulation im Browser mit **über 170 Funktionen** (SUMME, WENN, SVERWEIS, XVERWEIS, SUMMEWENNS,
  Datums-, Text-, Finanz- und Statistikfunktionen) in **deutscher Schreibweise** (`=SUMME(A1;2,5)`)
- **Echtzeit-Zusammenarbeit**: mehrere Personen bearbeiten gleichzeitig, mit sichtbarer Auswahl der anderen
- Mehrere Tabellenblätter, blattübergreifende Bezüge, Zahlenformate (Währung, Prozent, Datum …),
  Formatierung, Rahmen, fixierte Zeilen/Spalten, Sortieren, Ausfüllen von Reihen, Suchen & Ersetzen
- Rückgängig/Wiederholen, Zwischenablage kompatibel mit Excel, Versionen (Zwischenstände wiederherstellen)
- **Import und Export von Excel-Dateien (.xlsx)** und CSV, Freigabe an Personen oder alle
- Vorlagen, u. a. eine **Lizenzübersicht mit Live-Daten** aus der Lizenzverwaltung und eine Inventarliste

![Tabellen-Editor](docs/screenshots/tabellen.webp)

Die Oberfläche ist responsiv und funktioniert auch auf Tablet und Smartphone:

<img src="docs/screenshots/mobil.webp" alt="Mobilansicht" width="560">

## Schnellstart

### Mit Docker (empfohlen)

```bash
docker compose up -d
```

Danach `http://localhost:3000` öffnen – beim ersten Aufruf führt LewNet durch die Ersteinrichtung
(Administrator-Konto anlegen). Daten liegen im Docker-Volume `lewnet-data`.

Ohne Compose:

```bash
docker build -t lewnet .
```

```bash
docker run -d --name lewnet -p 3000:3000 -v lewnet-data:/data lewnet
```

### Mit Node.js

Voraussetzung: Node.js 22.12 oder neuer.

```bash
npm ci
```

```bash
npm run build
```

```bash
npm start
```

Die Konfiguration erfolgt über Umgebungsvariablen oder eine `.env`-Datei – siehe
[`.env.example`](.env.example). Ohne Angaben nutzt LewNet SQLite im Ordner `./data`.
PostgreSQL und MySQL/MariaDB werden ebenfalls unterstützt.

Betrieb hinter einem Reverse Proxy, HTTPS, Datenbanken, Backups und Updates: [docs/BETRIEB.md](docs/BETRIEB.md).

## Entwicklung

```bash
npm install
```

```bash
npm run dev
```

startet API-Server (Port 3000, mit Neustart bei Änderungen) und Web-Frontend (Vite, Port 5173).
Geöffnet wird `http://localhost:5173`.

| Befehl | Zweck |
| --- | --- |
| `npm run dev` | Entwicklungsmodus (Server + Frontend) |
| `npm test` | Tests (Formel-Engine, Server-API, Kollaboration) |
| `npm run typecheck` | TypeScript-Prüfung aller Pakete |
| `npm run build` | Produktions-Build (Frontend + Server-Bundle) |
| `npm run cli -- <befehl>` | Verwaltungsbefehle, z. B. `create-admin`, `reset-password`, `list-users` |

### Aufbau

```
apps/server        API-Server (Fastify, Knex, WebSocket), Module unter src/modules/*
apps/web           Web-Oberfläche (React, Vite, Tailwind CSS, TanStack Query)
packages/shared    Gemeinsamer Code: Rechte, Typen und die Tabellen-/Formel-Engine
docs/              Betrieb, API und Modulentwicklung
```

Die Formel-Engine (Tokenizer, Parser, ~170 Funktionen, Abhängigkeitsgraph, Zahlenformate,
Dokument-Operationen mit Transformation für die Zusammenarbeit) läuft identisch im Browser und
auf dem Server – der Server berechnet z. B. Werte für die API und den Excel-Export.

## Erweitern

- **Module**: Neue Bereiche (z. B. Verträge, Tickets) werden als Modul mit eigenen Routen, Rechten,
  Datenbank-Migrationen, Einstellungen, Jobs, Suche und Dashboard-Kacheln angelegt –
  siehe [docs/MODULE.md](docs/MODULE.md).
- **REST-API & API-Tokens**: Alle Funktionen der Oberfläche sind per API erreichbar –
  siehe [docs/API.md](docs/API.md).
- **Zusatzfelder** und **Rollen** lassen sich ohne Programmierung in der Oberfläche anlegen.

## Dokumentation

- [Betrieb & Installation](docs/BETRIEB.md)
- [REST-API und öffentliche Lizenz-API](docs/API.md)
- [Module entwickeln](docs/MODULE.md)
