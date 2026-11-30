# DailyHomeCare

Book verified home-care carers (nearest first). Launch city: Rajkot, Gujarat.

| Folder | What | Tech |
|---|---|---|
| `BE/` | Backend API: auth, nearest-carer search, bookings & auto-offers, carer registration & KYC upload, admin approval panel | Node.js, Express, TypeScript, MySQL 8 |
| `FE/` | Frontend: patient search & booking flow, carer requests & registration, admin approval panel | React, Vite, TypeScript (mobile-first web app) |

Environments: **development** (your laptop) → **test** (staging server) → **production**. Each has its own `.env`.

## Run it on your Mac (2 terminals)
```bash
# 1. Database + API
cd BE
npm install
npm run db:local:start      # private dev MySQL on port 3307 (no password, dev only)
npm run migrate             # applies 001 + 002 migrations
npm run seed                # 20 fake Rajkot carers + demo patient + dev admin
npm run dev                 # API on http://localhost:4000 (with 15s offer-expiry job)

# 2. Frontend
cd FE
npm install
npm run dev                 # app on http://localhost:5173
```

Open http://localhost:5173 and try these dev accounts (in development the OTP is shown on screen):
- **Patient:** Phone `9999900001` (preloaded with a Kalawad Road, Rajkot address)
- **Approved Carer:** Phone `9000000001` (accept/reject live requests, toggle online/offline, edit profile & schedule)
- **Pending Carer:** Phone `9000000019` (waiting for admin verification)
- **Admin Panel:** Email tab → `admin@dailyhomecare.local` / `AdminDemo1234!` (approvals, live ops, manual assignment, audit log)

## Tests
```bash
cd BE && npm test           # 60 tests: auth, search, double-booking lock, 5-try timeout, cancel/reschedule, KYC upload, admin
```
