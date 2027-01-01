# ZYVORA AI

A full-stack Arabic/English AI assistant with account and guest access, chat, file analysis, image/video generation, real-time voice, configurable daily/monthly quotas, and a protected developer administration API.

## Technology

- Web: Vite, JavaScript, responsive RTL/LTR CSS
- API: Node.js, Express
- Database: SQLite
- Authentication: JWT and bcrypt
- AI: Gemini and OpenAI providers
- Android: Capacitor

## Configuration

Copy `.env.example` to `.env`. Never commit API keys or secrets.

Required for core chat:

- `GEMINI_API_KEY` — Google Gemini API key
- or `OPENAI_API_KEY` — OpenAI fallback/chat key

Feature keys:

- `OPENAI_API_KEY` — image generation and real-time voice
- `OPENAI_VIDEO_API_BASE` — OpenAI retired its Videos API on 2026-09-24, so video generation stays unavailable unless this points to a compatible provider
- `GEMINI_API_KEY` — image/PDF/file multimodal analysis
- `GEMINI_MODEL` — defaults to `gemini-3.5-flash-lite`
- `OPENAI_TEXT_MODEL` — defaults to `gpt-6-luna`
- `OPENAI_IMAGE_MODEL` — defaults to `gpt-image-2.6-flare`
- `OPENAI_VIDEO_MODEL` — defaults to `sora-2` (compatible providers only)
- `OPENAI_REALTIME_MODEL` — defaults to `gpt-realtime-2.1-mini`

Server:

- `PORT` — API port, default `8787`
- `JWT_SECRET` — required in production; use a random secret of at least 32 characters
- `DATABASE_PATH` — SQLite database path
- `APP_ORIGIN` — comma-separated, exact allowed origins for CORS; required in production. Include the deployed web origin and any Capacitor WebView origins used by the app.
- `VITE_API_URL` / `PUBLIC_API_URL` — public API URL used by web and Android clients
- `OWNER_EMAIL` and `OWNER_PASSWORD` — initial private owner account

## Run

```bash
npm install
cp .env.example .env
npm run dev
```

Web: `http://localhost:5173`
API: `http://localhost:8787`

Production:

```bash
npm run build
npm start
```

Serve the API over HTTPS in production. Set `JWT_SECRET` to a random value of at least 32 characters, `APP_ORIGIN` to the exact comma-separated web and Capacitor origins, and `VITE_API_URL` to the public HTTPS API URL before building.

## Railway

`railway.json` sets the start command, the `/api/health` health check and restart-on-failure. The service needs:

- `JWT_SECRET` (32+ random characters) — the server refuses to start without it
- a volume (for example mounted at `/data`) — otherwise accounts and chats are erased on every redeploy
- a public domain
- the provider keys and owner account above

The database path follows the volume and the allowed web origin follows the public domain automatically.

## Android

The repository includes a synced Capacitor Android project. Set `VITE_API_URL` to the production HTTPS API URL, then:

```bash
export JAVA_HOME=/path/to/jdk-17
npm run android:sync
npm run android:build
```

The debug APK is created at `android/app/build/outputs/apk/debug/app-debug.apk`.
The Gradle wrapper is 8.11.1; Android builds must use JDK 17. The release build command is `npm run android:build:release` and creates an unsigned APK unless release signing environment variables are supplied.

GitHub Actions Release signing reads secrets named `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, and `ANDROID_KEY_PASSWORD`. Store the Base64-encoded keystore and credentials in repository Actions Secrets only; never commit them or paste them into issues or chat. The runner decodes the keystore to its temporary directory, validates the alias, signs the Release APK, verifies it with `apksigner`, and uploads `zyvora-ai-release-signed`. A repository maintainer may need to approve the workflow run.

### GitHub Actions APK

The **Android APK** workflow runs for pushes and pull requests targeting `main`, and can also be started manually from the repository's **Actions** tab. It verifies JDK 17, tests TLS access to Google Maven and Maven Central without disabling certificate validation, refreshes Gradle dependencies, and builds debug and unsigned release APKs. After a successful run, download `zyvora-ai-android-apks` from the run's **Artifacts** section.

For the installed app to reach your backend, add a repository Actions variable named `PUBLIC_API_URL` with the HTTPS base URL of your deployed API (for example, `https://api.example.com`). This is a URL, not a secret. The workflow passes it to the production web build as `VITE_API_URL`. API provider keys stay on the server and are not needed by this workflow.

