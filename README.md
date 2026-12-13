# Spotify Playlist Builder Web App

Static browser app version of Spotify Playlist Builder. It is designed to be deployable on GitHub Pages, so it uses Spotify Authorization Code with PKCE, calls Spotify APIs directly from the browser, and keeps saved configurations in browser storage.

This app intentionally supports Spotify playlist configuration and rebuild workflows only. It does not import Rekordbox or Traktor DJ library files. Use the local Flask app when you need DJ library import or saved local library paths.

Use this app when you need a hosted or browser-only playlist rebuild console:

- No backend service, database, or server-side token storage.
- Spotify access and refresh tokens stay in the browser's `localStorage`.
- Saved configurations and rebuild history stay in the browser's `localStorage` and can be exported as a JSON backup.
- Optional: configurations sync to a JSON file in a private GitHub repo, and a scheduled GitHub Actions job in that repo rebuilds every active configuration on a schedule (see [Scheduled automation](#scheduled-automation)).

## Quickstart

Prerequisites:

- Node.js 24, matching the GitHub Pages workflow.
- A Spotify Developer Dashboard app with the local redirect URI registered exactly. Spotify only allows the `localhost` loopback exception via `http://127.0.0.1`, not `http://localhost`:

```text
http://127.0.0.1:5173/
```

Set up and run the app:

```bash
npm install
cp .env.example .env.local
```

Edit `.env.local` and set `VITE_SPOTIFY_CLIENT_ID`.

Start the local web UI:

```bash
npm run dev -- --host 127.0.0.1
```

Open the app at:

```text
http://127.0.0.1:5173/
```

## Features

- Connect Spotify from the browser
- Pick playlists from a searchable full-screen picker (built for phones)
- Create a private target playlist in Spotify
- Save editable playlist configurations, with a live percentage total and "Split evenly"
- Archive (from the editor), restore and delete configurations
- Rebuild previews before writing
- Export and import JSON backups of browser-saved data
- Random and percent selection modes
- Global deduplication across source playlists
- Skip local-only and unavailable Spotify tracks
- Rebuild history per configuration
- Optional GitHub sync of configurations to a private repo
- Optional scheduled rebuild through GitHub Actions with ntfy notifications

## Non-goals

- Importing DJ library playlists from Rekordbox or Traktor.
- Reading saved local filesystem paths from the browser.
- Running the Python DJ library parser stack.
- Providing full feature parity with the local Flask app.

## Local persistence

- Configurations and rebuild history are stored under `spotify-playlist-builder.snapshot.v1` in `localStorage`. Deleting a configuration also records its id and deletion time in the snapshot (`deletedConfigurationIDs`), so GitHub sync does not bring it back.
- If the stored snapshot cannot be read, the app starts empty, warns, and keeps the unreadable data under `spotify-playlist-builder.snapshot.v1.unreadable` instead of overwriting it.
- Spotify sessions are stored under `spotify-playlist-builder.spotify-session` in `localStorage`.
- Pending PKCE state is stored under `spotify-playlist-builder.auth-state` in `sessionStorage` while Spotify redirects back.
- Browser-saved data persists across logins on the same browser. Without GitHub sync it does not sync across browsers or devices.
- GitHub sync settings, including the GitHub token, are stored under `spotify-playlist-builder.github-sync.v1` in `localStorage`. An unfinished push is flagged under `spotify-playlist-builder.github-sync.pending`.
- The Backup section in Settings exports and imports a versioned JSON snapshot. Importing a backup replaces the current browser snapshot after confirmation.
- If Spotify rejects a refresh token with `invalid_grant`, the app clears the stored Spotify session and requires a fresh login.

## Spotify Authorization

The app uses Spotify Authorization Code with PKCE. It does not use a Spotify client secret.

Requested scopes are defined in `src/lib/spotifyAuth.ts`:

- `playlist-read-private`
- `playlist-read-collaborative`
- `playlist-modify-private`
- `playlist-modify-public`

Spotify stops accepting a refresh token 6 months after the sign-in that created it, however often it is refreshed. The browser session then asks you to connect Spotify again; the automation token has to be recreated (see [Maintenance](#maintenance)).

## Spotify API limits

The app follows Spotify's February 2026 Web API changes: it creates playlists with `POST /me/playlists`, reads and writes playlist contents through `/playlists/{id}/items`, and reads item counts from `items.total` (falling back to `tracks.total` for apps that still get the older shape).

- Spotify only returns the tracks of playlists you own or collaborate on. The playlist picker marks playlists you only follow, and the editor warns when one is a source: if Spotify refuses its tracks, rebuilds of that configuration fail. Only playlists you own or collaborate on can be a target.
- A Personal tier app (formerly Development Mode) needs a Spotify Premium account and serves up to 5 users. Its API quota is shared by all apps of the developer account. When the quota is used up, Spotify answers `429` with `"reason": "QUOTA_EXCEEDED"` and the app stops instead of retrying.

## Setup

1. Create a Spotify app in the Spotify developer dashboard.
2. Add a redirect URI that matches the app URL exactly.
   - Local dev example: `http://127.0.0.1:5173/` (Spotify's loopback exception only allows `127.0.0.1`, not `localhost`)
   - GitHub Pages example: `https://<user>.github.io/<repo>/`
3. Copy `.env.example` to `.env.local`.
4. Set `VITE_SPOTIFY_CLIENT_ID`.
5. Install dependencies and start the app:

```bash
npm install
npm run dev
```

## Development

Run tests:

```bash
npm test
```

Bundle the scheduled rebuild script into `automation-dist/`:

```bash
npm run build:automation
```

Run a production build check:

```bash
npm run build
```

Preview the production build locally:

```bash
npm run preview
```

The Vite build uses `base: "./"` so the static output works under a GitHub Pages project path.

- Static icon assets live in `public/` and are linked from `index.html` plus `public/site.webmanifest`.
- iPhone home screen icon changes can appear stale until the saved shortcut is removed and added again.

Shared rebuild behavior is checked against the local Flask app through mirrored fixtures:

- Local app fixture: `../spotify-playlist-builder/tests/fixtures/rebuild_contract_cases.json`
- Web app fixture: `src/lib/__fixtures__/rebuildContractCases.json`
- Web app contract test: `src/lib/rebuildContractCases.test.ts`

When changing shared rebuild selection behavior, update both fixtures and run tests in both repositories.

## Scheduled automation

A scheduled GitHub Actions workflow rebuilds every active (not archived) configuration and sends the result to ntfy. The schedule is set in the config repo's workflow, not here. You can also run it from the Actions tab, optionally as a dry run that changes nothing.

The workflow runs in your **private config repo**, not in this public repo. The config file, the secrets and the run logs all stay private:

1. The app saves configurations to `playlist-builder.json` in the config repo (Settings → GitHub sync). With automatic saving on, every change is pushed. Configurations merge one by one: when two devices edit different configurations both edits are kept, and when they edit the same one the later edit wins. On open, the app merges in the GitHub copy; if that copy is empty and this device has configurations, it uploads this device's copy instead. "Load from GitHub" discards this device's list for the GitHub one, and the first save after importing a backup replaces the GitHub list. A deleted configuration stays deleted on every device that syncs. With automatic saving off, changes stay on the device, marked as not saved, until you save them or load the GitHub copy; opening the app never overwrites them.
2. The config repo's workflow is a few lines: a schedule, plus a call to this repo's reusable workflow `.github/workflows/scheduled-rebuild.yml` at a pinned commit. A `resolve` job reads that commit from the job's OIDC token. The script itself is built once per version, not on every run: pushing a `v*` tag runs `.github/workflows/release.yml`, which tests and bundles `automation/scheduled-rebuild.ts` and publishes it as a release asset with a signed build provenance attestation.
3. The `rebuild` job finds the release tagged at the pinned commit, downloads the bundle, checks with `gh attestation verify` that this repo's release workflow built it from exactly that commit, and runs it with plain Node. It reads the config file and writes rebuild history back with the repo's built-in token, so runs show up in the app.
4. The job uses its own Spotify grant, created with Settings → Scheduled automation → Create automation token. That token is never stored in the browser. If Spotify rotates it, the workflow saves the new one back to the `SPOTIFY_REFRESH_TOKEN` secret. Spotify stops accepting it 6 months after you create it; with the `AUTOMATION_TOKEN_CREATED` variable set, the ntfy report warns you in the last two weeks.

The reusable workflow only has a `workflow_call` trigger, so it never runs in this public repo. When called, the `github` context, token, secrets and logs belong to the config repo.

### One-time setup

1. Create a **private** repo for the config, for example `playlist-builder-config`.
2. Make sure a release exists (Actions → Release rebuild script → Run workflow on `main` creates one). Pin the config repo to its commit with a `# vX.Y.Z` comment after the hash, and add `.github/dependabot.yml` for the `github-actions` ecosystem so new releases arrive as PRs. Add `.github/workflows/scheduled-rebuild.yml` to the config repo, pinned to that tagged commit. It calls `busterke123/spotify-playlist-builder-web-app/.github/workflows/scheduled-rebuild.yml@<commit>` with `permissions: contents: write, id-token: write` and passes the secrets below by name. See the config repo's README.
3. Create a fine-grained GitHub token for **the browser**: only the config repo, permission Contents: read and write. In the app, open Settings (gear icon) → GitHub sync, enter `owner/playlist-builder-config` and the token, and connect.
4. Create a second fine-grained token for **saving rotated Spotify tokens**: only the config repo, permission Secrets: read and write.
5. In the app, open Settings → Scheduled automation → Create automation token, sign in to Spotify, and copy the token.
6. In ntfy, subscribe to a long random topic name (for example from `openssl rand -hex 16`).
7. In the config repo, Settings → Secrets and variables → Actions, add these secrets:

| Secret | Value |
| --- | --- |
| `SPOTIFY_CLIENT_ID` | the same value as `VITE_SPOTIFY_CLIENT_ID` |
| `SPOTIFY_REFRESH_TOKEN` | the automation token from step 5 |
| `NTFY_TOPIC` | the topic from step 6 |
| `SECRETS_WRITE_TOKEN` | the secrets token from step 4 |
| `NTFY_ACCESS_TOKEN` | optional, for a protected ntfy topic |

Variables (Settings → Secrets and variables → Actions → Variables):

| Variable | Value |
| --- | --- |
| `AUTOMATION_TOKEN_CREATED` | recommended: the date you created the automation token, like `2026-12-12` (the token dialog shows it). The run warns two weeks before Spotify stops accepting the token. |
| `CONFIG_PATH` | optional, default `playlist-builder.json` |
| `NTFY_SERVER` | optional, default `https://ntfy.sh` |

8. Run the workflow once from the Actions tab with **Dry run** checked, then once without. The "Check the secrets token" step confirms `SECRETS_WRITE_TOKEN` works, and the "Save rotated Spotify refresh token" step logs whether Spotify issued a new token. Keep `SECRETS_WRITE_TOKEN` even if it has not rotated yet: Spotify can rotate the token on any refresh, and without this secret the new token is lost and the next run fails.

### Security model

- The workflow runs only on its schedule or when you start it. It has no `pull_request` trigger.
- npm packages are installed only when a release is built, in a job with read-only permissions and no secrets; the job that signs and publishes runs no npm code. A scheduled run installs nothing: it downloads the release bundle, verifies its attestation against the pinned commit and this repo's release workflow, and runs it with plain Node. An npm outage cannot stop a scheduled run.
- One commit hash in the config repo pins both the workflow and the app code, so a change in this public repo cannot change what runs with your tokens until you bump it. Actions are pinned to commit hashes, and workflow permissions default to none.
- Only the small `resolve` job may request an OIDC token. It runs no third-party code, and nothing trusts that token. It only reads which commit the workflow came from.
- Every credential, including a newly rotated Spotify token, is masked in the logs.
- The run checks `SECRETS_WRITE_TOKEN` before it refreshes the Spotify token, so an expired secrets token stops the run before Spotify can issue a token that could not be saved. If saving a new token still fails, ntfy gets a separate alert even when the rebuild itself went well.
- The browser token can change files in the config repo but not workflow files: changing `.github/workflows/` needs the separate Workflows permission. The secrets token can overwrite the config repo's Actions secrets but cannot read them or push code. Give both an expiry date.
- An ntfy topic on `ntfy.sh` is readable by anyone who knows its name, and a notification names a playlist only when its rebuild failed, together with the error (otherwise it just says how many playlists were updated). Use a long random name, or a protected topic with `NTFY_ACCESS_TOKEN`.
- GitHub Pages serves all of an account's Pages sites from one origin, so they share `localStorage`. Only host your own code there.

### Maintenance

- Shipping a change to the scheduled rebuild is automatic up to one approval: merging a change to `src/lib/`, `automation/`, the npm manifests, `tsconfig.automation.json` or the two rebuild workflows publishes the next patch release (`v1.0.0` → `v1.0.1`). Dependabot in the config repo opens a PR the next morning that pins the new release; merge it. For a minor or major version, run Actions → Release rebuild script on `main` with that version, or push the tag yourself.
- Optionally turn on release immutability (Settings → General → Releases) so a published release asset cannot be replaced. The attestation check already rejects a replaced file.
- Renew the automation token every 6 months: Spotify stops accepting it 6 months after you create it. Create a new one in the app (Settings → Scheduled automation), then update `SPOTIFY_REFRESH_TOKEN` and `AUTOMATION_TOKEN_CREATED`. The ntfy report reminds you in the last two weeks when `AUTOMATION_TOKEN_CREATED` is set. If a run reports that Spotify rejected the refresh token, do the same.
- Renew both GitHub tokens before they expire; put the expiry dates in your calendar. An expired browser token shows as a sync error in Settings → GitHub sync. An expired `SECRETS_WRITE_TOKEN` stops the scheduled run before it changes anything, and ntfy says so: renew it and run the workflow again.
- Dependabot opens monthly PRs in this repo for npm packages and pinned actions, and `.github/workflows/ci.yml` tests and builds every PR. The grouped minor/patch PRs merge on their own once CI passes (`.github/workflows/dependabot-auto-merge.yml`), which also starts Deploy and, for npm updates, Release. Major and security updates come as single PRs and wait for you. Merging an npm update publishes a new release, which then arrives in the config repo as its own Dependabot PR; that one you still merge by hand, since it decides what runs with the automation secrets.

## Relationship To The Local App

The local Flask app is the full desktop-local version. It keeps the DJ library import workflow because that workflow needs filesystem access and Python parser dependencies.

This web app is the lightweight hosted version. Keep rebuild behavior aligned with the local app through contract tests, but keep the product promise narrower.

## Deployment

This repo includes a GitHub Actions workflow for GitHub Pages.

Required repository secret:

- `VITE_SPOTIFY_CLIENT_ID`

The workflow runs on pushes to `main`, installs dependencies with `npm ci`, runs `npm test`, builds with `npm run build`, uploads `dist`, and deploys with GitHub Pages. The build job only gets read access; publishing rights (`pages: write`, `id-token: write`) belong to the deploy job, which runs no npm code.

Pull requests run `.github/workflows/ci.yml` (`npm ci`, tests, both builds) with a read-only token and no secrets.

Also make sure the Spotify app dashboard includes the final GitHub Pages URL as an allowed redirect URI, including the trailing slash.

## Documentation

- `CONTEXT.md`: project language and product boundaries.
- `AGENTS.md`: repository rules for coding agents.
- `docs/ARCHITECTURE.md`: current browser app architecture.
