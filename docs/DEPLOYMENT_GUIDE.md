# Deployment Guide — WashFlow BD

## Option 1: Docker Compose (Recommended Production Stack)
1. Copy `.env.example` to `.env` and populate production secrets, bKash/Nagad credentials, and Google Service Account keys.
2. Generate Mosquitto password file & TLS certificates:
   ```bash
   bash scripts/generate-mqtt-certs.sh
   docker run --rm -v "$(pwd)/infrastructure/mqtt:/mosquitto/config" eclipse-mosquitto:2 \
     mosquitto_passwd -c -b /mosquitto/config/pwfile washflow_backend "STRONG_BACKEND_PASSWORD"
   docker run --rm -v "$(pwd)/infrastructure/mqtt:/mosquitto/config" eclipse-mosquitto:2 \
     mosquitto_passwd -b /mosquitto/config/pwfile device_dhk01_m01 "STRONG_DEVICE_PASSWORD"
   ```
3. Build and launch PostgreSQL, Redis, Mosquitto, Web, and Worker:
   ```bash
   docker compose up -d --build
   ```
4. Run database migrations:
   ```bash
   docker compose exec web npx prisma migrate deploy
   ```
5. Verify health endpoint:
   ```bash
   curl http://localhost:3000/api/health
   ```

## Option 2: Local Zero-Install Development (No Docker/Postgres Binary Required)
Uses embedded `@electric-sql/pglite-socket` PostgreSQL engine + embedded `Aedes` MQTT broker + in-memory queue fallback:
```bash
npm install
npm run db:generate
npm run dev
```

## Database Backup Strategy
Schedule daily `pg_dump` backups encrypted at rest:
```bash
pg_dump "$DATABASE_URL" | gzip > "washflow_$(date +%F).sql.gz"
```
