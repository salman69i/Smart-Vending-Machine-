import { z } from 'zod';
import { isValidBdPhone, normalizeBdPhone } from './shared.js';

export const bdPhoneSchema = z
  .string()
  .trim()
  .refine((val) => isValidBdPhone(val), {
    message: 'Enter a valid Bangladesh phone number (e.g. 01712345678 or +8801712345678)',
  })
  .transform((val) => normalizeBdPhone(val)!);

export const registerSchema = z.object({
  fullName: z.string().trim().min(2, 'Full name must be at least 2 characters').max(120),
  phone: bdPhoneSchema,
  email: z.string().trim().email('Invalid email address').optional().or(z.literal('')),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters')
    .max(128)
    .regex(/[A-Za-z]/, 'Password must include at least one letter')
    .regex(/\d/, 'Password must include at least one number'),
  location: z.string().trim().max(200).optional(),
  preferredLang: z.enum(['en', 'bn']).default('en'),
  acceptTerms: z.boolean().optional(),
});

export const loginSchema = z.object({
  identifier: z.string().trim().min(3, 'Phone number or email is required'),
  password: z.string().min(1, 'Password is required'),
});

export const verifyPhoneSchema = z.object({
  phone: bdPhoneSchema,
  otpCode: z.string().trim().length(6, 'Verification code must be 6 digits'),
});

export const forgotPasswordSchema = z.object({
  identifier: z.string().trim().min(3),
});

export const resetPasswordSchema = z.object({
  token: z.string().trim().min(16),
  newPassword: z
    .string()
    .min(8)
    .max(128)
    .regex(/[A-Za-z]/)
    .regex(/\d/),
});

export const profileUpdateSchema = z.object({
  fullName: z.string().trim().min(2).max(120).optional(),
  email: z.string().trim().email().optional().or(z.literal('')),
  location: z.string().trim().max(200).optional(),
  preferredLang: z.enum(['en', 'bn']).optional(),
});

export const createHoldSchema = z.object({
  branchId: z.string().cuid(),
  machineId: z.string().cuid(),
  cycleId: z.string().cuid(),
  slotStart: z.string().datetime(),
  promoCode: z.string().trim().max(40).optional(),
});

export const confirmBookingSchema = z.object({
  holdId: z.string().cuid(),
  promoCode: z.string().trim().max(40).optional(),
  useLoyaltyPoints: z.boolean().optional().default(false),
});

export const cancelBookingSchema = z.object({
  reason: z.string().trim().min(2).max(300).optional(),
});

export const rescheduleBookingSchema = z.object({
  newSlotStart: z.string().datetime(),
  newMachineId: z.string().cuid().optional(),
});

export const joinWaitlistSchema = z.object({
  branchId: z.string().cuid(),
  machineId: z.string().cuid().optional(),
  cycleId: z.string().cuid(),
  preferredDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  preferredStart: z.string().datetime(),
});

export const initiateTopupSchema = z.object({
  amountBdt: z.number().min(20, 'Minimum top-up is ৳20').max(50000, 'Maximum single top-up is ৳50,000'),
  gateway: z.enum(['BKASH', 'NAGAD', 'SSLCOMMERZ', 'SANDBOX']),
});

export const sandboxPaymentActionSchema = z.object({
  paymentId: z.string().cuid(),
  outcome: z.enum(['SUCCESS', 'FAIL', 'DELAYED_SUCCESS', 'DUPLICATE_CALLBACK']),
});

export const refundRequestSchema = z.object({
  bookingId: z.string().cuid().optional(),
  paymentId: z.string().cuid().optional(),
  amountBdt: z.number().positive(),
  reason: z.string().trim().min(3).max(500),
  refundMethod: z.enum(['WALLET', 'BKASH']).optional().default('WALLET'),
});

export const iotCommandSchema = z.object({
  machineId: z.string().cuid(),
  bookingId: z.string().cuid().optional(),
  command: z.enum(['START', 'STOP', 'PAUSE', 'RESUME', 'STATUS_REQUEST', 'RESET', 'EMERGENCY_STOP']),
  reason: z.string().trim().max(300).optional(),
});

export const mqttHeartbeatPayloadSchema = z.object({
  deviceId: z.string().min(2).max(64),
  machineCode: z.string().min(2).max(64),
  firmwareVersion: z.string().min(1).max(32),
  state: z.string().min(1).max(40),
  relayActive: z.boolean(),
  doorClosed: z.boolean().optional(),
  eStopTriggered: z.boolean().optional(),
  faultCode: z.string().max(64).nullable().optional(),
  rssi: z.number().optional(),
  uptimeSec: z.number().nonnegative().optional(),
  freeHeap: z.number().nonnegative().optional(),
  ipAddress: z.string().max(64).optional(),
  timestamp: z.string().optional(),
});

