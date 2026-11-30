# DailyHomeCare web app (FE)

React + Vite + TypeScript, mobile-first, elderly-friendly (large text, big buttons, A−/A+ text size).
Languages: English, Hindi, Gujarati (text needs native-speaker review before launch).

```bash
npm install
npm run dev        # http://localhost:5173 (calls the API on :4000 through a dev proxy)
npm run build      # production build in dist/
```
For test/production builds set `VITE_API_URL` (see `.env.example`).

Screens built so far:
- **Shared:** Login (Phone OTP with resend + Email login + DPDP consent), Role select, Bookings list, Booking detail & live timeline
- **Patient / Family:** Find a carer (nearest first, filters, emergency, carer profile modal), Booking summary & confirm, Cancel with fee preview & Reschedule, Visit check-in OTP
- **Carer:** Incoming requests with live countdown (area-only before accept → full address after accept), Visit actions (On the way → OTP Check-in → Complete), Online/Offline toggle, Carer registration, services/rates, weekly availability & KYC document upload
- **Admin panel (`/admin`):** Live ops dashboard, Carer approval queue with document viewer & checklist (Approve / Reject / Suspend), Bookings list & manual nearest-carer assignment, Audit log
