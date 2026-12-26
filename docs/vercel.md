# Deploy Just Us on Vercel and Supabase

One Vercel project serves the Next.js app. One dedicated Supabase project holds the posts, replies, session records, login limits and private media. Both phones use the same HTTPS link. Mr is red and Mrs is blue. No Docker server or extra mobile app is needed.

## 1. Prepare the database

1. Create a new Free project in the [Supabase dashboard](https://supabase.com/dashboard). Use a region close to you, keep the Data API enabled and save the database password privately.
2. Open **SQL Editor → New query**. Copy the entire [just-us.sql](../supabase/just-us.sql) file and run it once. It creates three tables, a login function and a private bucket named `just-us-media`. The script can be run again without clearing the data. The older `schema.sql` and `connect.sql` in the repository are for a different version and should be skipped.
3. Check that **Storage → just-us-media** is private. Leave anonymous access disabled. In **Connect** copy the project URL. In **Settings → API Keys**, create or copy a server [secret key](https://supabase.com/docs/guides/api/api-keys) starting with `sb_secret_`. Keep it out of Git, screenshots and chat. The app needs no Supabase Auth users or public browser keys.

## 2. Connect the code to Vercel

Open PowerShell in the project folder. Use Node.js 24 and the [Vercel CLI](https://vercel.com/docs/cli/link). If using the source archive, first extract it into a clean directory. You can deploy directly without pushing this workspace to GitHub.

```powershell
npm.cmd ci
npm.cmd run cloud:key
npx.cmd vercel@latest login
npx.cmd vercel@latest link
```

Keep the **64-character value** printed by `cloud:key` in your password manager. Running it again makes a different key. Follow the sign-in prompt, select your personal account and create or select the right project. Use the current directory and Next.js defaults. Skip pulling environment variables into the workspace.

## 3. Set the five server variables

In [Vercel](https://vercel.com/dashboard) open the linked project and go to **Settings → Environment Variables**. Set the following for **Production**. Mark secrets as sensitive. Do not add a `NEXT_PUBLIC_` prefix.

| Name | Value |
| --- | --- |
| `SUPABASE_URL` | The project URL, such as `https://PROJECT_REF.supabase.co` |
| `SUPABASE_SECRET_KEY` | Supabase server secret key |
| `RED_HEART_PASSCODE` | Mr's four digits, including any leading zero |
| `BLUE_HEART_PASSCODE` | Mrs's four digits, different from Mr's |
| `JUST_US_LINK_KEY` | Exactly the 64 lowercase hexadecimal characters you generated, without `#` |

Keep production credentials out of preview deployments. For previews use a separate test project and separate credentials. The cloud build fails closed if required runtime settings are missing. Local development keeps SQLite unless you enable Supabase.

## 4. Publish and verify

From the linked folder, run the [production deploy](https://vercel.com/docs/cli/deploy).

```powershell
npx.cmd vercel@latest --prod
```

Use the stable production domain shown under **Domains**. Check readiness in PowerShell after replacing the example hostname.

```powershell
(Invoke-WebRequest -UseBasicParsing "https://YOUR-APP.vercel.app/api/health").StatusCode
```

**204** means the server can connect to the posts table and private bucket. **503** means to check the variables, SQL and bucket, then redeploy after changes. If Vercel asks for a Vercel login, check the production domain and the project's Deployment Protection settings.

Append `/#` and your saved key to the production domain. The final URL looks like `https://YOUR-APP.vercel.app/#YOUR_64_CHARACTER_KEY`. Save the complete link on both phones and send the PINs separately. The base URL alone cannot unlock either account. The key can be visible in history and synced bookmarks. If it leaks, replace it in Vercel and redeploy. Rotating the key or a PIN invalidates older sessions on the updated deployment. Retire old deployments with old credentials.

Sign in on both phones. Send a photo and a video, reply, then refresh. You should need the PIN again and still see the saved posts. The server transfers photos and videos using [signed uploads](https://supabase.com/docs/reference/javascript/storage-from-createsigneduploadurl) and [private downloads](https://supabase.com/docs/guides/storage/buckets/fundamentals). Anyone holding a signed playback URL can use it for up to 15 minutes. The service operator can read the data. This app does not provide end-to-end encryption.

## Optional transfer from local SQLite

By default the cloud starts empty. To transfer existing posts, run the following in the **original** workspace before adding new cloud content. Back up the local data first and avoid editing it while copying.

```powershell
node deploy/import-sqlite.mjs
```

The dry run only counts active posts and media bytes. To proceed, create a temporary, ignored `.env.import.local` with only `SUPABASE_URL` and `SUPABASE_SECRET_KEY`, one `NAME=value` per line. Confirm the project URL and available storage. Then run the import command.

```powershell
npm.cmd run cloud:import
```

The import opens the local SQLite database read-only, skips archived items and existing IDs, and preserves captions, dates and replies. It can resume after an interruption. Resolve any conflicting current message before retrying. Verify both accounts before removing the temporary credentials file. Keep an independent backup of the original data. Never upload a database or an environment file as project source.

## Maintenance

- Run `npm.cmd run typecheck`, `npm.cmd run test:cloud` and `npm.cmd run build` before releasing changes. Deploy again with `npx.cmd vercel@latest --prod`. A clean source archive can be recreated with `npm.cmd run package:vercel`.
- Use one dedicated Supabase project. The app grants no browser role database access. Only the server can issue a single-object upload or a playback URL after checking the session. Unfinished uploads older than three hours are cleaned in batches on that user's next upload.
- Track [Supabase storage and transfer limits](https://supabase.com/pricing) and [Vercel Hobby usage](https://vercel.com/docs/plans/hobby). Free Supabase projects may pause after one week of inactivity. Resume the project in the dashboard if needed. Back up both Postgres and the Storage objects. Database exports alone do not include the media bytes.
