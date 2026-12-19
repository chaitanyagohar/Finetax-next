# Duesk by Oddlambda · Finetax-next

This review branch uses the existing Next.js application and Supabase schema. It needs no new environment variables or database migrations. Keep the Express project and its database separate.

## Review on a phone

Open the branch deployment at `/preview`. Vercel may ask for access to the project. The practice shown on this page is fictional. It needs no Duesk credentials. Select Nila Studio, mark the files received, send for review, approve and create a draft. Search for Kesar, export the filtered list, then reset. Reloading clears demo changes. No message, invoice or client record leaves the demo.

On a configured deployment, `/login` shows the new sign-in screen. When a Vercel preview lacks the public Supabase settings, the staff login redirects to the sample. That fallback does not indicate that sign-in is configured.

## Review with staging data

Use an isolated Supabase project with the existing migrations applied, fictional firms, sandbox provider keys and outbound delivery disabled. Check the deployment's environment before signing in or importing. A branch URL alone does not isolate the database.

1. Sign in as two firms, a staff member, a reviewer and an administrator. Check that changing firms, disabling a member and requiring two-step verification all preserve access boundaries. Test row-level policies with the project's existing database checks.
2. Open Month close. Compare internal and statutory deadlines with Tasks. The month includes either date, so a task can appear in two months. Staff see assigned or reviewer work. Unbilled totals cover approved tasks and use the existing 365-day time function for administrators with Insights. Review the time entries before drafting. Opening the register creates no invoices.
3. Check Clients → Import with a copy of a small CSV or XLSX. Match unrecognised fields and review skipped rows, identifiers and warnings. The import takes up to 2 MB, 128 columns and 5,000 rows. It sends valid rows in one request. Check the directory before retrying if the result is uncertain. Test concurrent imports and database constraints in staging.
4. Check login, email links, portal uploads, review, invoicing, payment callbacks, scheduled jobs, monitoring and a backup restore with staging credentials. Measure response times with realistic data and verify rate limits in the deployed environment.
5. Release only after sign-off. Closing this draft without merging leaves the live branch unchanged. After a release the previous deployment can be restored. Restoring app code does not undo imported records or external actions.

## Repeatable checks

Run `npm ci`, `npm audit`, `npm run lint`, `npx tsc --noEmit` and `npm run build`. Start the production build with `npm start`. Run `npm run test:e2e -- public.spec.ts preview.spec.ts` with Chromium installed and E2E_BASE_URL pointed at the local server. The register query tests use fictional responses. They exercise the Supabase query builder and do not prove the live database policies. See tests/README.md for authenticated checks.
