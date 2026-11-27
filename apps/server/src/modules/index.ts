import { assetsModule } from './assets/index';
import { contactsModule } from './contacts/index';
import { licensesModule } from './licenses/index';
import { spreadsheetsModule } from './spreadsheets/index';
import type { ServerModule } from './types';

/**
 * All modules shipped with LewNet. To add your own module, implement the
 * ServerModule interface (see docs/MODULE.md) and add it to this list.
 * Order matters for database migrations with foreign keys.
 */
export const allModules: ServerModule[] = [contactsModule, assetsModule, licensesModule, spreadsheetsModule];
