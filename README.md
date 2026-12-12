# Christmas Unwrapped

An invitation-only Christmas word-search competition with a private host dashboard, built in React, Tailwind CSS and Supabase. The app carries over the 12 simplified clues and their Scripture and carol references from the Apps Script prototype.

## Run locally

Use Node.js 24.

```sh
npm ci
npm run dev
npm test
npm run build
```

| Route | Purpose |
| --- | --- |
| `/` | Player landing page |
| `/practice` | Independent practice puzzle. No account or database required. |
| `/play?invite=<round-invite>` | Registration, waiting room and official puzzle. The host generates the link. |
| `/host` | Host sign-in, round controls, participants, leaderboard, QR invitations and CSV export. |

## Configure Supabase

1. Open the project SQL Editor and execute the SQL files in [the migrations directory](supabase/migrations) once each, in filename order using a project admin account. You can also apply it through a linked Supabase CLI project. The migration is transactional and adds a new `cu_private` schema and four `cu_*` API functions.
2. Create or select a confirmed email/password user in **Authentication → Users**. Copy its user ID and run this in SQL Editor with that UUID in place of the placeholder.

   ```sql
   insert into cu_private.hosts (user_id)
   values ('HOST_AUTH_USER_UUID'::uuid)
   on conflict do nothing;
   ```

3. The app defaults to the assigned Supabase project and its publishable key. To use a different environment, copy `.env.example` to `.env.local` and set `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`. Database passwords and secret/service-role keys belong outside the frontend and Git.
4. Sign in under `/host`. Create a round and open registration. Under **Invitations & QR**, copy the generated URL or QR code. Register using a second browser profile, then start the word search from the player’s device. Each player gets a personal deadline. Verify that one solved word appears in the host view. Lock registration to stop new entries while registered players finish.

Host rights are scoped across all Christmas Unwrapped rounds in this project. Make sure anyone added to the host allowlist is authorised to see participant names and results. Each registration resumes using the original browser profile's local storage. Display names are unique per round. Registration links act as bearer invitations, so share them with your intended participants.

## Architecture and scoring

- **UI** uses a Vite static build. Player selections support dragging, tapping endpoints and keyboard activation. Host data refreshes every five seconds.
- **Backend** uses a private PostgreSQL schema for rounds, allowlisted hosts and attempts. Supabase Auth controls dashboard access. Narrow RPC functions validate round transitions, invitation and attempt credentials, deadlines, selections and scores. The database generates an official grid per round and withholds accepted endpoints until a player solves a word or requests a hint.
- **Ranking** uses score descending, server-recorded time to final score ascending, then hints ascending. Registration order and attempt UUID break exact ties. A solved word earns 10 points, or 7 if the player used its hint. Players must find at least one word to appear in the ranked results. The official round ends for each player at the deadline, on submission, or when the host closes the round.
- **Migration scope** covers the application and original puzzle content. Google Sheets registrations and results are in the original system.

## Vercel

The repository includes the Vite framework setting and routes for direct navigation. Git-triggered Vercel deployment is disabled in `vercel.json`. Enable it or start a manual deployment when you are ready. Keep the Supabase configuration above available for official play.
