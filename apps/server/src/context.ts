import type { PermissionDef } from '@lewnet/shared';
import type { FastifyBaseLogger } from 'fastify';
import type { Knex } from 'knex';
import type { Config } from './config';
import type { AuditService } from './core/audit';
import type { CustomFieldService } from './core/customFields';
import type { EntityRegistry } from './core/entities';
import type { FileService } from './core/files';
import type { JobScheduler } from './core/jobs';
import type { MailService } from './core/mail';
import type { NotificationService } from './core/notifications';
import type { SettingsService } from './core/settings';
import type { ServerModule } from './modules/types';

export class ModuleRegistry {
  constructor(
    readonly all: ServerModule[],
    private readonly settings: SettingsService,
    private readonly config: Config,
  ) {}

  /** Modules that may be enabled at all (MODULES env restricts the list). */
  available(): ServerModule[] {
    const forced = this.config.forcedModules;
    return forced ? this.all.filter((m) => forced.includes(m.id)) : this.all;
  }

  isEnabled(id: string): boolean {
    if (this.config.forcedModules) return this.config.forcedModules.includes(id);
    return this.settings.get<string[]>('modules.enabled').includes(id);
  }

  enabled(): ServerModule[] {
    return this.all.filter((m) => this.isEnabled(m.id));
  }

  get(id: string): ServerModule | undefined {
    return this.all.find((m) => m.id === id);
  }
}

export interface AppContext {
  config: Config;
  db: Knex;
  log: FastifyBaseLogger;
  version: string;
  settings: SettingsService;
  audit: AuditService;
  mail: MailService;
  notifications: NotificationService;
  files: FileService;
  customFields: CustomFieldService;
  entities: EntityRegistry;
  jobs: JobScheduler;
  modules: ModuleRegistry;
  permissions: PermissionDef[];
  /** Hooks called on shutdown (flush pending data). */
  shutdownHooks: Array<() => Promise<void> | void>;
}
