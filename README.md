# Shifaa Backend

REST API for a clinic and medical-centre management system with an Arabic-first interface: staff
accounts and roles, patient records, doctor schedules, appointment booking, visits and
prescriptions, billing and payments, and operational reporting.

The API answers with Arabic user-facing messages, so the same strings can be shown directly in the
interface.

## Contents

- [Features](#features)
- [Tech stack](#tech-stack)
- [Architecture](#architecture)
- [Requirements](#requirements)
- [Setup and run](#setup-and-run)
- [Scripts](#scripts)
- [Environment variables](#environment-variables)
- [Seed accounts](#seed-accounts)
- [Demo data](#demo-data)
- [API overview](#api-overview)
- [Data model](#data-model)
- [Project structure](#project-structure)
- [Conventions](#conventions)
- [Roadmap](#roadmap)
- [Before production](#before-production)

## Features

- **Role-based access** for four roles: `MANAGER`, `RECEPTIONIST`, `DOCTOR`, `PATIENT`. Access is
  enforced per route and per record, so a doctor only reaches patients assigned to them and a
  patient only reaches their own data.
- **Authentication** with JWT access tokens and a refresh token in an httpOnly cookie. Passwords
  are hashed with bcrypt (cost 12), and sensitive fields are stripped from every JSON response.
- **Patients**: contact details, national ID, medical history, allergies, chronic conditions, soft
  deactivation.
- **Doctors and specialties**: licence number, consultation fee, weekly schedules with a
  configurable slot length, and day offs. Creating a doctor also creates their consultation service
  at the same price.
- **Appointments**: booking checks that the doctor is active, not on a day off, and that the time
  lands inside an active schedule on the slot grid. A per-doctor unique key on the active slot
  blocks double booking, and cancelling frees it. Status flow: `BOOKED`, `CHECKED_IN`,
  `COMPLETED`, `CANCELLED`, `NO_SHOW`.
- **Visits and prescriptions**: diagnosis and notes per visit, prescriptions with several drug
  lines (dosage, frequency, duration, instructions). Recording a visit for an appointment marks
  that appointment completed.
- **Billing**: priced services, invoices built from service line items, discounts (manager only),
  and cash or card payments. A payment cannot exceed the invoice total, and the invoice moves
  between `UNPAID`, `PARTIAL` and `PAID` as payments arrive.
- **Reporting**: a dashboard with per-role metrics and a date-range report covering appointments,
  visits, invoices, payments and outstanding balances.
- **Audit log**: creates, updates, status changes, cancellations and record views are stored with
  the acting user, entity and IP address.

## Tech stack

| Layer | Choice |
| --- | --- |
| Runtime | Node.js, ES modules |
| Server | Express 5 |
| Language | TypeScript |
| ORM | Prisma 6 (`@prisma/client`) |
| Database | PostgreSQL |
| Validation | zod |
| Auth | jsonwebtoken, bcryptjs, cookie-parser |
| Other | cors, dotenv |
| Tooling | tsx for development, tsc for the build |

## Architecture

```text
client
  │  HTTPS, JSON, Bearer token or accessToken cookie
  ▼
Express app (src/server.ts)
  │  cors  →  express.json  →  cookieParser
  │  authenticate  →  authorize(...roles)  →  handler
  │                                            │
  │                                            ├─ zod schema validates the request body
  │                                            ├─ Prisma query or transaction
  │                                            └─ JSON response (sanitised)
  ▼
PrismaClient (src/prisma.ts)  →  PostgreSQL
```

**Request flow.** `src/server.ts` builds the app and registers middleware in this order: CORS
(origin from `FRONTEND_URL`, credentials enabled), JSON body parsing with a 2 MB limit, and cookie
parsing. Public routes (`/api/health` and the auth entry points) are declared first. Everything
after `app.use('/api', authenticate)` needs a valid access token.

**Validation.** Each handler parses its body with a small zod schema declared next to the route and
answers `400` with the first validation message. Unique-constraint failures are translated per
route (`409` for a duplicate email, licence number or slot), and a final error middleware maps any
remaining Prisma error to `400` and everything else to `500`.

**Data access.** All database work goes through the single Prisma client in `src/prisma.ts`. Writes
that touch more than one table run inside `prisma.$transaction`: registration, patient creation,
doctor creation, invoice creation and payment recording.

**Authentication.** `POST /api/auth/login` verifies the password with bcrypt, stores a fresh random
refresh token on the user row, and sets it as an httpOnly `refreshToken` cookie (`sameSite: lax`,
`secure` in production). The response carries a short-lived access token signed with
`JWT_ACCESS_SECRET` holding `{ id, role, fullName }`. Clients send it as `Authorization: Bearer` or
in an `accessToken` cookie. `POST /api/refresh` reads the cookie, looks the user up by the stored
token and issues a new access token. `POST /api/auth/logout` clears both.

**Response hygiene.** A middleware mounted after authentication walks each JSON response and drops
`passwordHash` and `refreshToken`, so a Prisma record can be returned without leaking those fields.

**Roles.** `authorize(...roles)` guards a route by role. Ownership rules that depend on the record
live inside the handler: a doctor can only change their own appointments, record visits for their
own patients and write prescriptions on their own visits; a patient can only read their own
profile, appointments, visits and invoices, and can only cancel a future appointment of their own.

| Role | Scope |
| --- | --- |
| `MANAGER` | Users and roles, specialties, doctors, schedules, day offs, services, drugs, invoices and payments, discounts, reports, patient records. |
| `RECEPTIONIST` | Patient records, appointments and their statuses, visit history (read), invoices and payments, reports, dashboard. |
| `DOCTOR` | Own schedule and appointments, assigned patients, visits, diagnoses and prescriptions, dashboard. |
| `PATIENT` | Own profile, own appointments (book and cancel), own visits and prescriptions, own invoices, dashboard. |

## Requirements

- Node.js 20.19+ or 22.12+
- PostgreSQL 17 (any Prisma-compatible version works)
- npm

## Setup and run

### 1. Create the database

```bash
createdb shifaa
```

Or from `psql`:

```sql
CREATE DATABASE shifaa;
```

### 2. Install dependencies

```bash
npm install
```

### 3. Configure the environment

```bash
cp .env.example .env
```

On Windows PowerShell:

```powershell
Copy-Item .env.example .env
```

Then set `DATABASE_URL` to your PostgreSQL connection string and replace both JWT secrets with long
random values of your own.

### 4. Create the schema and load the base data

```bash
npm run prisma:generate
npm run prisma:migrate
npm run prisma:seed
```

`prisma:migrate` runs `prisma migrate dev`, which applies everything in `prisma/migrations` and
creates the schema. Never run `prisma migrate reset` against a database whose data you want to keep.

### 5. Start the API

```bash
npm run dev
```

The server listens on `http://localhost:4000` unless `PORT` says otherwise. Check it:

```bash
curl http://localhost:4000/api/health
```

A healthy answer is `{"status":"ok","service":"Shifaa API","database":"connected"}`. When
PostgreSQL is unreachable the same endpoint returns `503` with `database: "disconnected"`.

### Production build

```bash
npm run build
npm start
```

`npm run build` compiles `src/` into `dist/` with `tsc`, and `npm start` runs `dist/server.js`.

## Scripts

| Command | Runs |
| --- | --- |
| `npm run dev` | `tsx watch src/server.ts` |
| `npm run build` | `tsc` |
| `npm start` | `node dist/server.js` |
| `npm run prisma:generate` | `prisma generate` |
| `npm run prisma:migrate` | `prisma migrate dev` |
| `npm run prisma:seed` | `tsx prisma/seed.ts` |

## Environment variables

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | PostgreSQL connection string, including user, password, port and database name. |
| `PORT` | API port. Defaults to `4000`. |
| `FRONTEND_URL` | Origin allowed by CORS. Defaults to `http://127.0.0.1:5173`. |
| `JWT_ACCESS_SECRET` | Signing secret for access tokens. Use a long random value. If it is missing the code falls back to a built-in development secret, so always set it. |
| `ACCESS_TOKEN_TTL` | Access token lifetime. Defaults to `15m`. |
| `JWT_REFRESH_SECRET` | Reserved in `.env.example` for a signed refresh token. The current code issues a random refresh token and stores it on the user row, so this value is not read yet. |
| `REFRESH_TOKEN_TTL` | Also reserved: declared in `.env.example`, not read yet. The refresh cookie lifetime is set in `src/server.ts` (7 days on register, 24 hours or 30 days with `remember` on login). |

`NODE_ENV` is read as well: in `production` the cookies are marked `secure` and Prisma logs errors
only. It is not in `.env.example` because it belongs to how the process is started.

`.env` is git-ignored. Only `.env.example` is versioned, and it must never hold real credentials.

## Seed accounts

`npm run prisma:seed` creates these accounts, all with the password `Admin@123`:

| Role | Email |
| --- | --- |
| `MANAGER` | `manager@shifaa.local` |
| `RECEPTIONIST` | `reception@shifaa.local` |
| `DOCTOR` | `doctor1@shifaa.local`, `doctor2@shifaa.local`, `doctor3@shifaa.local` |
| `PATIENT` | `patient@shifaa.local` |

It also creates three specialties (dermatology, cardiology, paediatrics), one doctor per specialty
with a 09:00-17:00 schedule on every day of the week, a consultation service per doctor, one
patient record and three drugs. Usernames match the email prefix (`manager`, `doctor1`, and so on).
The seed is idempotent: it upserts by email or unique name, so it can be run again.

These are development credentials. Change or remove them before the API is reachable by anyone
else.

## Demo data

After the base seed, load a larger demo set:

```bash
npx tsx prisma/seed-demo.ts
```

It creates 20 patients (`demo.patient.01@shifaa.local` to `demo.patient.20@shifaa.local`, password
`Demo@123`) with appointments spread across all five statuses, plus a completed visit for each
completed appointment. Run the base seed first, since the demo seed stops with an error when no
doctors exist. There is no npm script for it because it is a one-off helper.

## API overview

Every route is prefixed with `/api`. Apart from `/api/health` and the auth entry points, a valid
access token is required, sent as `Authorization: Bearer <token>` or in an `accessToken` cookie.

### Authentication

| Method and path | Roles | Notes |
| --- | --- | --- |
| `GET /api/health` | public | Service and database status. |
| `POST /api/auth/register` | public | Self-registration; always creates a `PATIENT` user with a patient record. Fields: `fullName`, `email`, `username` (optional), `phone` (optional), `nationalId`, `password`, `confirmPassword`. Returns an access token and sets the refresh cookie. |
| `POST /api/auth/login` | public | `identifier` (email or username), `password`, optional `remember`. Returns an access token and sets the refresh cookie. |
| `POST /api/auth/logout` | any signed-in user | Clears the stored refresh token and the cookie. |
| `GET /api/auth/me` | any signed-in user | Current user with their patient or doctor profile. |
| `POST /api/refresh` | refresh cookie | Issues a new access token. |

### Dashboard

| Method and path | Roles | Notes |
| --- | --- | --- |
| `GET /api/dashboard` | all four | Today's appointments and status counts, scoped to the role. Manager and receptionist also get active patient and doctor counts and today's revenue; a doctor gets today's visits and their assigned patient count; a patient gets their visit, prescription and upcoming appointment counts. |

### Users

| Method and path | Roles | Notes |
| --- | --- | --- |
| `GET /api/users` | manager | List users without sensitive fields. |
| `POST /api/users` | manager | Create a `MANAGER` or `RECEPTIONIST` account. |
| `PATCH /api/users/:id` | manager | Update name, phone, role or active flag. A manager cannot deactivate their own account while signed in. |

### Patients

| Method and path | Roles | Notes |
| --- | --- | --- |
| `GET /api/patients` | manager, receptionist, doctor | `?search=` matches national ID, name or phone. Doctors only see patients with an appointment with them. |
| `POST /api/patients` | manager, receptionist | Creates the user and the patient record in one transaction. |
| `GET /api/patients/:id` | manager, receptionist, doctor, patient | Full profile with appointments, visits, prescriptions and invoices. Doctors and patients are limited to records they are allowed to see. |
| `PATCH /api/patients/:id` | manager, receptionist | Update profile and medical fields. |
| `DELETE /api/patients/:id` | manager | Soft deactivation; the row is kept. |

### Doctors and specialties

| Method and path | Roles | Notes |
| --- | --- | --- |
| `GET /api/specialties` | any signed-in user | Active specialties with a doctor count. |
| `POST /api/specialties` | manager | Create a specialty. |
| `PATCH /api/specialties/:id` | manager | Rename, describe or deactivate. |
| `GET /api/doctors` | any signed-in user | Active doctors with user, specialty, schedules and day offs. |
| `POST /api/doctors` | manager | Creates the user, the doctor and their consultation service in one transaction. |
| `PATCH /api/doctors/:id` | manager | Update specialty, licence, fee, bio or active flag; a fee change is pushed to the doctor's consultation service. |
| `POST /api/doctors/:id/schedules` | manager | Add a weekly window: `dayOfWeek` 0-6, `startTime`, `endTime`, `slotLength` 10-240 minutes. |
| `POST /api/doctors/:id/day-offs` | manager | Add a single unavailable date. |

### Appointments

| Method and path | Roles | Notes |
| --- | --- | --- |
| `GET /api/appointments` | all four | Scoped: a doctor sees their own, a patient sees their own. |
| `POST /api/appointments` | manager, receptionist, patient | `doctorId`, `scheduledAt` (ISO datetime), optional `reason`. A patient books for themselves only. |
| `PATCH /api/appointments/:id/status` | manager, receptionist, doctor | One of the five statuses; a doctor is limited to their own appointments. |
| `PATCH /api/appointments/:id/cancel` | any signed-in user, scoped | Staff can cancel any appointment; a patient only their own future `BOOKED` or `CHECKED_IN` one. |

### Visits, prescriptions and drugs

| Method and path | Roles | Notes |
| --- | --- | --- |
| `GET /api/visits` | all four | Scoped by role, with prescriptions, items and drugs included. |
| `POST /api/visits` | manager, doctor | `patientId`, optional `doctorId`, optional `appointmentId`, `diagnosis`, optional `notes`. A doctor must have an appointment with that patient. |
| `POST /api/prescriptions` | manager, doctor | `visitId`, optional `notes`, and at least one item (`drugId`, `dosage`, `frequency`, `duration`, optional `instructions`). |
| `GET /api/drugs` | any signed-in user | Active drugs, alphabetical. |
| `POST /api/drugs` | manager | Add a drug with an optional unit. |

Prescriptions are read back through their visit; there is no separate prescription list endpoint.

### Services, invoices and payments

| Method and path | Roles | Notes |
| --- | --- | --- |
| `GET /api/services` | any signed-in user | Active services with specialty and doctor name. |
| `POST /api/services` | manager | Name, optional description, non-negative price, optional specialty. |
| `GET /api/invoices` | manager, receptionist, patient | With items, services and payments. A patient sees only their own. |
| `POST /api/invoices` | manager, receptionist | `patientId`, optional `visitId`, optional `discountAmount`, and at least one `{ serviceId, quantity }` item. Prices and totals come from the services, and a discount above zero requires a manager. |
| `POST /api/payments` | manager, receptionist | `invoiceId`, positive `amount`, `method` (`CASH` or `CARD`), optional `reference`. Overpayment is rejected. |

### Reports

| Method and path | Roles | Notes |
| --- | --- | --- |
| `GET /api/reports` | manager, receptionist | `?from=&to=`; defaults to the current month. Returns appointment, visit and invoice counts, total payments, outstanding balance, payments by method and appointments by status. |

## Data model

The schema lives in `prisma/schema.prisma`; migrations are in `prisma/migrations`.

| Model | Purpose |
| --- | --- |
| `User` | Login identity: email, username, password hash, role, active flag, refresh token, last login. |
| `Patient` | Patient profile linked to a user: national ID, gender, date of birth, address, medical history, allergies, chronic conditions. |
| `Doctor` | Doctor profile linked to a user: specialty, licence number, consultation fee, bio. |
| `Specialty` | Medical specialty, with its doctors and services. |
| `DoctorSchedule` | Weekly window per doctor: day of week, start and end time, slot length in minutes. |
| `DoctorDayOff` | A single date the doctor is unavailable. |
| `Appointment` | Patient, doctor, scheduled time, status, reason, and the active slot key that prevents double booking. |
| `Visit` | A consultation: patient, doctor, optional appointment, diagnosis, notes, timestamp. |
| `Prescription` / `PrescriptionItem` | Prescription header for a visit plus its drug lines. |
| `Drug` | Drug catalogue entry with unit. |
| `Service` | Billable service with a price, optionally tied to a specialty and to one doctor (the consultation fee). |
| `Invoice` / `InvoiceItem` | Invoice with patient, optional visit, subtotal, discount and total, plus priced line items. |
| `Payment` | Payment against an invoice: amount, method, reference, who received it. |
| `AuditLog` | Action, entity, optional details and IP address, linked to the acting user. |

Relationships in short: a `User` has at most one `Patient` or `Doctor` profile; a `Doctor` belongs
to one `Specialty` and has many schedules, day offs, appointments and visits; an `Appointment`
belongs to one patient and one doctor and has at most one `Visit`; a `Visit` has many
`Prescription`s; an `Invoice` belongs to a patient, may point at a visit, and has many items and
payments.

## Project structure

```text
backend/
├── prisma/
│   ├── schema.prisma          # data model
│   ├── migrations/            # SQL migrations applied by prisma migrate
│   ├── seed.ts                # base accounts, specialties, doctors, drugs
│   └── seed-demo.ts           # 20 demo patients with appointments and visits
├── src/
│   ├── server.ts              # Express app, middleware and all route handlers
│   ├── auth.ts                # password hashing, JWT helpers, authenticate and authorize
│   └── prisma.ts              # PrismaClient instance
├── .env.example               # environment template
├── .gitignore
├── package.json
├── package-lock.json
└── tsconfig.json
```

`src/server.ts` holds the whole HTTP surface in one file, ordered as the routes are registered:
health, auth, dashboard, patients, appointments, specialties and doctors, visits and prescriptions,
services and invoices, users, reports, then the error middleware and `app.listen`.

## Conventions

- **Validation in the handler.** Each route declares its zod schema inline, next to the code that
  uses it, rather than sharing a central schema module.
- **Arabic messages.** Errors and confirmations are Arabic strings, ready to show in the interface.
  Field names, statuses and codes stay in English.
- **One Prisma client.** All database access goes through `src/prisma.ts`; multi-table writes use
  transactions.
- **Soft deletes.** Patients and doctors carry an `isActive` flag; the delete endpoint deactivates
  rather than removing rows.
- **Money as Decimal.** Amounts use `Decimal(12, 2)` in Postgres and are converted to numbers only
  when a total is calculated or returned.
- **Timestamps.** Stored as `DateTime`, sent as ISO strings; the dashboard slices them to
  `YYYY-MM-DD` and `HH:mm` for display.
- **Audit trail.** Mutating routes and record views write an `AuditLog` row through the `audit`
  helper in `src/server.ts`.
- **ES modules.** `"type": "module"` with `NodeNext` resolution, so relative imports carry a `.js`
  extension.

## Roadmap

Known gaps in the current code, in rough order of value:

- Automated tests for the auth, booking and payment rules.
- An OpenAPI description so the API can be explored without reading `src/server.ts`.
- Refresh token rotation, and revoking every session at once (one stored token per user today).
- Password reset and email verification; account creation currently relies on staff-set passwords.
- Pagination and filtering on the list endpoints, which return full collections today.
- Rate limiting and security headers, plus a container or compose file for local setup.

## Before production

- Change or delete the seeded accounts and their passwords.
- A patient or doctor created through the API without a `password` gets the fallback
  `Change@Me123`. Always pass a password, or force a reset before handing the account over.
- Generate new, long, random values for the JWT secrets.
- Serve the API over HTTPS and point `FRONTEND_URL` at the real front-end origin.
- Use a PostgreSQL role with only the privileges the API needs, and keep `.env` out of version
  control.
- Review retention, access and audit requirements for medical and financial data before handling
  real records.
