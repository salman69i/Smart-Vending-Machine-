 # Administrator User Guide

## Accessing the Admin Portal
1. Sign in at `/login` with a staff account (e.g. Demo Super Admin in development: `01700000000` / `AdminDemo!2026`).
2. Navigate to `/admin`.

## Key Modules
- **Overview & Analytics**: Real-time KPIs, daily BDT revenue chart, gross revenue vs refunds vs operating expenses vs net profit, and machine utilization.
- **Machines & ESP32 IoT**: Add machines, toggle maintenance mode, inspect heartbeats/relay status, and issue `STATUS_REQUEST`, `STOP`, `RESET`, or `EMERGENCY_STOP`.
- **Cycles & Pricing**: Configure wash durations (30/45/60m+) and BDT prices.
- **Bookings & Policies**: View bookings, process downtime cancellations/refunds, and adjust hold time (180s), refund cutoffs, ACK timeout (20s), and offline threshold (30s).
- **Finance**: Review payments, immutable double-entry ledger journals, and record branch expenses.
- **Maintenance & Inventory**: Manage technician tickets, safety inspection sign-offs, and detergent/spare-part low-stock alerts.
- **Google Sheets & Exports**: Trigger full outbox-backed resync and download CSV or XLSX reports.