export const mqttAckPayloadSchema = z.object({
  commandId: z.string().min(4).max(128),
  machineCode: z.string().min(2).max(64),
  deviceId: z.string().min(2).max(64),
  status: z.enum(['ACCEPTED', 'REJECTED', 'EXECUTED', 'FAILED', 'EXPIRED']),
  relayActive: z.boolean().optional(),
  reportedState: z.string().optional(),
  reason: z.string().max(300).optional(),
  nonce: z.string().max(128).optional(),
  timestamp: z.string().optional(),
});

export const mqttTelemetryPayloadSchema = z.object({
  deviceId: z.string().min(2).max(64),
  machineCode: z.string().min(2).max(64),
  currentAmps: z.number().nonnegative().optional(),
  voltageVolts: z.number().nonnegative().optional(),
  waterLeakDetected: z.boolean().optional(),
  temperatureC: z.number().optional(),
  doorLocked: z.boolean().optional(),
  vibrationRms: z.number().nonnegative().optional(),
  timestamp: z.string().optional(),
});

export const adminMachineSchema = z.object({
  branchId: z.string().cuid(),
  machineCode: z.string().trim().min(3).max(40).regex(/^[A-Z0-9_-]+$/),
  name: z.string().trim().min(2).max(100),
  nameBn: z.string().trim().max(100).optional(),
  modelName: z.string().trim().max(100).optional(),
  capacityKg: z.number().positive().max(100).default(8),
  isEnabled: z.boolean().default(true),
  operationalState: z
    .enum([
      'AVAILABLE',
      'OUT_OF_SERVICE',
      'MAINTENANCE_REQUIRED',
      'OFFLINE',
    ])
    .optional(),
  deviceId: z.string().trim().max(64).optional(),
  notes: z.string().trim().max(500).optional(),
});

export const adminCycleSchema = z.object({
  branchId: z.string().cuid(),
  code: z.string().trim().min(2).max(40).regex(/^[A-Z0-9_-]+$/),
  name: z.string().trim().min(2).max(100),
  nameBn: z.string().trim().max(100).optional(),
  description: z.string().trim().max(400).optional(),
  descriptionBn: z.string().trim().max(400).optional(),
  durationMinutes: z.number().int().min(5).max(240),
  priceBdt: z.number().min(10).max(5000),
  isActive: z.boolean().default(true),
  compatibleMachineIds: z.array(z.string().cuid()).optional(),
});

export const bookingPolicySchema = z.object({
  holdDurationSeconds: z.number().int().min(60).max(900),
  fullRefundCutoffMinutes: z.number().int().min(0).max(1440),
  partialRefundCutoffMinutes: z.number().int().min(0).max(1440),
  partialRefundPercent: z.number().int().min(0).max(100),
  noShowGraceMinutes: z.number().int().min(1).max(60),
  maxActiveBookingsPerUser: z.number().int().min(1).max(20),
  waitlistOfferExpiryMinutes: z.number().int().min(2).max(120),
  ackTimeoutSeconds: z.number().int().min(5).max(120),
  offlineThresholdSeconds: z.number().int().min(15).max(300),
});

export const maintenanceTicketSchema = z.object({
  branchId: z.string().cuid(),
  machineId: z.string().cuid(),
  title: z.string().trim().min(3).max(160),
  description: z.string().trim().min(3).max(1000),
  priority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']),
  type: z.enum(['PREVENTIVE', 'CORRECTIVE', 'FAULT', 'SAFETY_INSPECTION']),
  scheduledFor: z.string().datetime().optional(),
  assignedStaffId: z.string().cuid().optional(),
});

export const inventoryItemSchema = z.object({
  branchId: z.string().cuid(),
  sku: z.string().trim().min(2).max(50),
  name: z.string().trim().min(2).max(120),
  category: z.enum(['DETERGENT', 'CONSUMABLE', 'SPARE_PART', 'ELECTRICAL']),
  unit: z.string().trim().min(1).max(30),
  quantity: z.number().nonnegative(),
  reorderLevel: z.number().nonnegative(),
  unitCostBdt: z.number().nonnegative(),
});

export const expenseSchema = z.object({
  branchId: z.string().cuid(),
  category: z.enum(['ELECTRICITY', 'WATER', 'RENT', 'MAINTENANCE', 'STAFF', 'SUPPLIES', 'GATEWAY_FEE', 'OTHER']),
  title: z.string().trim().min(2).max(160),
  amountBdt: z.number().positive(),
  incurredAt: z.string().datetime().optional(),
  notes: z.string().trim().max(500).optional(),
});
