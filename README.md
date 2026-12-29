# Just Us

**Vercel + Supabase** — Follow the [deployment guide](docs/vercel.md) and use [just-us.sql](supabase/just-us.sql) for a fresh Supabase project. Both people open the same production URL in a browser. Run `npm run package:vercel` to create a clean source archive under `release/`. The [self-hosted Docker guide](docs/hosting.md) is still available for running a single persistent server.

Just Us opens with two hearts. Choose **Mrs** (blue) or **Mr** (red) and tap your four-digit passcode on the number pad. Each digit fills one of four dots. Tap backspace to the left of 0 to correct a digit or the arrow to the right to unlock. You can also type or paste the code and press Enter. You need the code again after a refresh or when you reopen the app.

- **From Mr** or **From Mrs** opens first. You see only what your partner has shared, or one placeholder if their space is empty.
- **My space** has two boxes, **Status** and **Message**. It shows the newest status first. Tap **Add** to post again. The trash icon removes only the status you are viewing.
- **Message** holds a single note up to 600 characters. Delete the note to send a new one. Changing the message leaves the carousel untouched.

## Sharing statuses

Choose **Add status** and pick a format.

| Format | What you can share |
| --- | --- |
| **Link** | Paste a web address. YouTube videos and supported Instagram posts appear inline. Other websites open in a new tab when tapped. |
| **Photo** | Upload a JPEG, PNG or WebP up to 3 MB with an optional caption. Tap the center of the photo to enlarge it. |
| **Video** | Upload an MP4, WebM or MOV up to 10 MB. Playback depends on the codecs your browser supports. |
| **Text** | Write up to 600 characters on a rose background. |

Your partner sees statuses in posting order. Swipe, use the arrows, or tap a progress bar to jump to a status. Tapping the left or right edge of a photo or text status also moves between slides. Each status and message has a text field where you can send, edit or remove one reply of up to 600 characters. The cards preserve your line breaks and any emoji you type. Older emoji reactions stay in storage and are hidden in both tabs.

Photos, text and ordinary links advance after at least seven seconds. Hold to pause or use the pause button. Typing a reply pauses the carousel. Uploaded videos and YouTube clips advance when the player reports that playback has ended. Use the arrows for Instagram. The carousel stops at the last post. Statuses stay available until you delete them.

On larger screens the app stays in a centered column up to 440 pixels wide.

Videos fill the preview and the inside of the Status card in both tabs. The card has the same small side margins as the other cards. Uploaded videos keep their original proportions. Tap the center to play, then use the player controls to pause or seek. For tall videos you can scroll the preview to reach the controls while Send stays visible.

### Linked videos

You can use YouTube watch, shortened, Shorts, live, and embed links, or [Instagram post and Reel links](https://github.com/meta/meta-embeds-for-wordpress#supported-urls). Links are checked in the browser and on the server. The app stores a normalized URL. The browser loads the player directly from the provider, including [YouTube’s privacy-enhanced player](https://support.google.com/youtube/answer/171780?hl=en). The provider receives a browser request when its player loads.

Use public media that allows embedding. If playback is restricted or a sign-in is required, the external link icon below the player opens the original post. The app does not download the remote video or bypass access restrictions.

For YouTube, the browser requests video dimensions from [YouTube oEmbed](https://oembed.org/providers/youtube) without cookies. The player can refine the aspect ratio when playback starts. Instagram reports the height of its video and built-in controls. If a provider supplies no measurements, the app keeps the initial proportions for that link type.

## Start the app locally

Node.js 24 or newer is recommended. The app uses [Node’s built-in SQLite support](https://nodejs.org/api/sqlite.html), available without a flag from Node 22.13 and 23.4. No account creation, email addresses, or external database setup is required.

1. Run `npm ci`.
2. If `.env.local` is missing, copy [.env.example](.env.example) to `.env.local` in the project root.
3. Set two different four-digit passcodes. Replace both placeholders below and keep the file out of Git.

```dotenv
BLUE_HEART_PASSCODE="XXXX"
RED_HEART_PASSCODE="YYYY"
```

4. Run `npm run dev` and open [localhost:3000](http://localhost:3000). To test a production build locally, use `npm run build` followed by `npm start`. See the [Vercel guide](docs/vercel.md) to publish online.

To change a passcode, edit its value and restart the server. Use exactly four digits from 0 to 9. Leading zeros are preserved. Keep the variable names as shown so the codes remain [server-only](https://nextjs.org/docs/app/guides/environment-variables). Missing, invalid or identical codes disable login. There are no fallback codes.

## Sharing and storage

For local testing use separate browser profiles or a private window. Each session uses an HTTP-only cookie and expires after eight hours. Each heart gets six failed attempts per minute. The feed updates every four seconds while visible.

On Vercel the two accounts share Supabase Postgres and a private Storage bucket. Login limits and session records are shared across function instances. All database and bucket credentials stay server-side. Each person signs in with their own four-digit PIN. A local or Docker deployment without Supabase uses SQLite and in-memory sessions that end on server restart.

The app creates `.just-us/moments.sqlite` on the server to store posts, reactions and media. The feed starts empty. Files persist across restarts and passcode changes. Keep that directory private, backed up and outside the public web root. To use a persistent volume set the optional `JUST_US_DATA_DIR` to its private directory. Use a single Node.js server with writable, persistent storage. Ephemeral serverless hosting can lose files and sessions.

When upgrading, your current photo and video become separate statuses with their original replies. Previously archived items remain hidden. Anyone with access to the server files can read the data.

To copy local posts into Supabase, follow the optional [SQLite transfer instructions](docs/vercel.md#optional-transfer-from-local-sqlite). The legacy Supabase Auth scripts `schema.sql` and `connect.sql` are for an older app and are not part of this setup.

## Verification

Run `npm run test:cloud` to test the cloud schema, grants, rate limits and login function in local PostgreSQL/WASM. The optional `qa/test_supabase.py` integration test expects an empty disposable local Supabase stack with `just-us.sql` applied, a production build and the local test URL and server key in the environment. It creates synthetic posts and tests two server processes.

Run `npm run typecheck`, `npm run build`, then `python qa/test_preview.py`. The browser test uses a temporary database with the previous schema and separate test codes. It checks upgrade safety, both tabs, empty states, mixed statuses, touch navigation, automatic progress, upload playback, player URLs, text replies, deletion, passcode changes, restarts, refreshes and reopening the app. It intercepts third-party player requests so it can run offline.

The test requires Python Playwright and Chromium. Set `CHROMIUM_PATH` to a local Chrome executable or install Chromium with `python -m playwright install chromium`.

[Artwork, generation prompts and test media credits](docs/artwork.md)
