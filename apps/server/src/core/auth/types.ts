export interface UserRow {
  id: number;
  email: string;
  name: string;
  password_hash: string | null;
  status: 'active' | 'disabled' | 'invited';
  locale: string;
  theme: string;
  totp_secret: string | null;
  totp_enabled: boolean | number;
  recovery_codes: string | null;
  failed_logins: number;
  locked_until: string | null;
  last_login_at: string | null;
  must_change_password: boolean | number;
  preferences: string | null;
  created_at: string;
  updated_at: string;
}

export interface RoleRef {
  id: number;
  key: string;
  name: string;
}

export interface AuthInfo {
  user: UserRow;
  roles: RoleRef[];
  permissions: string[];
  via: 'session' | 'token';
  sessionId?: string;
  tokenId?: number;
}

export interface PublicUser {
  id: number;
  email: string;
  name: string;
  status: string;
  locale: string;
  theme: string;
  totpEnabled: boolean;
  mustChangePassword: boolean;
  lastLoginAt: string | null;
  createdAt: string;
  roles: RoleRef[];
  preferences: Record<string, unknown>;
}
