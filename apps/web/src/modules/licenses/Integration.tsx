import { useQuery } from '@tanstack/react-query';
import { Copy, Plug, ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { IconButton } from '@/components/ui/Button';
import { Badge, Card, CardTitle, PageHeader, Tabs } from '@/components/ui/Misc';
import { useToast } from '@/components/ui/Toast';
import { t } from '@/i18n';
import { api } from '@/lib/api';
import { copyText } from '@/lib/utils';

function Code({ children }: { children: string }) {
  const toast = useToast();
  return (
    <div className="relative">
      <pre className="overflow-x-auto rounded-lg bg-zinc-900 p-4 text-xs leading-relaxed text-zinc-100">
        <code>{children}</code>
      </pre>
      <IconButton label={t('Kopieren')} className="absolute top-2 right-2 text-zinc-400 hover:bg-zinc-800 hover:text-white" onClick={() => void copyText(children).then(() => toast.success(t('In die Zwischenablage kopiert.')))}>
        <Copy className="size-4" />
      </IconButton>
    </div>
  );
}

export default function IntegrationPage() {
  const origin = window.location.origin;
  const [lang, setLang] = useState<'curl' | 'node' | 'python' | 'csharp'>('curl');
  const { data } = useQuery({ queryKey: ['signing-key'], queryFn: () => api.get<{ kid: string; publicKeyPem: string }>('/api/licenses/signing-key') });
  const examples: Record<typeof lang, string> = {
    curl: `# Lizenz auf einem Gerät aktivieren
curl -X POST ${origin}/api/public/licenses/activate \\
  -H "Content-Type: application/json" \\
  -d '{"key":"ABCDE-12345-FGHIJ-67890","machineId":"<stabile Geräte-ID>","productCode":"mein-produkt","hostname":"buero-pc-01","appVersion":"2.1.0"}'

# Später regelmäßig prüfen (z. B. beim Programmstart)
curl -X POST ${origin}/api/public/licenses/validate \\
  -H "Content-Type: application/json" \\
  -d '{"key":"ABCDE-12345-FGHIJ-67890","machineId":"<stabile Geräte-ID>"}'

# Gerät wieder freigeben
curl -X POST ${origin}/api/public/licenses/deactivate \\
  -H "Content-Type: application/json" \\
  -d '{"key":"ABCDE-12345-FGHIJ-67890","machineId":"<stabile Geräte-ID>"}'`,
    node: `import crypto from 'node:crypto';

const BASE = '${origin}';
const PUBLIC_KEY = \`${data?.publicKeyPem?.trim() ?? '-----BEGIN PUBLIC KEY-----\n…\n-----END PUBLIC KEY-----'}\`;

export async function checkLicense(key, machineId) {
  const res = await fetch(\`\${BASE}/api/public/licenses/validate\`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ key, machineId, productCode: 'mein-produkt' }),
  });
  const body = await res.json();
  if (!body.valid) throw new Error(body.message);
  return verifyToken(body.token); // Token lokal speichern -> offline gültig bis "exp"
}

export function verifyToken(token) {
  const [h, p, s] = token.split('.');
  const ok = crypto.verify(null, Buffer.from(\`\${h}.\${p}\`), PUBLIC_KEY, Buffer.from(s, 'base64url'));
  if (!ok) throw new Error('Signatur ungültig');
  const payload = JSON.parse(Buffer.from(p, 'base64url').toString());
  if (payload.exp * 1000 < Date.now()) throw new Error('Token abgelaufen – bitte online prüfen');
  return payload; // { lic, prd, ftr: ['pro'], mid, lex, exp, ... }
}`,
    python: `import base64, json, time, requests
from cryptography.hazmat.primitives.serialization import load_pem_public_key

BASE = "${origin}"
PUBLIC_KEY = load_pem_public_key(b"""${data?.publicKeyPem?.trim() ?? '-----BEGIN PUBLIC KEY-----\n…\n-----END PUBLIC KEY-----'}""")

def b64url(s: str) -> bytes:
    return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))

def check_license(key: str, machine_id: str) -> dict:
    r = requests.post(f"{BASE}/api/public/licenses/validate",
                      json={"key": key, "machineId": machine_id, "productCode": "mein-produkt"}, timeout=10)
    body = r.json()
    if not body["valid"]:
        raise RuntimeError(body["message"])
    return verify_token(body["token"])

def verify_token(token: str) -> dict:
    h, p, s = token.split(".")
    PUBLIC_KEY.verify(b64url(s), f"{h}.{p}".encode())  # wirft bei ungültiger Signatur
    payload = json.loads(b64url(p))
    if payload["exp"] < time.time():
        raise RuntimeError("Token abgelaufen")
    return payload`,
    csharp: `// .NET 8+: Ed25519 via NSec oder BouncyCastle; Beispiel mit HttpClient
using System.Net.Http.Json;

var http = new HttpClient { BaseAddress = new Uri("${origin}") };
var res = await http.PostAsJsonAsync("/api/public/licenses/validate", new {
    key = "ABCDE-12345-FGHIJ-67890",
    machineId = Environment.MachineName,
    productCode = "mein-produkt"
});
var body = await res.Content.ReadFromJsonAsync<LicenseResponse>();
if (body is null || !body.Valid) throw new Exception(body?.Message ?? "Lizenz ungültig");
// body.Token ist ein JWT (alg: EdDSA). Mit dem öffentlichen Schlüssel offline prüfen.

record LicenseResponse(bool Valid, string Status, string Message, string? Token);`,
  };
  return (
    <div>
      <PageHeader title={t('Integration & API')} subtitle={t('Lizenzen Ihrer eigenen Software online prüfen und offline verifizieren')} icon={<Plug className="size-5" />} />
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card>
            <CardTitle>{t('So funktioniert es')}</CardTitle>
            <ol className="list-decimal space-y-2 pl-5 text-sm text-zinc-700 dark:text-zinc-300">
              <li>
                {t('Legen Sie unter')} <Link to="/licenses/products" className="text-accent-600 hover:underline">{t('Produkte')}</Link> {t('ein Produkt mit der Art „Eigenes Produkt“ und einem Produktcode an.')}
              </li>
              <li>{t('Erzeugen Sie Kundenlizenzen (einzeln oder als Stapel) – optional mit maximaler Anzahl an Geräten und Funktionen (Features).')}</li>
              <li>{t('Ihre Software ruft beim ersten Start „activate“ und danach regelmäßig „validate“ auf.')}</li>
              <li>{t('Die Antwort enthält ein mit Ed25519 signiertes Token (JWT, alg „EdDSA“). Prüfen Sie es mit dem öffentlichen Schlüssel – so funktioniert die Lizenz auch offline bis zum Ablauf des Tokens.')}</li>
            </ol>
          </Card>
          <Card>
            <CardTitle>{t('Beispiele')}</CardTitle>
            <Tabs
              value={lang}
              onChange={setLang}
              tabs={[
                { id: 'curl', label: 'curl' },
                { id: 'node', label: 'Node.js' },
                { id: 'python', label: 'Python' },
                { id: 'csharp', label: 'C#' },
              ]}
            />
            <Code>{examples[lang]}</Code>
          </Card>
          <Card>
            <CardTitle>{t('Antwort')}</CardTitle>
            <Code>{`{
  "valid": true,
  "status": "active",
  "message": "Lizenz gültig.",
  "license": {
    "product": "Mein Produkt", "productCode": "mein-produkt", "type": "subscription",
    "holder": "Kunde GmbH", "features": ["pro"], "maxActivations": 3, "activations": 1,
    "expiresAt": "2027-12-31", "daysLeft": 399
  },
  "token": "eyJhbGciOiJFZERTQSIs…",
  "tokenExpiresAt": "2026-12-04T17:00:00.000Z"
}

// Mögliche Fehlerstatus (valid: false): not_found, product_mismatch, expired, suspended,
// revoked, cancelled, draft, activation_limit, not_activated, machine_required, disabled`}</Code>
          </Card>
        </div>
        <div className="space-y-6">
          <Card>
            <CardTitle actions={<ShieldCheck className="size-5 text-emerald-600" />}>{t('Öffentlicher Schlüssel')}</CardTitle>
            <p className="mb-3 text-sm text-zinc-500">
              {t('Algorithmus')} <Badge>Ed25519</Badge> · Key-ID <code className="text-xs">{data?.kid}</code>
            </p>
            {data && <Code>{data.publicKeyPem.trim()}</Code>}
            <p className="mt-3 text-xs text-zinc-500">
              {t('Auch abrufbar unter')} <code>/api/public/licenses/public-key</code> ({t('PEM und JWK')}).
            </p>
          </Card>
          <Card>
            <CardTitle>{t('REST-API')}</CardTitle>
            <p className="text-sm text-zinc-600 dark:text-zinc-400">
              {t('Alle Funktionen der Oberfläche sind auch per REST-API nutzbar, z. B. für Synchronisation mit ERP oder Shop. Erstellen Sie dazu ein API-Token in Ihrem')}{' '}
              <Link to="/profile" className="text-accent-600 hover:underline">
                {t('Profil')}
              </Link>
              .
            </p>
            <Code>{`curl ${origin}/api/licenses?status=expiring \\
  -H "Authorization: Bearer lnt_…"`}</Code>
          </Card>
        </div>
      </div>
    </div>
  );
}
