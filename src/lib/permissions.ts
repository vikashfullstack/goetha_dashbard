import type { NavTab, User, UserRole } from '../types';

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
  /** See money: fees, payments, revenue, campaign budgets. Mirrors ROLES.finance on the server. */
  viewFinance: ['super_admin', 'admin', 'counsellor', 'accountant'],
  /** Administration page; delete leads, assign counsellors. */
  manage: ['super_admin', 'admin'],
  /** Create staff accounts and enable/disable them. */
  manageUsers: ['super_admin'],
} satisfies Record<string, UserRole[]>;

export type Permission = keyof typeof PERMISSIONS;

export function can(user: Pick<User, 'role'> | null | undefined, permission: Permission): boolean {
  return !!user && (PERMISSIONS[permission] as UserRole[]).includes(user.role);
}

/** Pages a role may open. Roles not listed here can open every page except Administration. */
const TAB_ALLOWLIST: Partial<Record<UserRole, NavTab[]>> = {
  marketing: ['dashboard', 'leads', 'ai_assistant'],
};

export function canOpenTab(user: Pick<User, 'role'> | null | undefined, tab: NavTab): boolean {
  if (!user) return false;
  const allowed = TAB_ALLOWLIST[user.role];
  if (allowed) return allowed.includes(tab);
  return tab !== 'admin' || can(user, 'manage');
}
