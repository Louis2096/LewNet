/**
 * Registry of business entities (licenses, assets, …). Used by generic features
 * like attachments, custom fields and the change history to check permissions.
 */
export interface EntityDef {
  type: string;
  label: string;
  module: string;
  /** Permission needed to view the entity (and its attachments/history). */
  view: string;
  /** Permission needed to modify it (upload/delete attachments). */
  edit: string;
  customFields?: boolean;
  exists(id: string): Promise<boolean>;
}

export class EntityRegistry {
  private defs = new Map<string, EntityDef>();

  register(def: EntityDef): void {
    this.defs.set(def.type, def);
  }

  get(type: string): EntityDef | undefined {
    return this.defs.get(type);
  }

  list(): EntityDef[] {
    return [...this.defs.values()];
  }
}
