export const APP_NAME = 'WashFlow BD';
export const DEFAULT_TIMEZONE = 'Asia/Dhaka';
export const DEFAULT_CURRENCY = 'BDT';
export const CURRENCY_SYMBOL = '৳';

export const IOT_HEARTBEAT_INTERVAL_SEC = 10;
export const IOT_OFFLINE_THRESHOLD_SEC = 30;
export const IOT_COMMAND_ACK_TIMEOUT_SEC = 20;
export const IOT_COMMAND_EXPIRY_SEC = 60;
export const BOOKING_HOLD_DEFAULT_SEC = 180; // 3 minutes

export const MACHINE_STATES = [
  'AVAILABLE',
  'TEMPORARILY_RESERVED',
  'BOOKED',
  'STARTING',
  'RUNNING',
  'PAUSED',
  'COMPLETING',
  'OUT_OF_SERVICE',
  'MAINTENANCE_REQUIRED',
  'OFFLINE',
  'UNKNOWN',
] as const;

export type MachineOperationalState = (typeof MACHINE_STATES)[number];

export const ROLES = {
  CUSTOMER: 'CUSTOMER',
  SUPER_ADMIN: 'SUPER_ADMIN',
  BRANCH_ADMIN: 'BRANCH_ADMIN',
  MANAGER: 'MANAGER',
  OPERATOR: 'OPERATOR',
  MAINTENANCE_TECH: 'MAINTENANCE_TECH',
  ACCOUNTANT: 'ACCOUNTANT',
  SUPPORT: 'SUPPORT',
} as const;

export type RoleName = (typeof ROLES)[keyof typeof ROLES];

export const STAFF_ROLES: RoleName[] = [
  ROLES.SUPER_ADMIN,
  ROLES.BRANCH_ADMIN,
  ROLES.MANAGER,
  ROLES.OPERATOR,
  ROLES.MAINTENANCE_TECH,
  ROLES.ACCOUNTANT,
  ROLES.SUPPORT,
];

export const PERMISSIONS = {
  ADMIN_DASHBOARD_VIEW: 'admin.dashboard.view',
  MACHINES_VIEW: 'machines.view',
  MACHINES_MANAGE: 'machines.manage',
  MACHINES_COMMAND: 'machines.command',
  MACHINES_OVERRIDE: 'machines.override',
  BOOKINGS_VIEW: 'bookings.view',
  BOOKINGS_MANAGE: 'bookings.manage',
  PAYMENTS_VIEW: 'payments.view',
  PAYMENTS_RECONCILE: 'payments.reconcile',
  REFUNDS_APPROVE: 'refunds.approve',
  CUSTOMERS_VIEW: 'customers.view',
  CUSTOMERS_MANAGE: 'customers.manage',
  STAFF_MANAGE: 'staff.manage',
  ROLES_MANAGE: 'roles.manage',
  BRANCHES_MANAGE: 'branches.manage',
  PRICING_MANAGE: 'pricing.manage',
  PROMOTIONS_MANAGE: 'promotions.manage',
  MAINTENANCE_VIEW: 'maintenance.view',
  MAINTENANCE_MANAGE: 'maintenance.manage',
  INVENTORY_MANAGE: 'inventory.manage',
  EXPENSES_MANAGE: 'expenses.manage',
  ANALYTICS_VIEW: 'analytics.view',
  REPORTS_EXPORT: 'reports.export',
  SHEETS_SYNC: 'sheets.sync',
  SETTINGS_MANAGE: 'settings.manage',
  AUDIT_VIEW: 'audit.view',
} as const;

export type PermissionCode = (typeof PERMISSIONS)[keyof typeof PERMISSIONS];

