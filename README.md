# FCSIT Event Hub System

WIA2006 Systems Analysis, Modelling and Design, Group Suibian (OCC 3, Universiti Malaya, session 2026/2027).

A mobile-responsive web platform for FCSIT events: discover events, register or apply, get a personal rotating QR ticket, and check in at the door.

## Repository layout

| Folder | Contents |
|---|---|
| `web/` | Next.js (React + Node.js) app, the prototype |
| `supabase/` | PostgreSQL schema migrations and demo seed data |
| `diagrams/` | draw.io source files: FDDs, context diagram, Level-0 DFD, ERD, use case diagram, activity diagrams |
| `docs/` | Data dictionary and other report material |

## Run the prototype

```powershell
cd web
copy .env.example .env.local   # then fill in the two Supabase values
npm install
npm run dev
```

Open http://localhost:3000. The database lives in the Supabase project `fcsit-event-hub`; apply `supabase/migrations/*.sql` in order to a fresh project, then `supabase/seed.sql` for demo events.

For local demos, switch off "Confirm email" in Supabase (Authentication > Providers > Email) so new accounts can sign in immediately.

## Status

Iteration 1 (MVP, due 13 Dec 2026) is built: sign-up and sign-in, organiser requests and admin approval, event creation and publishing, registration with seat control and waitlist, rotating 30-second QR ticket, organiser scanner with duplicate and expiry checks, attendance list and CSV export.

Since then: profile page with private photo storage, organisers can edit their events, and (iteration 2) students can cancel a registration or leave the waitlist up to the event start. The freed seat goes to the first waitlisted student with a new QR ticket, in the same database transaction. Adding seats or reopening an event promotes waitlisted students too.

Resume screening (iteration 2): organisers set criteria for an application event (required and nice-to-have skills, minimum CGPA, programmes, minimum year). Students apply with a PDF resume; the server reads its text and the database matches it against the criteria, marking each applicant eligible, needs review or not eligible with the matched and missing reasons. Organisers review the ranked list, open resumes through short-lived private links, and accept or reject. Accepted applicants get a ticket while seats last, then join the waitlist. Nobody is rejected automatically.

Also added: "Forgot password?" reset by email.

Finishing iteration 2:

- **Notices** (`/notifications`, bell in the header): registered, waitlisted, promoted, application received, accepted, rejected, cancelled and certificate ready. A database trigger writes one notice for every status change. Notices are shown inside the app; they are not e-mailed.
- **Reminders**: Supabase Cron runs `send_event_reminders()` every 15 minutes and reminds everyone holding a seat once, within 24 hours of the start.
- **Certificates**: after the event ends, the organiser clicks "Generate certificates". Only students who were scanned in can download the PDF. Built-in PDF fonts cover Latin letters only, so other scripts (for example Chinese characters) are left out of the printed name.
- **Participation history** (`/history`): every event joined, with attended, absent or cancelled.
- **Search** on the Events page by title, venue or description, and by registration type. Cards show seats left.
- Organisers set when registration opens and the cancellation deadline.
- Closing an event stops registration and hides it from the list; students who already joined keep their page and QR ticket.

## Demo roles

Accounts are created through the sign-up page. To make an admin, run in the Supabase SQL editor: `update public.users set role = 'admin' where email = '<your email>';`. Students then request organiser access from the Events page and the admin approves them at `/admin`.
