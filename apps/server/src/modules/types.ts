import type { PermissionDef } from '@lewnet/shared';
import type { FastifyInstance } from 'fastify';
import type { AppContext } from '../context';
import type { Migration } from '../db/index';
import type { AuthInfo } from '../core/auth/types';
import type { SettingDef } from '../core/settings';
import type { JobDef } from '../core/jobs';

export interface SearchResult {
  module: string;
  type: string;
  id: number | string;
  title: string;
  subtitle?: string;
  url: string;
}

export interface DashboardWidget {
  id: string;
  module: string;
  title: string;
  /** 'stats' = KPI tiles, 'list' = list of links, 'bars' = simple bar chart */
  type: 'stats' | 'list' | 'bars';
  order?: number;
  data: unknown;
}

/**
 * A server module. Modules register routes, permissions, database migrations,
 * settings, scheduled jobs and can contribute to search and dashboard.
 * Routes are registered under /api/<id>/… and answer 404 while the module is disabled.
 */
export interface ServerModule {
  id: string;
  name: string;
  description: string;
  version: string;
  /** Lucide icon name used by the web UI. */
  icon?: string;
  permissions: PermissionDef[];
  migrations?: Migration[];
  settings?: SettingDef[];
  jobs?: JobDef[];
  /** Entity types that support custom fields / attachments. */
  entities?: Array<{ type: string; label: string; customFields?: boolean }>;
  /** Default permissions granted to the system roles when they are created. */
  defaultRolePermissions?: Partial<Record<'manager' | 'user' | 'viewer', string[]>>;
  register(app: FastifyInstance, ctx: AppContext): Promise<void> | void;
  /** Optional unauthenticated routes under /api/public/<id>/… (no CSRF check, use rate limits). */
  registerPublic?(app: FastifyInstance, ctx: AppContext): Promise<void> | void;
  init?(ctx: AppContext): Promise<void> | void;
  search?(ctx: AppContext, auth: AuthInfo, q: string): Promise<SearchResult[]>;
  dashboard?(ctx: AppContext, auth: AuthInfo): Promise<DashboardWidget[]>;
  shutdown?(ctx: AppContext): Promise<void> | void;
}
