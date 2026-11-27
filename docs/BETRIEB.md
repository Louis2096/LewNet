# Betrieb & Installation

LewNet besteht aus einem Node.js-Server, der API, Echtzeit-Verbindungen (WebSocket) und die
Weboberfläche gemeinsam auf **einem Port** ausliefert. Daten liegen in einer Datenbank
(SQLite, PostgreSQL oder MySQL/MariaDB) und im Datenverzeichnis (`DATA_DIR`, u. a. Anhänge).

- [Voraussetzungen](#voraussetzungen)
- [Installation mit Docker](#installation-mit-docker)
- [Installation mit Node.js](#installation-mit-nodejs)
- [Konfiguration](#konfiguration)
- [Reverse Proxy und HTTPS](#reverse-proxy-und-https)
- [Datenbanken](#datenbanken)
- [Datensicherung](#datensicherung)
- [Updates](#updates)
- [Verwaltungsbefehle (CLI)](#verwaltungsbefehle-cli)
- [E-Mail und Hintergrundjobs](#e-mail-und-hintergrundjobs)
- [Sicherheit](#sicherheit)

## Voraussetzungen

- Docker 24+ **oder** Node.js 22.12+ (Linux, macOS oder Windows)
- ca. 512 MB RAM, wenige hundert MB Speicher zzgl. Daten
- Für den Betrieb im Netz: ein Reverse Proxy mit HTTPS (nginx, Caddy, Traefik …)

## Installation mit Docker

```bash
docker compose up -d
```

Die `docker-compose.yml` baut das Image aus dem Quellcode und speichert alle Daten im Volume
`lewnet-data`. Einstellungen kommen aus einer optionalen `.env` neben der Compose-Datei
(Vorlage: [`.env.example`](../.env.example)); der Port lässt sich mit `LEWNET_PORT` ändern.

Mit PostgreSQL statt SQLite – in `.env`:

```ini
DATABASE_CLIENT=pg
DATABASE_URL=postgres://lewnet:lewnet@db:5432/lewnet
POSTGRES_PASSWORD=lewnet
```

```bash
docker compose --profile postgres up -d
```

Das Image läuft als unprivilegierter Benutzer `node`, enthält einen Healthcheck (`/api/health`)
und kann mit `--build-arg NODE_IMAGE=…` auf einem anderen Basis-Image (z. B. einem
Registry-Spiegel) gebaut werden.

## Installation mit Node.js

```bash
npm ci
```

```bash
npm run build
```

```bash
npm start
```

`npm start` startet `apps/server/dist/index.js`. Der Server findet die Weboberfläche
(`apps/web/dist`) automatisch. Eine `.env` im Projektverzeichnis wird beim Start gelesen.

Beispiel für einen systemd-Dienst (`/etc/systemd/system/lewnet.service`):

```ini
[Unit]
Description=LewNet
After=network.target

[Service]
Type=simple
User=lewnet
WorkingDirectory=/opt/lewnet
EnvironmentFile=/opt/lewnet/.env
ExecStart=/usr/bin/node apps/server/dist/index.js
Restart=on-failure

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl enable --now lewnet
```

## Konfiguration

Alle Variablen mit Erläuterung stehen in [`.env.example`](../.env.example). Die wichtigsten:

| Variable | Bedeutung |
| --- | --- |
| `PORT`, `HOST` | Adresse des Servers (Standard `0.0.0.0:3000`) |
| `BASE_URL` | Öffentliche Adresse, z. B. `https://lewnet.example.com` – für Links in E-Mails |
| `DATA_DIR` | Datenverzeichnis (SQLite-Datei, Anhänge) |
| `DATABASE_CLIENT`, `DATABASE_URL` | Datenbank: `sqlite` (Standard), `pg`, `mysql` |
| `TRUST_PROXY` | `true` hinter einem Reverse Proxy (richtige Client-IP, HTTPS-Erkennung) |
| `SMTP_*`, `MAIL_FROM` | E-Mail-Versand (Einladungen, Passwort-Reset, Erinnerungen) |
| `MODULES` | Feste Modulauswahl, z. B. `licenses,spreadsheets` |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | Legt beim ersten Start einen Administrator an (statt Ersteinrichtung im Browser) |

Alles Weitere – Plattformname, Firmenname, Akzentfarbe, Standardsprache, Registrierung,
Passwortregeln, Sitzungsdauer, Module, Erinnerungsfristen – stellen Administratoren in der
Oberfläche unter **Administration → Einstellungen** ein.

### Ersteinrichtung

Beim ersten Aufruf ohne Benutzer zeigt LewNet die Ersteinrichtung: Plattformname, Firmenname und
das erste Administrator-Konto. Alternativ legen `ADMIN_EMAIL`/`ADMIN_PASSWORD` den Administrator
beim Start an, oder Sie nutzen `create-admin` (siehe [CLI](#verwaltungsbefehle-cli)).

## Reverse Proxy und HTTPS

Setzen Sie hinter einem Proxy `TRUST_PROXY=true` und `BASE_URL`. Der Proxy muss
**WebSocket-Verbindungen** durchreichen – sie werden für die gemeinsame Bearbeitung von
Tabellen verwendet (`/api/spreadsheets/<id>/live`).

**nginx**

```nginx
server {
    listen 443 ssl;
    server_name lewnet.example.com;
    # ssl_certificate …; ssl_certificate_key …;

    client_max_body_size 30m;   # mindestens MAX_UPLOAD_MB

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection $connection_upgrade;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 1h;
    }
}

# im http-Block:
map $http_upgrade $connection_upgrade {
    default upgrade;
    ''      close;
}
```

**Caddy** (holt das Zertifikat automatisch und reicht WebSockets selbstständig durch):

```
lewnet.example.com {
    reverse_proxy 127.0.0.1:3000
}
```

Das Sitzungs-Cookie ist `HttpOnly` und `SameSite=Lax`; mit `COOKIE_SECURE=auto` wird es bei
HTTPS-Anfragen automatisch als `Secure` markiert.

## Datenbanken

| Datenbank | Einstellung |
| --- | --- |
| SQLite (Standard) | nichts nötig – Datei `DATA_DIR/lewnet.sqlite` (WAL-Modus) |
| PostgreSQL 13+ | `DATABASE_CLIENT=pg`, `DATABASE_URL=postgres://user:pass@host:5432/lewnet` |
| MySQL 8 / MariaDB 10.6+ | `DATABASE_CLIENT=mysql`, `DATABASE_URL=mysql://user:pass@host:3306/lewnet` |

Optional: `DATABASE_SSL=true`, `DATABASE_POOL_MAX`. Das Datenbankschema wird beim Start
automatisch angelegt und bei Updates migriert. SQLite genügt für kleine und mittlere Teams; für
viele gleichzeitige Nutzer oder vorhandene Datenbank-Infrastruktur empfiehlt sich PostgreSQL.

## Datensicherung

Zu sichern sind **die Datenbank** und **`DATA_DIR/uploads`** (Anhänge).

- **SQLite**: Die Datenbank läuft im WAL-Modus. Für eine konsistente Kopie im laufenden Betrieb:
  ```bash
  sqlite3 data/lewnet.sqlite ".backup 'backup/lewnet-$(date +%F).sqlite'"
  ```
  Alternativ den Dienst kurz stoppen und das gesamte `DATA_DIR` kopieren. Mit Docker liegt alles
  im Volume `lewnet-data`.
- **PostgreSQL**: `pg_dump -Fc lewnet > lewnet.dump`
- **MySQL/MariaDB**: `mysqldump --single-transaction lewnet > lewnet.sql`

Zusätzlich lassen sich Lizenzen, Kontakte und Inventar jederzeit als Excel/CSV exportieren, und
Arbeitsmappen haben eine eigene Versionsverwaltung.

## Updates

1. Datensicherung erstellen.
2. Neuen Stand holen (`git pull`) und neu bauen: `docker compose build` bzw. `npm ci && npm run build`.
3. Neu starten: `docker compose up -d` bzw. `systemctl restart lewnet`.

Datenbank-Migrationen laufen beim Start automatisch.

## Verwaltungsbefehle (CLI)

| Befehl | Zweck |
| --- | --- |
| `create-admin --email <E-Mail> --password <Passwort> [--name <Name>]` | Administrator anlegen (oder bestehendem Konto Admin-Rechte geben) |
| `reset-password --email <E-Mail> --password <Passwort>` | Passwort setzen, Sitzungen beenden, Sperre aufheben |
| `list-users` | Benutzer auflisten |
| `migrate` | Datenbank migrieren (passiert auch beim Start) |

Aufruf je nach Installation:

```bash
docker compose exec lewnet node apps/server/dist/cli.js list-users
```

```bash
node apps/server/dist/cli.js reset-password --email admin@example.com --password "neues-Passwort-123"
```

Im Entwicklungsmodus: `npm run cli -- list-users`.

## E-Mail und Hintergrundjobs

Den SMTP-Server stellen Sie entweder über die Variablen `SMTP_*` ein (diese haben Vorrang) oder
in der Oberfläche unter **Einstellungen → E-Mail**; dort lässt sich auch eine Test-E-Mail senden.
Ohne SMTP verschickt LewNet keine E-Mails, sondern schreibt sie ins Server-Log. Einladungslinks
zeigt die Benutzerverwaltung dann zum Kopieren an, und Administratoren können Passwörter direkt
zurücksetzen.

Hintergrundjobs laufen stündlich (Übersicht und manueller Start unter **Einstellungen → Aufgaben**):

| Job | Aufgabe |
| --- | --- |
| `core.cleanup` | Abgelaufene Sitzungen, Tokens und alte Benachrichtigungen entfernen |
| `licenses.reminders` | Erinnerungen an Lizenzabläufe und Kündigungsfristen |
| `assets.warranty` | Erinnerungen an auslaufende Garantien |

**Mehrere Instanzen:** Die gemeinsame Bearbeitung einer Arbeitsmappe wird im Speicher des
Server-Prozesses koordiniert. Betreiben Sie LewNet deshalb als **eine Instanz** (das reicht auch
für größere Teams). Falls doch mehrere Instanzen laufen sollen, dürfen Hintergrundjobs nur auf
einer aktiv sein (`JOBS_ENABLED=false` auf den übrigen), und alle Verbindungen zu einer
Arbeitsmappe müssen dieselbe Instanz erreichen.

## Sicherheit

- Passwörter mit scrypt gehasht; Kontosperre nach wiederholten Fehlversuchen; Rate-Limits für
  Anmeldung und öffentliche API
- Optionale Zwei-Faktor-Anmeldung (TOTP) mit Wiederherstellungscodes
- Sitzungen serverseitig gespeichert und widerrufbar; CSRF-Schutz für Browser-Anfragen
- Sicherheits-Header (Content-Security-Policy u. a.)
- API-Tokens mit eingeschränkten Rechten und Ablaufdatum
- Lizenzschlüssel sind nur mit der Berechtigung „Lizenzschlüssel im Klartext sehen“ sichtbar
- Audit-Protokoll aller Änderungen mit Benutzer, Zeitpunkt, IP und geänderten Feldern
