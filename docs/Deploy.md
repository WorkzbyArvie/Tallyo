---
title: Deploy (Vercel + Supabase)
tags:
  - devops
---

# Deploying Tallyo

**Stack:** Next.js on **Vercel**, with database and auth on **Supabase** (PostgreSQL + Supabase Auth).
Do this once per environment (production, and optionally staging).

> [!warning] Not MongoDB
> Tallyo's money integrity depends on PostgreSQL:
> - gap-free receipt numbers (`UPDATE … RETURNING`)
> - row locks
> - append-only triggers
> - Row Level Security
>
> Supabase *is* the hosted database, so there is no separate DB server to run.

## 1. Supabase project
1. Create a project at supabase.com. **Region: Southeast Asia (Singapore)**, the same region as Vercel `sin1`.
2. Rotate anything that was ever pasted in chat (database password, service_role key).
3. **Project Settings → Database → Connection string**:
   - `DATABASE_URL`: the **Transaction pooler** string (port 6543), then append `?pgbouncer=true&connection_limit=1`.
   - `DIRECT_URL`: the **Direct** or **Session** string (port 5432). Used only for migrations.
4. **Project Settings → API**: copy the Project URL and the `anon` public key.

## 2. Supabase Auth (email verification)
1. **Authentication → Providers → Email**:
   - Enable the Email provider.
   - Turn **Confirm email** on.
   - Set the minimum password length to 10, and **Password requirements** to *Lowercase, uppercase letters, digits and symbols* (the same rule Tallyo enforces).
   - Turn on *Prevent use of leaked passwords* (available on the Pro plan).
2. **Authentication → URL Configuration**:
   - **Site URL:** `https://your-domain` (the same value as `NEXT_PUBLIC_SITE_URL`)
   - **Redirect URLs:** `https://your-domain/auth/callback` and `https://your-domain/auth/confirm`
3. **Authentication → Email Templates**: paste the branded templates from `supabase/templates/`.
   - *Confirm signup* gets `confirm-signup.html`. Subject: `Confirm your Tallyo account`.
   - *Reset password* gets `reset-password.html`. Subject: `Reset your Tallyo password`.

   These use the `token_hash` link (`/auth/confirm`). Email scanners that pre-open links cannot use up the token, because verification happens on our server.
4. **Custom SMTP (required for real users):** Supabase's built-in sender allows only a few emails per hour and is meant for testing.
   1. Create an account with Resend, Postmark or Amazon SES.
   2. Verify your domain with SPF, DKIM and DMARC records.
   3. Enter the SMTP details under **Authentication → Emails → SMTP Settings**, with sender `Tallyo <no-reply@your-domain>`.
5. **Optional: Attack Protection.** Enable CAPTCHA (hCaptcha/Turnstile) if you see bot sign-ups.

## 3. Database schema
On your computer, with `.env` pointing at the Supabase project:

```bash
pnpm install
pnpm db:deploy        # prisma migrate deploy: tables + RLS, triggers, constraints
```

`00000000000001_rls_and_integrity` is the same SQL as `prisma/sql/rls.sql`, and a test keeps the two in sync. Run `db:deploy` again whenever a new migration is added. It is not part of the Vercel build, so preview deployments can never change production data.

## 4. Vercel
1. Push the repo to GitHub and import it in Vercel. It is detected as Next.js; `vercel.json` pins the region to `sin1`.
2. **Settings → Environment Variables** (Production):

| Name | Value |
|---|---|
| `NEXT_PUBLIC_SITE_URL` | `https://your-domain` |
| `DATABASE_URL` | pooler URL with `?pgbouncer=true&connection_limit=1` |
| `DIRECT_URL` | direct URL (only needed if you run migrations from Vercel) |
| `NEXT_PUBLIC_SUPABASE_URL` | `https://<ref>.supabase.co` |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | anon key |
| `KEK_CURRENT_VERSION` | `1` |
| `KEK_V1` | `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"` |
| `PIN_PEPPER` | same generator. **Never change it later**, because it invalidates all PINs |
| `SESSION_SECRET` | same generator |

   - Do **not** set `POS_DEV_PGLITE` on Vercel. It is ignored in production anyway.
   - `SUPABASE_SERVICE_ROLE_KEY` is not used by the app; leave it out of Vercel.
3. Deploy, then add your domain under **Settings → Domains**. HTTPS is automatic. It is required for the service worker, WebUSB and Web Serial.

## 5. Smoke test after the first deploy
1. Check that `https://your-domain/api/ready` returns `{"ok":true}`, which means the database is reachable.
2. **Sign up:** you should receive the branded confirmation email. Click it, which takes you to *Set up your business* and then the dashboard.
3. **Products:** add a few items. **Inventory:** add opening stock.
4. **Terminals:**
   1. Add a register.
   2. Click *Use this browser as the register*.
   3. Sign in with your PIN, open a shift, and make a sale.
5. **Forgot password:** you should receive the email; set a new password and you are logged in.
6. **PayMongo** (optional): in Settings, add the test keys and the webhook URL, then run a QR test payment.

## Security checklist
- [ ] Secrets only in Vercel env vars, never in git (`.env*` is gitignored)
- [ ] Custom SMTP with SPF/DKIM/DMARC
- [ ] Supabase: Confirm email ON, leaked-password protection ON, redirect URLs restricted to your domain
- [ ] Database password rotated after setup
- [ ] Terms & Privacy (`/legal/terms`, `/legal/privacy`) replaced with lawyer-reviewed text (Data Privacy Act, RA 10173)
- [ ] Backups: Supabase daily backups (enable PITR on Pro for point-in-time restore)
