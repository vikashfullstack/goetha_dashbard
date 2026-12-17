import type { User, UserRole } from '../types';

/** Display names for each role. */
export const ROLE_LABELS: Record<UserRole, string> = {
  super_admin: 'Super Admin',
  admin: 'Admin',
  counsellor: 'Counsellor',
  accountant: 'Accountant',
  marketing: 'Marketing',
};

/** Mirrors ROLES in server/routes.ts; the server is the one that enforces these. */
const PERMISSIONS = {
  /** Edit leads, change stages, follow-ups, applications, documents, messages. */
  workLeads: ['super_admin', 'admin', 'counsellor'],
  /** Add or import new leads. */
  createLeads: ['super_admin', 'admin', 'counsellor', 'marketing'],
  /** Record fee payments. */
  recordPayments: ['super_admin', 'admin', 'counsellor', 'accountant'],
  /** Message templates, lead sources and campaigns. */
  manageMarketing: ['super_admin', 'admin', 'marketing'],
  /** Delete leads, assign counsellors, campuses, courses, sessions, settings. */
  manage: ['super_admin', 'admin'],
  /** Create staff accounts and enable/disable them. */
  manageUsers: ['super_admin'],
} satisfies Record<string, UserRole[]>;

export type Permission = keyof typeof PERMISSIONS;

export function can(user: Pick<User, 'role'> | null | undefined, permission: Permission): boolean {
  return !!user && (PERMISSIONS[permission] as UserRole[]).includes(user.role);
}
