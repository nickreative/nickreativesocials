# Account access

Assign `role` (`admin` or `client`) and, for clients, `client` in Supabase Auth app_metadata using trusted administrative tooling. Never accept these assignments from user_metadata or user input. Preserve existing provider metadata when assigning access. New accounts without assignments have no post or media write access.

Existing accounts were assigned through a reviewed explicit email mapping during the security rollout; the migration deliberately does not copy user-editable metadata. Keep account provisioning server-side; never expose service credentials in the portal.

Portals refresh sessions on entry to receive current assignments. JWT authorization changes take effect when tokens refresh or expire. Display names can remain in user_metadata.

The social-media bucket retains its existing public URLs. Public media is accessible to anyone with its URL; private draft media would require a separate private-bucket and signed-URL migration. Upload, update and delete operations are restricted to admins and the social-media bucket.

Run supabase/tests/post_access.sql against a test database with the existing client fixtures. It rolls back every test write and temporarily disables the existing review webhook only within that rolled-back transaction. It exercises RLS as actual database anon/authenticated roles, including spoofed user metadata.

# Shared calendar

calendar_ideas stores dates, descriptions, notes and server-stamped author credit. Admins manage all client calendars. Clients read their assigned calendar and edit or archive only their own ideas. Attribution and client ownership cannot be changed. Removals are soft archives.

New client ideas and content changes always enqueue an admin email. Admin ideas/changes enqueue client emails only when notify_clients is selected. Recipients come from protected Auth app_metadata assignments. The email function uses the existing RESEND_API_KEY, FROM_EMAIL, NOTIFY_TO_EMAIL and WEBHOOK_SECRET configuration. Its JWT gateway check is off because it verifies the private webhook secret itself, failing closed if the secret is absent. No service or webhook secret appears in browser code.

calendar_notifications is service-only: RLS is enabled and anon/authenticated have no grants or policies. Its no-policy advisor INFO is intentional. The dispatch secret is stored in Vault. A trigger dispatches immediately; calendar-email-retry checks pending/failed jobs every five minutes. The worker atomically claims jobs and uses provider idempotency keys. It retries failed jobs up to five attempts and recovers stale claims after ten minutes. A sent status means the provider accepted the email, not confirmed inbox delivery. Check calendar_notifications for failed jobs when troubleshooting.

The archived Calendar setup verification entry records the live admin-only email test. It is excluded from the visible calendar. No client test emails were sent.

Calendar dates are all-day planning dates, not publication schedules. This feature does not publish to social networks. Tests: tests/calendar-model.test.mjs, tests/calendar-email.test.mjs and rollback-only supabase/tests/calendar_access.sql. Email unit tests require Node 24 TypeScript stripping support.

# Feedback receipts

Each saved client feedback submission with changes_requested creates a snapshot in feedback_receipts, including the post/caption/media, actual submitter's account email/name and server submission time. Only that submitter receives the receipt, with Reply-To set to nicholasgoodridge@hotmail.com. Approvals do not create feedback receipts. The existing post-review-email function also detects updated submissions when review_status stays unchanged, preserving admin visibility.

The receipt queue is service-only, with an explicit service_role policy and no anon/authenticated grants. The feedback-receipt-email worker authenticates the existing private webhook secret, claims jobs atomically and uses Resend idempotency keys. Failed deliveries retry up to five times through feedback-receipt-retry every five minutes. Sent indicates provider acceptance; inbox delivery is not assumed. Replies are ordinary email and have no inbound CMS integration. The receipt email has plain text and HTML versions, a saved-content snapshot, AEST submission time and a post-specific portal link that survives login.

Validation uses tests/feedback-receipt.test.mjs and rollback-only supabase/tests/feedback_receipts.sql. The Post 000 setup email was sent only to Nick's Hotmail address using sample data; no client feedback or posts were modified by that test.

# Calendar rescheduling and date headings

Admins can reschedule ideas with pointer drag/drop or Shift + arrows (one day horizontally, one week vertically). The save changes only idea_date and notify_clients=false, checks the prior updated_at to prevent overwriting concurrent edits, and preserves the original author and notes. Clients retain the existing date editor for their own ideas but do not receive drag controls.

calendar-seasons.js provides 17 focused Australian messaging dates every year, including Gregorian Easter, Australian Mother's/Father's Day, four season starts, EOFY and Christmas/New Year. These are actual occasion dates for content planning, not a regional public-holiday closure calendar. Easter dates for 2026–2029 were checked against https://www.qld.gov.au/recreation/travel/holidays/public and season starts against https://www.bom.gov.au/news-and-media/solstices-equinoxes-and-the-seasons.

Admins can override headings for the selected client's date through Date heading or the pencil beside a date. Blank text hides the default; Use seasonal default restores it. Clients see plain text beside the date, without editing controls. Overrides are stored in calendar_date_headers with protected admin-only writes and client-scoped reads. No date-heading emails are sent. Date headings are specific to that date/year; built-in dates recur automatically.

Tests: tests/calendar-seasons.test.mjs and rollback-only supabase/tests/calendar_date_headings.sql. Sample UI checks cover pointer drag, keyboard year rollover, heading rename/hide/restore and client/mobile rendering.

# Client content libraries

The content library uses the same project as the portfolio and CMS. Quest Hotels is seeded as `quest-hotels`. Studio users open **Content library** from the admin portal. Add photos and reels in a batch, or group two to twenty files as a carousel. The form derives internal post names from file names. Studio users can drag tiles to set the feed order, delete a post from its tile, or undo the latest deletion. Posts start as drafts and become visible to Quest when the studio publishes them.

Provision individual Supabase Auth accounts through trusted administrative tooling. Assign `{"role":"library_viewer","client":"quest-hotels"}` in protected `app_metadata`, preserving Supabase's provider fields. These accounts use `/admin` and enter the library after password sign-in. Disable library access by removing that assignment and revoking the account's active sessions. Any already-issued signed asset URL remains usable until its expiry.

Library originals live in the private `content-library` bucket. Its policies bind client access to files referenced by a published post in the assigned library. The browser receives time-limited media URLs for in-page playback. The Quest viewer offers a 4:5 grid with full-screen previews. Larger browser uploads use the vendored `tus-js-client` 4.3.1 distribution and are subject to the project's global file-size limit.

Run `supabase/tests/content_library_access.sql` after the library migration to verify Studio, Quest, CMS and anonymous access. Its fixtures are rolled back.
