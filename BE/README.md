# DailyHomeCare API (BE)

Node.js + Express + TypeScript + MySQL 8 (plain SQL via `mysql2`).

## Commands
| Command | Does |
|---|---|
| `npm run db:local:start` / `db:local:stop` | Private dev MySQL (port 3307, no password). **Dev only.** |
| `npm run migrate` | Applies `migrations/*.sql` once each |
| `npm run seed` | 20 fake Rajkot carers, 6 services, demo patient, dev admin (refuses to run in production) |
| `npm run create-admin` | `ADMIN_PHONE=.. ADMIN_EMAIL=.. ADMIN_PASSWORD='12+ chars' npm run create-admin` |
| `npm run dev` | API with auto-reload on `:4000` (starts the 15 s offer-expiry background job) |
| `npm test` | 89 unit + integration tests (uses database `dailyhomecare_test`) |
| `npm run simulate-drive` | Simulates a carer driving a multi-turn path in Rajkot over Socket.io so you can watch the patient live map move |
| `npm run build` / `npm start` | Compile to `dist/` and run for test/production |

## Using your own MySQL instead
Edit `.env`: `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME`. Create two databases (`dailyhomecare`, `dailyhomecare_test`) with `utf8mb4`.

## Environments
| | development | test (staging) | production |
|---|---|---|---|
| `NODE_ENV` | development | production | production |
| `OTP_DEV_MODE` | true (OTP in response) | **false** | **false** (server refuses to start otherwise) |
| Secrets | defaults OK | real random secrets | real random secrets (server refuses `change-me`) |
| SMS | console | real SMS provider (DLT) | real SMS provider (DLT) |

## API (base `/api/v1`)
| Endpoint | Auth | Purpose |
|---|---|---|
| `POST /auth/otp/send`, `/auth/otp/verify` | – | Phone OTP login/signup (5-try lockout, 30 s cooldown) |
| `POST /auth/role` | user | Choose `PATIENT` / `FAMILY` / `CARER` (never `ADMIN`) |
| `POST /auth/refresh`, `/auth/logout` | – | Rotating refresh tokens with reuse detection |
| `POST /auth/password/set`, `/auth/email/login` | user / – | Email + password login |
| `GET/PATCH /me`, `GET/POST /me/consents` | user | Profile & DPDP consent log |
| `GET /services`, `/cities` | – | Catalogue |
| `GET/PUT /addresses/primary`, `GET/POST/DELETE /addresses` | patient | Single primary address ("My address") for Self bookings + historical address rows |
| `GET /location/states-cities`, `/location/geocode`, `/location/reverse` | – | Indian states/cities dropdowns, city geocoding, and cached reverse geocoding with manual fallback |
| **`GET /carers/search`**, `GET /carers/:id` | patient/family | Nearest-first carer search & verified public profile |
| **`POST /bookings/quote`**, **`POST /bookings`** | patient/family | Price quote & create booking (`direct` or `nearest` mode) |
| `GET /bookings`, `GET /bookings/:id` | user | List & detail (full address released to carer only after `accepted`) |
| `GET /bookings/:id/cancel-preview`, `POST /cancel` | user | Fee preview (0%/50%/100%) & cancel (carer cancel auto-reoffers) |
| `POST /bookings/:id/reschedule` | patient/family | Reschedule to new slot & re-offer |
| `POST /bookings/:id/on-the-way`, `/check-in`, `/complete` | carer | Visit status lifecycle (4-digit OTP or 200 m GPS check-in) |
| **`GET /offers`**, `POST /offers/:id/accept`, `/reject` | carer | Incoming offers with countdown; `SELECT ... FOR UPDATE` lock (`409 SLOT_TAKEN`) |
| `GET/PUT /carer/profile`, `PUT /services`, `PUT /availability` | carer | Carer registration, rates (min/max checked), weekly schedule |
| `POST/DELETE /carer/time-off` | carer | Block unavailable dates |
| `POST /carer/documents`, `GET /:id/file`, `DELETE /:id` | carer | Private KYC upload (JPG/PNG/WebP/PDF <= 5 MB, masked Aadhaar last-4 only) |
| `POST /carer/submit-verification` | carer | Submit application (`draft`/`rejected` → `pending`) |
| `POST /carer/online`, `/carer/location` | carer | Go online/offline & live location updates |
| **`GET /admin/live-ops`** | admin | Active, unassigned, late bookings & carer counts |
| `GET /admin/carers`, `GET /admin/carers/:id`, `GET /admin/documents/:docId/file` | admin | Approval queue, carer detail & authenticated document viewer |
| `POST /admin/carers/:id/approve`, `/reject`, `/suspend` | admin | Verification decisions with checklist & audit log |
| `GET /admin/bookings`, `GET /:id/nearest-carers`, `POST /:id/assign` | admin | Bookings management & manual assignment |
| `GET /admin/audit-logs` | admin | Insert-only audit trail |
| **`GET /bookings/:id/tracking`** | booking parties / admin | REST fallback for live tracking (`403` unless `status = 'on_the_way'` and caller is allowed; admin reads are audit-logged) |
| `POST /bookings/:id/tracking/reroute` | assigned carer | Explicit reroute for full-screen Carer Navigation Mode (rate-limited to 1 per 30 s per booking) |

