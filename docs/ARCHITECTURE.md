# System Architecture — WashFlow BD

## Modular Monolith Design
WashFlow BD uses a maintainable TypeScript modular monolith rather than premature microservices:

```text
[Customer Browser / PWA] <──HTTPS/Socket.IO──> [apps/web (Next.js App Router + Custom Server)]
[Admin Dashboard]        <──HTTPS/Socket.IO──>        │
                                                      ├── PostgreSQL (Prisma ORM - Authoritative Truth)
                                                      ├── Redis / BullMQ (Locks & Queues)
                                                      └── Transactional Outbox ──> [apps/worker]
                                                                                     ├── MQTT Client (TLS)
                                                                                     ├── Google Sheets API
                                                                                     └── Watchdogs (Offline/ACK)
                                                                                           │
[ESP32 Controllers (1..5+)] <────────── MQTT over TLS (1883/8883) ─────────────────────────┘
```

## Key Architectural Guarantees
1. **PostgreSQL as Authoritative Source of Truth**: Financial balances, booking slots, sessions, and device states are committed transactionally in PostgreSQL. Redis is used only for ephemeral coordination/queues.
2. **Transactional Outbox Pattern**: Bookings, wallet transactions, and machine start commands write an `OutboxEvent` row inside the same DB transaction so Google Sheets outages or temporary MQTT disconnects never block or lose state.
3. **Persistent Worker (`apps/worker`)**: Maintains persistent MQTT subscriptions, heartbeat watchdogs (>30s offline), command ACK reconciliation (>20s uncertain state), hold expiration, and Google Sheets sync.
4. **Real-Time Updates (`Socket.IO`)**: `apps/web/server.ts` wraps Next.js with Socket.IO and receives worker broadcasts via `/api/internal/realtime`.
