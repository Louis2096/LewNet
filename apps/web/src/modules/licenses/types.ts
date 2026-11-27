export interface License {
  id: number;
  productId: number;
  productName: string;
  productCode: string | null;
  productCategory: string | null;
  manufacturer: string | null;
  name: string | null;
  licenseKey: string | null;
  keyMasked: boolean;
  type: string;
  direction: 'inbound' | 'outbound';
  status: string;
  effectiveStatus: string;
  seats: number | null;
  assignedCount?: number;
  maxActivations: number | null;
  activationCount?: number;
  organizationId: number | null;
  organizationName: string | null;
  contactId: number | null;
  contactName: string | null;
  holderName: string | null;
  holderEmail: string | null;
  ownerUserId: number | null;
  ownerName: string | null;
  purchaseDate: string | null;
  startDate: string | null;
  expiresAt: string | null;
  daysUntilExpiry: number | null;
  autoRenew: boolean;
  noticePeriodDays: number | null;
  noticeDeadline: string | null;
  billingCycle: string;
  cost: number | null;
  annualCost: number | null;
  currency: string;
  orderNumber: string | null;
  invoiceNumber: string | null;
  costCenter: string | null;
  features: string[];
  tags: string[];
  notes: string | null;
  customFields: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface LicenseDetail extends License {
  createdByName: string | null;
  updatedByName: string | null;
  assignments: Array<{
    id: number;
    assigneeType: 'user' | 'contact' | 'asset' | 'other';
    displayName: string | null;
    detail: string | null;
    note: string | null;
    assignedAt: string;
    releasedAt: string | null;
  }>;
  activations: Array<{
    id: number;
    machineId: string;
    hostname: string | null;
    ip: string | null;
    appVersion: string | null;
    activatedAt: string;
    lastSeenAt: string;
    deactivatedAt: string | null;
  }>;
}

export interface Product {
  id: number;
  name: string;
  kind: 'external' | 'own';
  productCode: string | null;
  manufacturer: string | null;
  vendorId: number | null;
  vendorName: string | null;
  category: string | null;
  version: string | null;
  website: string | null;
  description: string | null;
  keyTemplate: string | null;
  defaultType: string | null;
  defaultDurationMonths: number | null;
  defaultMaxActivations: number | null;
  defaultFeatures: string[];
  notes: string | null;
  customFields: Record<string, unknown>;
  licenseCount?: number;
}