## Live Carer Tracking (Socket.io + Maps + DPDP Privacy)

Tracking is active **only** while `booking.status = 'on_the_way'`. It starts when the carer taps **I am on the way** (after accepting the EN/HI/GU location-sharing consent recorded in `POST /api/v1/me/consents`) and stops automatically at check-in, cancellation, completion, or expiry — clearing `carer_profiles.live_lat/live_lng`.

### Real-time Gateway (`/socket.io`)
- Authenticates with the user's JWT (`auth: { token }`).
- Rooms: `booking:{bookingId}` — membership is verified on every `booking:join` (only the booking customer, explicitly permitted family members in `booking_tracking_permissions`, the assigned carer, and admin/support may join).
- `carer:location` `{ bookingId, lat, lng, heading, speed, accuracy, ts }` — validated for assigned carer, `on_the_way` status, `accuracy < 100 m`, fresh timestamp, and 1 per 3 s rate limit.
- Server broadcasts `booking:location`, fires one `booking:arriving` notification within 150 m, persists snapshots to `carer_location_log` every 30 s (90-day retention via hourly purge job), and logs `fraud_flags` for speed jumps > 150 km/h or client `isMocked` flags.

### Maps & Routing Configuration
- **Backend (`BE/.env`)**:
  - `GOOGLE_MAPS_KEY` — Server-side Google Directions API key (never hard-coded). If omitted or if Google fails, falls back automatically to `straight-line distance × 1.4 / 20 km/h`.
  - `ROUTING_PROVIDER` — `google`, `osrm`, or `fallback` (swappable in `src/modules/tracking/routing.ts`).
- **Frontend (`FE/.env`)**:
  - `VITE_MAP_PROVIDER=leaflet` (default in development: uses Leaflet + OpenStreetMap tiles at zero cost).
  - `VITE_MAP_PROVIDER=google` + `VITE_GOOGLE_MAPS_KEY=<restricted browser key>` for production Google Maps JavaScript API.