Android requires the `RECORD_AUDIO`, `MODIFY_AUDIO_SETTINGS`, and `INTERNET` permissions. WebRTC requires HTTPS or a trusted local HTTP development environment and microphone permission approval.

## API behavior

- Registered users and guests receive server-enforced configurable daily and monthly limits.
- Default limits are 5 daily / 150 monthly for accounts and 5 daily / 50 monthly for guests; the owner can change them in the developer dashboard.
- The developer/owner account has unlimited in-app usage within provider limits.
- There are no points, gift codes, subscriptions, purchases, or top-up features.
- API keys remain in server environment variables and are never returned to clients.
- Unconfigured providers return an explicit `503` configuration message.
- Accounts, guest sessions, conversations, messages, usage, settings, audit logs, and sanitized error metadata persist in SQLite.
- Fresh databases do not create legacy payment/points tables or account columns; existing legacy rows and columns are preserved without being exposed as active features.
- Administration endpoints begin at `/api/admin`.

## Roles

- `owner`: everything, including settings, roles, backups, provider tests and announcements.
- `admin`: views and manages ordinary users only.
- `user` / guest: their own chats, projects, files and account.

Project storage limits: guest 5 MB, user 50 MB, admin 200 MB, owner 500 MB; 2 MB per file.

## Backups and restore

The owner creates and downloads backups from the Admin page. They are stored in `backups/` beside the database (on the Railway volume), and the 7 newest manual backups are kept. A `premigration` copy is taken automatically before the one schema change to an existing database.

To restore:

1. Download a backup from the Admin page and keep a copy of the current database.
2. Stop the server.
3. Replace the file at `DATABASE_PATH` with the backup and delete the `-wal` and `-shm` files beside it.
4. Start the server and check `/api/health`.

A backup on the same volume does not protect against losing the volume, so keep downloaded copies elsewhere.

## Owner configuration

Set `OWNER_EMAIL` and `OWNER_PASSWORD` before the first server start. The account is created only if it does not exist. An existing account is never given a new password; it is promoted to owner only if its password already equals `OWNER_PASSWORD`.

User support is through WhatsApp only: https://wa.me/9647708082124.

## Owner settings, developers and the admin bot

- The admin page stores AI keys encrypted (they are never shown again), sets model names and turns features on or off. Keys saved there override server variables. Changing `JWT_SECRET` invalidates saved keys, so enter them again.
- Gemini image generation is paid and stays off until the owner turns it on.
- Give an account the `developer` role, then choose its permissions: `status`, `errors`, `audit`, `stats`, `alerts`.
- The Telegram bot is for administration only. Set `TELEGRAM_BOT_TOKEN` and `TELEGRAM_OWNER_CHAT_ID`. Developers are recognised by the Telegram ID entered in the admin page. It runs in production only (or with `TELEGRAM_BOT_ENABLED=true`).
- The server writes a daily backup next to the database and keeps the last seven.
- `mediaDailyLimit` (admin page, default 30) caps dictation and read-aloud per user per day.

## Platforms

- Web, Windows, macOS: open the site and use the browser's "Install app" option.
- iPhone: open in Safari, then Share and "Add to Home Screen". A native project is in `ios/`; building it needs macOS, Xcode, CocoaPods and an Apple developer account.
- Android: `android/`. To sign a release with your key, set `ANDROID_KEYSTORE_FILE`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` and `ANDROID_KEY_PASSWORD`. Never commit the keystore.

## Project requirements and handoff status

The complete original product requirements and all follow-up requirements are retained in [ZYVORA-AI-SPECIFICATION.md](ZYVORA-AI-SPECIFICATION.md). The latest verification, blockers and incomplete external integrations are listed in [ZYVORA-EXECUTION-RESULTS.md](ZYVORA-EXECUTION-RESULTS.md); a requested capability is not considered delivered until its test or external integration is verified.
