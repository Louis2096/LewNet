import { hasPermission } from '@lewnet/shared';
import type { Knex } from 'knex';
import type { Config } from '../config';
import { nowIso, parseJson } from '../db/index';
import type { MailService } from './mail';

export interface NotificationInput {
  type: string;
  title: string;
  body?: string;
  /** Relative link inside the web app, e.g. /licenses/12 */
  link?: string;
  /** Notifications with the same key are created only once per user. */
  dedupeKey?: string;
  /** Additionally send an e-mail. */
  email?: boolean;
}

type Listener = (userId: number, notification: { id: number; title: string; type: string }) => void;

export class NotificationService {
  private listeners = new Set<Listener>();

  constructor(
    private readonly db: Knex,
    private readonly mail: MailService,
    private readonly config: Config,
  ) {}

  onCreated(l: Listener): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }

  /** Active users whose roles grant the permission. */
  async usersWithPermission(permission: string): Promise<number[]> {
    const rows = (await this.db('users')
      .join('user_roles', 'user_roles.user_id', 'users.id')
      .join('roles', 'roles.id', 'user_roles.role_id')
      .where('users.status', 'active')
      .select('users.id as id', 'roles.permissions as permissions')) as Array<{ id: number; permissions: string }>;
    const ids = new Set<number>();
    for (const r of rows) if (hasPermission(parseJson<string[]>(r.permissions, []), permission)) ids.add(r.id);
    return [...ids];
  }

  async create(userIds: number[], n: NotificationInput): Promise<number> {
    const unique = [...new Set(userIds)];
    if (unique.length === 0) return 0;
    let targets = unique;
    if (n.dedupeKey) {
      const existing = (await this.db('notifications').where('dedupe_key', n.dedupeKey).whereIn('user_id', unique).select('user_id')) as Array<{
        user_id: number;
      }>;
      const have = new Set(existing.map((e) => e.user_id));
      targets = unique.filter((u) => !have.has(u));
    }
    const now = nowIso();
    for (const userId of targets) {
      const [row] = (await this.db('notifications').insert(
        {
          user_id: userId,
          type: n.type,
          title: n.title.slice(0, 255),
          body: n.body ?? null,
          link: n.link ?? null,
          dedupe_key: n.dedupeKey ?? null,
          created_at: now,
        },
        ['id'],
      )) as Array<{ id: number } | number>;
      const id = typeof row === 'object' ? row.id : Number(row);
      for (const l of this.listeners) l(userId, { id, title: n.title, type: n.type });
    }
    if (n.email && targets.length) {
      const users = (await this.db('users').whereIn('id', targets).where('status', 'active').select('email')) as Array<{ email: string }>;
      const url = n.link && this.config.baseUrl ? `${this.config.baseUrl}${n.link}` : undefined;
      for (const u of users) {
        await this.mail.send({
          to: u.email,
          subject: n.title,
          text: `${n.body ?? n.title}${url ? `\n\n${url}` : ''}`,
          html: this.mail.renderHtml(n.title, [n.body ?? ''], url ? { label: 'Öffnen', url } : undefined),
        });
      }
    }
    return targets.length;
  }
}