### Setting a Google Cloud Billing Alert (Recommended before Production)
1. Open [Google Cloud Console → Billing → Budgets & alerts](https://console.cloud.google.com/billing/budgets).
2. Click **Create Budget**, select the project hosting your Maps/Directions keys, and set a monthly target (e.g., ₹2,000 / \$25).
3. Configure threshold alert rules at **50%**, **90%**, and **100%** of actual and forecasted spend, and add email notifications.
4. Restrict **two separate keys** in **APIs & Services → Credentials**:
   - **Frontend key (`VITE_GOOGLE_MAPS_KEY`)**: restrict by **HTTP referrer** (your production domain only) and API restriction = **Maps JavaScript API**.
   - **Backend key (`GOOGLE_MAPS_KEY`)**: restrict by **server IP address** and API restriction = **Directions API** (or Routes API).

### Running the Rajkot Drive Simulator Demo
With both the BE (`:4000`) and FE (`:5173`) servers running:
```bash
cd BE
npm run simulate-drive
```
Or target an existing `on_the_way` booking:
```bash
BOOKING_ID=<booking-uuid> npm run simulate-drive
```
The script prints the direct patient URL (`http://127.0.0.1:5173/bookings/<id>`) and drives a multi-turn path from Race Course Ring Road → Yagnik Road → KKV Hall → Kalawad Road, ending within 150 m so **"Arriving now"** triggers live.

### Full-Screen Carer Navigation Mode
- Tap **Start navigation** on the carer's active `on_the_way` booking screen (the existing **Navigate** Google Maps deep-link button remains available as a backup).
- Renders a mobile-first dark map (Google Maps dark style or dark-filtered Leaflet OSM in dev) with a thick blue trimmed remaining route, rotating blue heading arrow, heading-up + 45° tilt (where supported), green turn banner with a **Then** next-turn row, live off-route rerouting (`>50 m` for 10 s, capped at 1 per 30 s), optional speech-synthesis voice guidance (default OFF, EN/HI/GU), arrival check-in card within 150 m, and a **Stop navigation?** close confirmation.
- Works live with `npm run simulate-drive`: open the booking as the carer, tap **Start navigation**, and run `npm run simulate-drive` to watch turns advance and the driven route trim automatically.

### Carer Onboarding, Photo Rules & Public Profile Card (`009_carer_rich_profile.sql`)
- **Limits (enforced in both API and UI)**: headline (60 chars), bio (300 chars), experience years (0–40), past roles (max 3), skills (max 8 from fixed `skills` table), qualifications (max 3), languages (max 5), private references (max 2).
- **Photo pipeline (`POST /api/v1/carer/photo`)**: square cropper in UI, JPG/PNG max 5 MB, rejects `< 400 px` (`PHOTO_TOO_SMALL`), strips EXIF, generates 800×800 and 200×200 JPEG via `sharp`. Stays `pending` until admin approves; `GET /api/v1/carers/:id/photo` returns `404` unless both carer verification and photo are `approved`.
- **Content safety & shadow moderation**: auto-blocks phone numbers, emails, URLs, off-platform payment terms (`UPI`, `pay directly`), and profanity. Editing `headline`, `bio`, or `photo` on an already-approved carer queues a pending edit for admin while keeping the approved version live.
- **Completeness gate**: `photo 20`, `bio 15`, `skills 15`, `experience 15`, `qualifications 15`, `languages 10`, `services 10` (total 100). Carers below 100% receive `403 PROFILE_INCOMPLETE` when trying to go online.
- **Admin review (`AdminCarerKycModal` → Profile Review)**: side-by-side public profile preview, private admin-only details, per-item Approve/Reject for photo, bio/headline, and qualifications (sets verified tick), plus verified badges checklist. Every action writes to `audit_logs`.
- **DPDP privacy**: explicit allow-list on `GET /api/v1/carers/search` and `GET /api/v1/carers/:id` (never leaks full name, phone, email, DOB, exact address, references, or ID numbers); DPDP consent logged via `POST /api/v1/me/consents`; background purge job (`src/jobs/rejectedFilesPurge.ts`) deletes rejected applicant files after 30 days.

### Public Caregiver Portfolio Page (`/c/:slug`, `010_caregiver_public_portfolio.sql`)
- **Slug & public API**: Each caregiver receives a unique, non-PII, non-guessable slug (`first-l-xxxxx`, e.g. `/c/meena-p-4f8k2`). `GET /api/v1/public/caregivers/:slug` requires no login, returns an explicit allow-list of fields, is rate-limited (`60 req/min`), cached for 60 s, and returns generic `404 PROFILE_NOT_AVAILABLE` for unapproved/suspended/rejected/deleted/missing profiles.
- **Server-side Open Graph / Twitter cards**: `GET /c/:slug` on the Express server renders `og:title`, `og:description`, `og:image` (approved photo only), `twitter:card`, and `robots: noindex, nofollow` (toggleable via `platform_settings.public_profiles_indexable = 'true'`).
- **Direct booking from portfolio**: Tapping a service and **Book {firstName}** navigates to `/book?caregiver=<slug>&serviceId=<id>` (preserving the return URL across `/login?next=...` if logged out), skips nearest search, diagnoses out-of-radius (`422 CARER_OUT_OF_RADIUS`) vs unavailable slot (`409 CARER_UNAVAILABLE`) with a **Show nearby caregivers** CTA, and expires direct offers on decline/timeout rather than silently offering others.
- **Sharing & links**: Search cards link directly to `/c/:slug`; Caregiver Home includes a **My public caregiver page** card (copy link, WhatsApp share, preview, anonymous view count); Admin KYC review modal includes a **View public page** link.




