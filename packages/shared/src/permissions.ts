/**
 * Core permission keys. Modules may register additional permissions on the server;
 * the complete catalog is available via GET /api/system/permissions.
 */
export interface PermissionDef {
  key: string;
  /** Module id the permission belongs to (core = "admin"). */
  module: string;
  label: string;
  description?: string;
}

/** Grants every permission. */
export const SUPER_PERMISSION = '*';

export const CORE_PERMISSIONS: PermissionDef[] = [
  { key: 'admin.users', module: 'admin', label: 'Benutzer verwalten', description: 'Benutzer anlegen, bearbeiten, sperren und Passwörter zurücksetzen' },
  { key: 'admin.roles', module: 'admin', label: 'Rollen verwalten', description: 'Rollen und Berechtigungen bearbeiten' },
  { key: 'admin.settings', module: 'admin', label: 'Systemeinstellungen', description: 'Allgemeine Einstellungen, Module, E-Mail, Benutzerfelder' },
  { key: 'admin.audit', module: 'admin', label: 'Protokoll einsehen', description: 'Änderungsprotokoll aller Benutzer ansehen' },
];

/** Returns true if the permission list grants `permission` (supports "*" and "module.*"). */
export function hasPermission(granted: readonly string[], permission: string): boolean {
  if (granted.includes(SUPER_PERMISSION) || granted.includes(permission)) return true;
  const dot = permission.indexOf('.');
  if (dot > 0 && granted.includes(`${permission.slice(0, dot)}.*`)) return true;
  return false;
}
