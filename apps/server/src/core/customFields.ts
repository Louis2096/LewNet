import type { Knex } from 'knex';
import { z } from 'zod';
import { parseJson, toBool } from '../db/index';
import { badRequest } from '../lib/errors';

export const CUSTOM_FIELD_TYPES = ['text', 'textarea', 'number', 'date', 'boolean', 'select', 'url', 'email'] as const;
export type CustomFieldType = (typeof CUSTOM_FIELD_TYPES)[number];

export interface CustomFieldDef {
  id: number;
  entityType: string;
  key: string;
  label: string;
  type: CustomFieldType;
  options: string[];
  required: boolean;
  showInList: boolean;
  sortOrder: number;
  helpText: string | null;
}

interface Row {
  id: number;
  entity_type: string;
  key: string;
  label: string;
  type: string;
  options: string | null;
  required: number | boolean;
  show_in_list: number | boolean;
  sort_order: number;
  help_text: string | null;
}

export function mapCustomFieldRow(r: Row): CustomFieldDef {
  return {
    id: r.id,
    entityType: r.entity_type,
    key: r.key,
    label: r.label,
    type: r.type as CustomFieldType,
    options: parseJson<string[]>(r.options, []),
    required: toBool(r.required),
    showInList: toBool(r.show_in_list),
    sortOrder: r.sort_order,
    helpText: r.help_text,
  };
}

export class CustomFieldService {
  private cache = new Map<string, CustomFieldDef[]>();

  constructor(private readonly db: Knex) {}

  invalidate(): void {
    this.cache.clear();
  }

  async definitions(entityType: string): Promise<CustomFieldDef[]> {
    let defs = this.cache.get(entityType);
    if (!defs) {
      const rows = (await this.db('custom_field_definitions').where('entity_type', entityType).orderBy([{ column: 'sort_order' }, { column: 'id' }])) as Row[];
      defs = rows.map(mapCustomFieldRow);
      this.cache.set(entityType, defs);
    }
    return defs;
  }

  /**
   * Validates custom field values against the definitions. Unknown keys are dropped.
   * Returns the cleaned object (to be stored as JSON).
   */
  async validate(entityType: string, input: unknown, previous: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
    const defs = await this.definitions(entityType);
    const values = input && typeof input === 'object' && !Array.isArray(input) ? (input as Record<string, unknown>) : {};
    const out: Record<string, unknown> = {};
    const errors: Record<string, string> = {};
    for (const def of defs) {
      const raw = def.key in values ? values[def.key] : previous[def.key];
      const empty = raw === undefined || raw === null || raw === '';
      if (empty) {
        if (def.required) errors[`customFields.${def.key}`] = `${def.label} ist ein Pflichtfeld`;
        continue;
      }
      let schema: z.ZodType;
      switch (def.type) {
        case 'number':
          schema = z.coerce.number().refine(Number.isFinite, 'Zahl erwartet');
          break;
        case 'boolean':
          schema = z.union([z.boolean(), z.enum(['true', 'false']).transform((v) => v === 'true')]);
          break;
        case 'date':
          schema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Datum im Format JJJJ-MM-TT erwartet');
          break;
        case 'select':
          schema = z.string().refine((v) => def.options.includes(v), 'Ungültige Auswahl');
          break;
        case 'url':
          schema = z.string().max(1000).url('Ungültige URL');
          break;
        case 'email':
          schema = z.email('Ungültige E-Mail-Adresse');
          break;
        case 'textarea':
          schema = z.string().max(10_000);
          break;
        default:
          schema = z.string().max(1000);
      }
      const r = schema.safeParse(typeof raw === 'string' ? raw.trim() : raw);
      if (!r.success) errors[`customFields.${def.key}`] = `${def.label}: ${r.error.issues[0]?.message ?? 'ungültig'}`;
      else out[def.key] = r.data;
    }
    if (Object.keys(errors).length) throw badRequest('Bitte prüfen Sie die Zusatzfelder.', errors);
    return out;
  }
}
