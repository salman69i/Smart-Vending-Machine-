# Database Design — PostgreSQL & Prisma

Schema location: `packages/database/prisma/schema.prisma`.

## Core Model Groups
- **Identity & RBAC**: `User`, `CustomerProfile`, `StaffProfile`, `Role`, `Permission`, `RolePermission`, `UserRole`, `UserSession`, `VerificationToken`
- **Branch, Machines & IoT**: `Branch`, `Machine`, `MachineDevice`, `MachineCycle`, `CycleMachineCompatibility`, `MachineStatusHistory`, `DeviceHeartbeat`, `DeviceCommand`, `DeviceCommandAcknowledgement`, `DeviceTelemetry`
- **Booking & Sessions**: `BookingHold`, `Booking`, `BookingStatusHistory`, `WaitingListEntry`, `WashingSession`
- **Wallet & Double-Entry Ledger**: `Wallet`, `WalletTransaction`, `FinancialAccount`, `LedgerEntry`, `Payment`, `PaymentAttempt`, `Refund`
- **Notifications, Loyalty & Promos**: `Notification`, `NotificationPreference`, `Promotion`, `Coupon`, `LoyaltyAccount`, `LoyaltyTransaction`
- **Operations & Audit**: `MaintenanceTicket`, `MaintenanceRecord`, `InventoryItem`, `InventoryMovement`, `Supplier`, `Purchase`, `BusinessExpense`, `AuditLog`, `OutboxEvent`, `GoogleSheetsSyncLog`, `SystemSetting`

## Financial Integrity Rules
- `WalletTransaction` and `LedgerEntry` are **append-only**. Historical entries are never modified or deleted; corrections use compensating entries (`compensatingOfId`).
- Every double-entry journal (`postDoubleEntryTx`) enforces `SUM(DEBIT) === SUM(CREDIT)` inside a database transaction.
- Wallet debits use an atomic conditional update (`balanceBdt >= amount`) inside a transaction to prevent concurrent overdrafts.
