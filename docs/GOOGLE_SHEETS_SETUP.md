# Google Sheets Full Synchronization Setup

Google Sheets acts strictly as an asynchronous reporting and export destination—never the authoritative database.

## Synchronized Tabs
1. `Users_Master` (`CustomerID`, `FullName`, `Phone`, `Location`, `Email`, `WalletBalance`, `TotalWashes`, `TotalSpent`, `JoinedAt`, `LastActive`)
2. `Payment_Ledger` (`Timestamp`, `TransactionID`, `CustomerID`, `Phone`, `Gateway`, `Type`, `Amount`, `Status`)
3. `Booking_Logs` (`BookingID`, `Date`, `SlotWindow`, `MachineID`, `CustomerID`, `Phone`, `CycleMode`, `AmountDeducted`, `FinalStatus`)
4. `Machine_Reports`
5. `Daily_Revenue`
6. `Monthly_Analytics`
7. `Maintenance_Logs`
8. `Expense_Reports`
9. `Inventory_Reports`

## Setup for Live Synchronization
1. Create a Google Cloud Project and enable the **Google Sheets API**.
2. Create a Service Account and download its JSON key.
3. Create a Google Spreadsheet with the 9 tab names listed above and share it with the Service Account email (Editor access).
4. Set environment variables:
   ```env
   GOOGLE_SHEETS_ENABLED=true
   GOOGLE_SHEETS_SPREADSHEET_ID="<spreadsheet-id>"
   GOOGLE_SERVICE_ACCOUNT_EMAIL="<service-account>@<project>.iam.gserviceaccount.com"
   GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY="-----BEGIN PRIVATE KEY-----\n...\n-----END PRIVATE KEY-----\n"
   ```
5. When `GOOGLE_SHEETS_ENABLED=false`, `apps/worker/src/sheets-sync.ts` runs in validated dry-run mode and logs sync records in `GoogleSheetsSyncLog`. Sensitive secrets, passwords, and tokens are never exported.