export const DEFAULT_ROLE_PERMISSIONS: Record<RoleName, PermissionCode[]> = {
  CUSTOMER: [],
  SUPER_ADMIN: Object.values(PERMISSIONS),
  BRANCH_ADMIN: [
    PERMISSIONS.ADMIN_DASHBOARD_VIEW,
    PERMISSIONS.MACHINES_VIEW,
    PERMISSIONS.MACHINES_MANAGE,
    PERMISSIONS.MACHINES_COMMAND,
    PERMISSIONS.MACHINES_OVERRIDE,
    PERMISSIONS.BOOKINGS_VIEW,
    PERMISSIONS.BOOKINGS_MANAGE,
    PERMISSIONS.PAYMENTS_VIEW,
    PERMISSIONS.PAYMENTS_RECONCILE,
    PERMISSIONS.REFUNDS_APPROVE,
    PERMISSIONS.CUSTOMERS_VIEW,
    PERMISSIONS.CUSTOMERS_MANAGE,
    PERMISSIONS.PRICING_MANAGE,
    PERMISSIONS.PROMOTIONS_MANAGE,
    PERMISSIONS.MAINTENANCE_VIEW,
    PERMISSIONS.MAINTENANCE_MANAGE,
    PERMISSIONS.INVENTORY_MANAGE,
    PERMISSIONS.EXPENSES_MANAGE,
    PERMISSIONS.ANALYTICS_VIEW,
    PERMISSIONS.REPORTS_EXPORT,
    PERMISSIONS.SHEETS_SYNC,
    PERMISSIONS.AUDIT_VIEW,
  ],
  MANAGER: [
    PERMISSIONS.ADMIN_DASHBOARD_VIEW,
    PERMISSIONS.MACHINES_VIEW,
    PERMISSIONS.MACHINES_COMMAND,
    PERMISSIONS.BOOKINGS_VIEW,
    PERMISSIONS.BOOKINGS_MANAGE,
    PERMISSIONS.PAYMENTS_VIEW,
    PERMISSIONS.REFUNDS_APPROVE,
    PERMISSIONS.CUSTOMERS_VIEW,
    PERMISSIONS.PRICING_MANAGE,
    PERMISSIONS.MAINTENANCE_VIEW,
    PERMISSIONS.MAINTENANCE_MANAGE,
    PERMISSIONS.INVENTORY_MANAGE,
    PERMISSIONS.EXPENSES_MANAGE,
    PERMISSIONS.ANALYTICS_VIEW,
    PERMISSIONS.REPORTS_EXPORT,
  ],
  OPERATOR: [
    PERMISSIONS.ADMIN_DASHBOARD_VIEW,
    PERMISSIONS.MACHINES_VIEW,
    PERMISSIONS.MACHINES_COMMAND,
    PERMISSIONS.BOOKINGS_VIEW,
    PERMISSIONS.BOOKINGS_MANAGE,
    PERMISSIONS.MAINTENANCE_VIEW,
  ],
  MAINTENANCE_TECH: [
    PERMISSIONS.ADMIN_DASHBOARD_VIEW,
    PERMISSIONS.MACHINES_VIEW,
    PERMISSIONS.MACHINES_MANAGE,
    PERMISSIONS.MAINTENANCE_VIEW,
    PERMISSIONS.MAINTENANCE_MANAGE,
    PERMISSIONS.INVENTORY_MANAGE,
  ],
  ACCOUNTANT: [
    PERMISSIONS.ADMIN_DASHBOARD_VIEW,
    PERMISSIONS.PAYMENTS_VIEW,
    PERMISSIONS.PAYMENTS_RECONCILE,
    PERMISSIONS.REFUNDS_APPROVE,
    PERMISSIONS.EXPENSES_MANAGE,
    PERMISSIONS.ANALYTICS_VIEW,
    PERMISSIONS.REPORTS_EXPORT,
    PERMISSIONS.SHEETS_SYNC,
  ],
  SUPPORT: [
    PERMISSIONS.ADMIN_DASHBOARD_VIEW,
    PERMISSIONS.CUSTOMERS_VIEW,
    PERMISSIONS.CUSTOMERS_MANAGE,
    PERMISSIONS.BOOKINGS_VIEW,
    PERMISSIONS.BOOKINGS_MANAGE,
    PERMISSIONS.PAYMENTS_VIEW,
    PERMISSIONS.MACHINES_VIEW,
  ],
};

export const MQTT_TOPICS = {
  status: (branchCode: string, machineCode: string) =>
    `laundromat/${branchCode}/${machineCode}/status`,
  heartbeat: (branchCode: string, machineCode: string) =>
    `laundromat/${branchCode}/${machineCode}/heartbeat`,
  command: (branchCode: string, machineCode: string) =>
    `laundromat/${branchCode}/${machineCode}/command`,
  ack: (branchCode: string, machineCode: string) =>
    `laundromat/${branchCode}/${machineCode}/ack`,
  telemetry: (branchCode: string, machineCode: string) =>
    `laundromat/${branchCode}/${machineCode}/telemetry`,
  event: (branchCode: string, machineCode: string) =>
    `laundromat/${branchCode}/${machineCode}/event`,
  allWildcard: 'laundromat/+/+/+',
};

export type MqttTopicChannel = 'status' | 'heartbeat' | 'command' | 'ack' | 'telemetry' | 'event';

export function parseMqttTopic(topic: string): {
  branchCode: string;
  machineCode: string;
  channel: MqttTopicChannel;
} | null {
  const parts = topic.split('/');
  if (parts.length !== 4 || parts[0] !== 'laundromat') {
    return null;
  }
  const channel = parts[3] as MqttTopicChannel;
  if (!['status', 'heartbeat', 'command', 'ack', 'telemetry', 'event'].includes(channel)) {
    return null;
  }
  return {
    branchCode: parts[1],
    machineCode: parts[2],
    channel,
  };
}

export const SHEETS_TABS = [
  'Users_Master',
  'Payment_Ledger',
  'Booking_Logs',
  'Machine_Reports',
  'Daily_Revenue',
  'Monthly_Analytics',
  'Maintenance_Logs',
  'Expense_Reports',
  'Inventory_Reports',
] as const;

export type SheetsTabName = (typeof SHEETS_TABS)[number];
