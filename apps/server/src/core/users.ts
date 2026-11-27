import { SUPER_PERMISSION, hasPermission } from '@lewnet/shared';
import type { Knex } from 'knex';
import type { AppContext } from '../context';
import { insertId, nowIso, parseJson, toBool } from '../db/index';
import { hashPassword } from '../lib/crypto';
import { badRequest, conflict } from '../lib/errors';
import type { AuthInfo, PublicUser, RoleRef, UserRow } from './auth/types';

export async function loadRoles(db: Knex, userId: number): Promise<Array<RoleRef & { permissions: string[] }>> {
  const rows = (await db('roles')
    .join('user_roles', 'user_roles.role_id', 'roles.id')
    .where('user_roles.user_id', userId)
    .select('roles.id', 'roles.key', 'roles.name', 'roles.permissions')
    .orderBy('roles.id')) as Array<{ id: number; key: string; name: string; permissions: string }>;
  return rows.map((r) => ({ id: r.id, key: r.key, name: r.name, permissions: parseJson<string[]>(r.permissions, []) }));
}

export async function loadAuthInfo(db: Knex, user: UserRow, via: AuthInfo['via']): Promise<AuthInfo> {
  const roles = await loadRoles(db, user.id);
  const permissions = [...new Set(roles.flatMap((r) => r.permissions))].sort();
  return { user, roles: roles.map(({ id, key, name }) => ({ id, key, name })), permissions, via };
}

export function toPublicUser(user: UserRow, roles: RoleRef[]): PublicUser {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    status: user.status,
    locale: user.locale,
    theme: user.theme,
    totpEnabled: toBool(user.totp_enabled),
    mustChangePassword: toBool(user.must_change_password),
    lastLoginAt: user.last_login_at,
    createdAt: user.created_at,
    roles,
    preferences: parseJson<Record<string, unknown>>(user.preferences, {}),
  };
}

export async function findUserByEmail(db: Knex, email: string): Promise<UserRow | undefined> {
  return (await db('users').whereRaw('LOWER(email) = ?', [email.trim().toLowerCase()]).first()) as UserRow | undefined;
}

export function checkPasswordPolicy(ctx: AppContext, password: string): void {
  const min = ctx.settings.get<number>('security.passwordMinLength');
  if (password.length < min) throw badRequest(`Das Passwort muss mindestens ${min} Zeichen lang sein.`, { password: `Mindestens ${min} Zeichen` });
  if (password.length > 256) throw badRequest('Das Passwort ist zu lang.', { password: 'Maximal 256 Zeichen' });
  if (/^(.)\1+$/.test(password)) throw badRequest('Das Passwort ist zu einfach.', { password: 'Zu einfach' });
}

export interface CreateUserInput {
  email: string;
  name: string;
  password?: string | null;
  roleIds?: number[];
  roleKeys?: string[];
  status?: 'active' | 'disabled' | 'invited';
  locale?: string;
  mustChangePassword?: boolean;
}

export async function createUser(ctx: AppContext, input: CreateUserInput, trx: Knex | Knex.Transaction = ctx.db): Promise<number> {
  if (await findUserByEmail(ctx.db, input.email)) throw conflict('Ein Benutzer mit dieser E-Mail-Adresse existiert bereits.', { email: 'Bereits vergeben' });
  if (input.password) checkPasswordPolicy(ctx, input.password);
  const now = nowIso();
  const id = await insertId(trx, 'users', {
    email: input.email.trim().toLowerCase(),
    name: input.name.trim(),
    password_hash: input.password ? await hashPassword(input.password) : null,
    status: input.status ?? 'active',
    locale: input.locale ?? ctx.settings.get<string>('general.defaultLocale'),
    theme: 'system',
    totp_enabled: false,
    failed_logins: 0,
    must_change_password: !!input.mustChangePassword,
    created_at: now,
    updated_at: now,
  });
  let roleIds = input.roleIds ?? [];
  if (input.roleKeys?.length) {
    const rows = (await trx('roles').whereIn('key', input.roleKeys).select('id')) as Array<{ id: number }>;
    roleIds = [...roleIds, ...rows.map((r) => r.id)];
  }
  await setUserRoles(trx, id, roleIds);
  return id;
}

export async function setUserRoles(db: Knex | Knex.Transaction, userId: number, roleIds: number[]): Promise<void> {
  await db('user_roles').where({ user_id: userId }).delete();
  const unique = [...new Set(roleIds)];
  if (unique.length) await db('user_roles').insert(unique.map((role_id) => ({ user_id: userId, role_id })));
}

/** Number of active users that hold the super permission. */
export async function countAdmins(db: Knex, excludeUserId?: number): Promise<number> {
  const rows = (await db('users')
    .join('user_roles', 'user_roles.user_id', 'users.id')
    .join('roles', 'roles.id', 'user_roles.role_id')
    .where('users.status', 'active')
    .modify((q) => {
      if (excludeUserId) q.whereNot('users.id', excludeUserId);
    })
    .select('users.id', 'roles.permissions')) as Array<{ id: number; permissions: string }>;
  const ids = new Set<number>();
  for (const r of rows) if (parseJson<string[]>(r.permissions, []).includes(SUPER_PERMISSION)) ids.add(r.id);
  return ids.size;
}

export const SYSTEM_ROLES = [
  { key: 'admin', name: 'Administrator', description: 'Vollzugriff auf alle Funktionen und Einstellungen' },
  { key: 'manager', name: 'Verwalter', description: 'Verwaltet Lizenzen, Kontakte, Inventar und Tabellen' },
  { key: 'user', name: 'Benutzer', description: 'Sieht Daten ein und arbeitet mit Tabellen' },
  { key: 'viewer', name: 'Lesezugriff', description: 'Nur lesender Zugriff' },
] as const;

/** Creates the system roles if they do not exist yet. */
export async function ensureSystemRoles(ctx: AppContext): Promise<void> {
  const existing = new Set(((await ctx.db('roles').select('key')) as Array<{ key: string }>).map((r) => r.key));
  const now = nowIso();
  for (const role of SYSTEM_ROLES) {
    if (existing.has(role.key)) continue;
    let permissions: string[];
    if (role.key === 'admin') permissions = [SUPER_PERMISSION];
    else {
      permissions = ctx.modules.all.flatMap((m) => m.defaultRolePermissions?.[role.key as 'manager' | 'user' | 'viewer'] ?? []);
      if (role.key === 'manager') permissions.push('admin.audit');
    }
    await ctx.db('roles').insert({
      key: role.key,
      name: role.name,
      description: role.description,
      permissions: JSON.stringify([...new Set(permissions)]),
      is_system: true,
      created_at: now,
      updated_at: now,
    });
  }
}

export function grants(auth: AuthInfo | null | undefined, permission: string): boolean {
  return !!auth && hasPermission(auth.permissions, permission);
}
