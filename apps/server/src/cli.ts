/**
 * Command line tools for operators.
 *
 *   npm run cli -- create-admin --email admin@example.com --password "…" [--name "Admin"]
 *   npm run cli -- reset-password --email user@example.com --password "…"
 *   npm run cli -- list-users
 *   npm run cli -- migrate
 */
import { buildApp } from './app';
import { loadConfig, loadDotEnv } from './config';
import { revokeUserSessions } from './core/auth/session';
import { createUser, findUserByEmail, setUserRoles } from './core/users';
import { nowIso } from './db/index';
import { hashPassword } from './lib/crypto';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
}

async function main(): Promise<void> {
  const command = process.argv[2];
  if (!command || command === 'help' || command === '--help') {
    console.log(`LewNet CLI

Befehle:
  create-admin   --email <E-Mail> --password <Passwort> [--name <Name>]
  reset-password --email <E-Mail> --password <Passwort>
  list-users
  migrate`);
    return;
  }
  loadDotEnv();
  const config = loadConfig(process.env, { jobsEnabled: false });
  const { app, ctx } = await buildApp({ config, logger: false });
  try {
    switch (command) {
      case 'migrate':
        console.log('Datenbank ist auf dem aktuellen Stand.');
        break;
      case 'create-admin': {
        const email = arg('email');
        const password = arg('password');
        if (!email || !password) throw new Error('--email und --password sind erforderlich');
        const existing = await findUserByEmail(ctx.db, email);
        if (existing) {
          const admin = (await ctx.db('roles').where({ key: 'admin' }).first()) as { id: number };
          await setUserRoles(ctx.db, existing.id, [admin.id]);
          await ctx.db('users').where({ id: existing.id }).update({ status: 'active', password_hash: await hashPassword(password), updated_at: nowIso() });
          console.log(`Benutzer ${email} ist jetzt Administrator.`);
        } else {
          await createUser(ctx, { email, password, name: arg('name') ?? 'Administrator', roleKeys: ['admin'] });
          console.log(`Administrator ${email} wurde angelegt.`);
        }
        break;
      }
      case 'reset-password': {
        const email = arg('email');
        const password = arg('password');
        if (!email || !password) throw new Error('--email und --password sind erforderlich');
        const user = await findUserByEmail(ctx.db, email);
        if (!user) throw new Error(`Benutzer ${email} nicht gefunden`);
        await ctx.db('users')
          .where({ id: user.id })
          .update({ password_hash: await hashPassword(password), failed_logins: 0, locked_until: null, status: 'active', updated_at: nowIso() });
        await revokeUserSessions(ctx, user.id);
        console.log(`Passwort für ${email} wurde zurückgesetzt.`);
        break;
      }
      case 'list-users': {
        const users = (await ctx.db('users').select('id', 'email', 'name', 'status', 'last_login_at').orderBy('id')) as Array<Record<string, unknown>>;
        console.table(users);
        break;
      }
      default:
        throw new Error(`Unbekannter Befehl: ${command}`);
    }
  } finally {
    await app.close();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
