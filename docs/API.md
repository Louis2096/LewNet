# REST-API

Alle Funktionen der Oberfläche stehen auch als REST-API zur Verfügung. Dieses Dokument beschreibt
Grundlagen, Authentifizierung, die wichtigsten Endpunkte und die **öffentliche Lizenz-API** für
eigene Software-Produkte.

- [Grundlagen](#grundlagen)
- [Authentifizierung](#authentifizierung)
- [Endpunkte](#endpunkte)
- [Beispiele](#beispiele)
- [Tabellen per API lesen und schreiben](#tabellen-per-api-lesen-und-schreiben)
- [Öffentliche Lizenz-API](#öffentliche-lizenz-api)

## Grundlagen

- Basis-URL: die Adresse Ihrer Installation, z. B. `https://lewnet.example.com`
- Anfragen und Antworten in JSON (`Content-Type: application/json`), Datumswerte als `YYYY-MM-DD`,
  Zeitstempel als ISO 8601
- Module antworten unter `/api/<modul>/…` (`licenses`, `contacts`, `assets`, `spreadsheets`);
  ist ein Modul deaktiviert, antworten seine Routen mit `404`
- Jede Aktion prüft die Berechtigungen des angemeldeten Benutzers bzw. Tokens

**Listen** unterstützen `page` (ab 1), `pageSize` (max. 500), `q` (Suche), `sort`, `dir` (`asc`/`desc`)
und modulspezifische Filter. Antwort:

```json
{ "items": [ … ], "total": 42, "page": 1, "pageSize": 25 }
```

**Fehler** haben immer dieses Format (HTTP-Status 400, 401, 403, 404, 409, 413, 429 …):

```json
{ "error": { "code": "validation", "message": "Bitte prüfen Sie Ihre Eingaben.", "details": { "email": "Ungültige E-Mail-Adresse" } } }
```

## Authentifizierung

### API-Tokens (für Skripte und Integrationen)

Tokens erstellen Benutzer unter **Profil → API-Tokens** – optional mit Ablaufdatum und
eingeschränkten Berechtigungen (ein Token hat höchstens die Rechte seines Benutzers). Das Token
(`lnt_…`) wird nur einmal angezeigt und im Header übergeben:

```bash
curl -H "Authorization: Bearer lnt_IhrToken" https://lewnet.example.com/api/licenses
```

Anfragen mit Token benötigen keinen weiteren Header.

### Browser-Sitzung

Die Weboberfläche nutzt ein Sitzungs-Cookie (`POST /api/auth/login`). Ändernde Anfragen
(`POST`, `PUT`, `PATCH`, `DELETE`) mit Cookie müssen zusätzlich den Header
`X-Requested-With: LewNet` senden (Schutz vor Cross-Site-Request-Forgery).

## Endpunkte

### Kern

| Methode & Pfad | Zweck |
| --- | --- |
| `POST /api/auth/login`, `POST /api/auth/mfa`, `POST /api/auth/logout` | Anmeldung (mit zweitem Faktor), Abmeldung |
| `GET /api/auth/me` | Aktueller Benutzer und Berechtigungen (`401` ohne Anmeldung) |
| `GET /api/auth/session` | Wie `/me`, liefert ohne Anmeldung `{ "user": null }` |
| `POST /api/auth/forgot`, `POST /api/auth/reset` | Passwort vergessen / neu setzen |
| `GET /api/auth/invite/:token`, `POST /api/auth/invite/accept` | Einladung annehmen |
| `GET/PATCH /api/profile`, `POST /api/profile/password` | Eigenes Profil, Passwort |
| `POST /api/profile/2fa/setup` · `/enable` · `/disable` · `/recovery-codes` | Zwei-Faktor-Anmeldung |
| `GET/DELETE /api/profile/sessions[/:id]` | Eigene Sitzungen |
| `GET/POST /api/profile/tokens`, `DELETE /api/profile/tokens/:id` | Eigene API-Tokens |
| `GET /api/users`, `GET/POST/PATCH/DELETE /api/users[/:id]` | Benutzerverwaltung |
| `POST /api/users/:id/invite` · `/reset-password` · `/reset-2fa` · `/unlock` | Einladen, Passwort/2FA zurücksetzen, entsperren |
| `GET/POST/PATCH/DELETE /api/roles[/:id]`, `GET /api/system/permissions` | Rollen und verfügbare Berechtigungen |
| `GET/PUT /api/settings`, `GET/PUT /api/settings/modules` | Einstellungen, Module |
| `GET/POST/PATCH/DELETE /api/custom-fields[/:id]` | Zusatzfelder |
| `GET /api/audit`, `GET /api/audit/entity/:type/:id` | Audit-Protokoll |
| `GET /api/system/jobs`, `POST /api/system/jobs/:name/run` | Hintergrundjobs |
| `GET /api/notifications`, `POST /api/notifications/:id/read`, `POST /api/notifications/read-all` | Benachrichtigungen |
| `GET/POST /api/attachments`, `GET /api/attachments/:id/download`, `DELETE /api/attachments/:id` | Anhänge (`entityType`, `entityId`) |
| `GET /api/search?q=…` | Globale Suche über alle Module |
| `GET /api/dashboard` | Dashboard-Kennzahlen |
| `GET /api/health`, `GET /api/system/info` | Status, öffentliche Systeminfos |

### Lizenzen (`/api/licenses`)

| Methode & Pfad | Zweck |
| --- | --- |
| `GET /api/licenses` | Liste; Filter: `status` (`active`, `expiring`, `expired`, `suspended`, `revoked`, `cancelled`, `draft`, `valid`), `direction` (`inbound`/`outbound`), `type`, `productId`, `organizationId`, `ownerUserId`, `category`, `tag`, `expiresFrom`, `expiresTo` |
| `GET /api/licenses/:id` | Details inkl. Zuweisungen und Aktivierungen |
| `POST /api/licenses`, `PATCH /api/licenses/:id`, `DELETE /api/licenses/:id` | Anlegen, ändern, löschen |
| `POST /api/licenses/:id/renew` | Verlängern |
| `POST /api/licenses/generate` | Kundenlizenzen mit erzeugten Schlüsseln anlegen |
| `POST /api/licenses/:id/assignments`, `DELETE …/assignments/:aid` | Zuweisungen (Personen, Geräte) |
| `DELETE /api/licenses/:id/activations/:aid` | Geräte-Aktivierung aufheben |
| `GET /api/licenses/export?format=xlsx\|csv`, `POST /api/licenses/import` | Export, Import |
| `GET /api/licenses/stats` | Kennzahlen |
| `GET/POST/PATCH/DELETE /api/licenses/products[/:id]` | Produkte |
| `POST /api/licenses/keys/preview` | Schlüssel nach Vorlage erzeugen (Vorschau) |

### Kontakte (`/api/contacts`) und Inventar (`/api/assets`)

| Methode & Pfad | Zweck |
| --- | --- |
| `GET/POST /api/contacts/organizations`, `GET/PATCH/DELETE /api/contacts/organizations/:id` | Organisationen (Filter `kind`: `customer`, `supplier`, `partner`, `other`) |
| `GET /api/contacts/organizations/export`, `POST /api/contacts/organizations/import` | Export, Import |
| `GET/POST /api/contacts/persons`, `GET/PATCH/DELETE /api/contacts/persons/:id` | Ansprechpartner |
| `GET/POST /api/assets`, `GET/PATCH/DELETE /api/assets/:id` | Geräte (Filter `status`, `category`, `warranty`) |
| `GET /api/assets/meta`, `GET /api/assets/export`, `POST /api/assets/import` | Kategorien/Status, Export, Import |

### Tabellen (`/api/spreadsheets`)

| Methode & Pfad | Zweck |
| --- | --- |
| `GET /api/spreadsheets`, `POST /api/spreadsheets` | Arbeitsmappen auflisten, anlegen (`{ "title", "template" }`) |
| `GET /api/spreadsheets/templates` | Verfügbare Vorlagen |
| `POST /api/spreadsheets/import` | Excel-/CSV-Datei importieren (multipart, Feld `file`) |
| `GET/PATCH/DELETE /api/spreadsheets/:id` | Arbeitsmappe inkl. Inhalt (`data`), umbenennen, Sichtbarkeit, löschen |
| `GET /api/spreadsheets/:id/values` | Berechnete Werte lesen |
| `POST /api/spreadsheets/:id/ops` | Zellen und Struktur ändern |
| `GET /api/spreadsheets/:id/export?format=xlsx\|csv[&sheet=…]` | Export |
| `GET/PUT /api/spreadsheets/:id/shares` | Freigaben |
| `GET/POST /api/spreadsheets/:id/snapshots`, `POST …/snapshots/:sid/restore` | Versionen |
| `POST /api/spreadsheets/:id/duplicate`, `POST/DELETE …/favorite` | Duplizieren, Favorit |

## Beispiele

Bald ablaufende Lizenzen abfragen:

```bash
curl -H "Authorization: Bearer $LEWNET_TOKEN" \
  "https://lewnet.example.com/api/licenses?status=expiring&sort=expiresAt"
```

Lizenz anlegen:

```bash
curl -X POST -H "Authorization: Bearer $LEWNET_TOKEN" -H "Content-Type: application/json" \
  -d '{"productId": 3, "name": "Vertrieb", "seats": 25, "billingCycle": "monthly", "cost": 12.5, "expiresAt": "2027-06-30", "noticePeriodDays": 30}' \
  https://lewnet.example.com/api/licenses
```

Felder einer Lizenz: `productId` (Pflicht), `name`, `licenseKey` oder `generateKey: true`, `type`
(`subscription`, `perpetual`, `volume`, `site`, `oem`, `concurrent`, `trial`, `open_source`, `other`),
`direction` (`inbound` = erworben, `outbound` = an Kunden vergeben), `status`, `seats`,
`maxActivations`, `organizationId`, `contactId`, `holderName`, `holderEmail`, `ownerUserId`,
`purchaseDate`, `startDate`, `expiresAt`, `autoRenew`, `noticePeriodDays`, `billingCycle`
(`once`, `monthly`, `quarterly`, `yearly`), `cost`, `currency`, `orderNumber`, `invoiceNumber`,
`costCenter`, `features`, `tags`, `notes`, `customFields`.

Inventar als Excel exportieren:

```bash
curl -H "Authorization: Bearer $LEWNET_TOKEN" -o inventar.xlsx \
  "https://lewnet.example.com/api/assets/export?format=xlsx"
```

## Tabellen per API lesen und schreiben

**Werte lesen** – `GET /api/spreadsheets/:id/values?sheet=Tabelle1&range=A1:D20&format=value`

- `sheet`: Name oder ID des Blatts (Standard: erstes Blatt)
- `range`: Bereich in A1-Schreibweise (Standard: genutzter Bereich)
- `format`: `value` (berechnete Werte), `text` (wie angezeigt, formatiert) oder `raw` (Eingaben/Formeln)

**Ändern** – `POST /api/spreadsheets/:id/ops` mit einer Liste von Operationen (bis zu 1000). Zeilen
und Spalten sind 0-basiert (`r: 0, c: 0` = A1), `sheet` ist die Blatt-ID aus
`GET /api/spreadsheets/:id` (`data.sheets[].id`). Änderungen erscheinen sofort bei allen, die die
Arbeitsmappe geöffnet haben.

```json
{
  "ops": [
    { "t": "set", "sheet": "BLATT_ID", "cells": [
      { "r": 0, "c": 0, "v": "Umsatz" },
      { "r": 1, "c": 0, "v": "1250.5" },
      { "r": 2, "c": 0, "v": "=SUM(A2:A2)" }
    ] },
    { "t": "style", "sheet": "BLATT_ID", "range": { "r1": 0, "c1": 0, "r2": 0, "c2": 0 }, "patch": { "b": true } }
  ]
}
```

Werte werden in **kanonischer Form** übergeben: Zahlen mit Punkt als Dezimaltrenner, Formeln mit
englischen Funktionsnamen und Komma als Trenner (`=IF(A1>0.5,"ja","nein")`). Die Oberfläche zeigt
sie in deutscher Schreibweise an (`=WENN(A1>0,5;"ja";"nein")`).

Weitere Operationen: `clear` (`what`: `values`, `formats`, `all`), `insertRows`/`deleteRows`/
`insertCols`/`deleteCols` (`at`, `count`), `colWidth`, `rowHeight`, `freeze`, `addSheet`,
`renameSheet`, `removeSheet`, `moveSheet`. Die Typdefinitionen stehen in
`packages/shared/src/spreadsheet/document.ts`.

## Öffentliche Lizenz-API

Für **eigene Software-Produkte**: Ihre Anwendung prüft beim Kunden, ob ein Lizenzschlüssel gültig
ist, und bindet ihn optional an Geräte. Die Endpunkte benötigen keine Anmeldung, sind auf
60 Anfragen pro Minute und IP begrenzt und gelten nur für **vergebene Lizenzen**
(Art „An Kunden vergeben“) eigener Produkte. Die Oberfläche zeigt unter
**Lizenzen → Integration & API** Ihre Adresse, den öffentlichen Schlüssel und Beispiele.

| Methode & Pfad | Body | Zweck |
| --- | --- | --- |
| `POST /api/public/licenses/activate` | `{ key, machineId, productCode?, hostname?, appVersion? }` | Gerät aktivieren (zählt gegen „Max. Aktivierungen“) |
| `POST /api/public/licenses/validate` | `{ key, machineId?, productCode? }` | Gültigkeit prüfen (bei Lizenzen mit Aktivierungslimit ist `machineId` Pflicht) |
| `POST /api/public/licenses/deactivate` | `{ key, machineId }` | Aktivierung aufheben (z. B. bei Deinstallation) |
| `GET /api/public/licenses/public-key` | – | Öffentlicher Schlüssel (PEM und JWK) zur Offline-Prüfung |

`productCode` stellt sicher, dass ein Schlüssel zum richtigen Produkt gehört. Erfolgreiche Antwort:

```json
{
  "valid": true,
  "status": "active",
  "message": "Lizenz gültig.",
  "license": {
    "id": 4, "product": "LewNet Pro", "productCode": "LNPRO", "type": "perpetual",
    "holder": "Muster AG", "features": ["export"], "seats": null, "maxActivations": 3,
    "activations": 1, "expiresAt": null, "daysLeft": null
  },
  "token": "eyJhbGciOiJFZERTQSIs…",
  "tokenExpiresAt": "2026-12-04T19:00:35.000Z"
}
```

Bei Fehlern ist `valid` `false` (HTTP `403`, bzw. `404` für unbekannte Schlüssel) und `status`
nennt den Grund:

| `status` | Bedeutung |
| --- | --- |
| `not_found` | Schlüssel unbekannt |
| `product_mismatch` | Schlüssel gehört zu einem anderen Produkt |
| `expired`, `suspended`, `revoked`, `cancelled`, `draft` | Lizenz abgelaufen, pausiert, widerrufen, gekündigt oder noch nicht freigegeben |
| `activation_limit` | Maximale Anzahl Aktivierungen erreicht |
| `machine_required` | Diese Lizenz verlangt eine Geräte-ID |
| `not_activated` | Lizenz ist auf diesem Gerät nicht aktiviert |
| `disabled` | Öffentliche API in den Einstellungen deaktiviert |

### Token offline prüfen

Das `token` ist ein JWT, signiert mit **Ed25519** (`alg: EdDSA`). Ihre Anwendung kann es mit dem
öffentlichen Schlüssel ohne Verbindung zum Server prüfen – z. B. um eine Zeit lang offline
weiterzuarbeiten. Die Gültigkeit des Tokens ist in den Einstellungen festgelegt (Standard 7 Tage,
höchstens bis zum Ablauf der Lizenz).

| Claim | Inhalt |
| --- | --- |
| `sub` | Lizenz-ID |
| `lic` | Lizenzschlüssel |
| `prd` | Produktcode |
| `typ` | Lizenztyp |
| `hld` | Lizenznehmer |
| `ftr` | Freigeschaltete Funktionen (Features) |
| `mid` | Geräte-ID (falls angegeben) |
| `lex` | Ablaufdatum der Lizenz |
| `iat`, `exp` | Ausgestellt / gültig bis (Unix-Zeit) |

Beispiel in Node.js (ohne Zusatzpakete):

```js
import { createPublicKey, verify } from 'node:crypto';

function verifyLicenseToken(token, publicKeyPem) {
  const [header, payload, signature] = token.split('.');
  const ok = verify(null, Buffer.from(`${header}.${payload}`), createPublicKey(publicKeyPem), Buffer.from(signature, 'base64url'));
  if (!ok) throw new Error('Signatur ungültig');
  const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  if (claims.exp * 1000 < Date.now()) throw new Error('Token abgelaufen');
  return claims;
}

// Öffentlichen Schlüssel einmalig abrufen und in die Anwendung einbauen:
// GET https://lewnet.example.com/api/public/licenses/public-key  →  publicKeyPem
const res = await fetch('https://lewnet.example.com/api/public/licenses/activate', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ key: 'LN-ABCD-EFGH-IJKL', productCode: 'LNPRO', machineId: 'PC-4711', hostname: 'buero-pc' }),
});
const result = await res.json();
if (!result.valid) throw new Error(result.message);
const claims = verifyLicenseToken(result.token, PUBLIC_KEY_PEM);
console.log(`Lizenziert für ${claims.hld}`, claims.ftr);
```

Andere Sprachen nutzen eine JWT- oder Krypto-Bibliothek mit EdDSA/Ed25519-Unterstützung,
z. B. `jose` (JavaScript), PyJWT mit `cryptography` (Python), `golang-jwt` (Go) oder
NSec bzw. BouncyCastle (.NET).

**Empfohlener Ablauf in Ihrer Anwendung**

1. Bei der Installation bzw. Eingabe des Schlüssels: `activate` mit einer stabilen Geräte-ID.
2. Token speichern; beim Start offline prüfen (`verifyLicenseToken`).
3. Regelmäßig (z. B. täglich) `validate` aufrufen und das neue Token speichern.
4. Bei Deinstallation oder Gerätewechsel: `deactivate`.
