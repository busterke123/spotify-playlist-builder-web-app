---
description: Current architecture and runtime boundaries for Spotify Playlist Builder Web App
type: explanation
---

# System Overview

Spotify Playlist Builder Web App is a static React/Vite browser application. It uses Spotify Authorization Code with PKCE, stores playlist-building state in browser storage, calls Spotify APIs directly from the browser, and deploys as static files.

Optionally, the browser snapshot syncs to a JSON file in a private GitHub config repo, and a scheduled GitHub Actions job (the scheduled rebuild) runs the same rebuild code headlessly against that file. Both stay inside GitHub: there is still no application server or database.

## Goals

- Keep Spotify playlist configuration and rebuild workflows usable from a hosted browser UI.
- Keep the runtime static: no backend service, database, queue, or always-on worker. The only server-side pieces are the optional GitHub config repo file and the scheduled GitHub Actions scheduled rebuild.
- Keep OAuth client-side with PKCE and no Spotify client secret.
- Keep shared rebuild selection behavior aligned with the local Flask app through mirrored contract fixtures.

## Non-goals

- DJ library import from Rekordbox or Traktor files.
- Reading saved local filesystem paths from the browser.
- Running the Python DJ library parser stack.
- Full feature parity with the local Flask app.
- Real-time multi-device sync. GitHub sync merges configurations by id with the newest edit winning; it is not a collaborative store, and two devices editing the same configuration still keep only the later edit.
- Storing Spotify tokens anywhere except the browser and, for the automation token only, a GitHub Actions secret.

## Boundary With Local Flask App

The web app and the local Flask app are maintained as separate runtime products.

The web app is the hosted/static browser product. It can authenticate with Spotify through PKCE, call Spotify APIs from the browser, store browser snapshots, export/import JSON backups, and rebuild Spotify target playlists from Spotify source playlists.

The local Flask app is the full local product in `../spotify-playlist-builder`. It can read local DJ library files, persist local file paths, store token/configuration files on disk, use file locks, write logs, and enforce loopback-only requests.

Shared playlist rebuild behavior should stay aligned through mirrored contract fixtures and tests. DJ library import remains local-app-only unless a future change introduces a backend, desktop wrapper, or explicit manual file-upload workflow.

## High-Level View

The user opens the static app, connects Spotify, selects account playlists, saves configurations, prepares rebuild previews, and applies accepted previews. React state drives the UI, `localStorage` persists configurations/history/session data, `sessionStorage` holds temporary PKCE verifier state, and browser `fetch` calls Spotify Accounts and Web API endpoints directly.

```mermaid
flowchart LR
  subgraph Browser["Browser"]
    User["User"]
    React["React UI\nsrc/App.tsx + components/ + hooks/"]
    Auth["PKCE auth\nspotifyAuth.ts"]
    API["Spotify API client\nspotifyApi.ts"]
    Engine["Rebuild engine\nrebuildEngine.ts"]
    Storage["Browser snapshot\nlocalStorage"]
    Pending["Pending auth state\nsessionStorage"]
  end

  Accounts["Spotify Accounts\naccounts.spotify.com"]
  SpotifyAPI["Spotify Web API\napi.spotify.com/v1"]

  User --> React
  React --> Auth
  React --> API
  React --> Engine
  React --> Storage
  Auth --> Pending
  Auth --> Storage
  Auth --> Accounts
  API --> SpotifyAPI
```

## Components

### React Entry And UI

- **Responsibility:** render and operate the single-page playlist console.
- **Interfaces:** `src/main.tsx`, `src/App.tsx` (composition, snapshot, backup, error toast), `src/components/` (panels and modals; `Modal` is the shared dialog shell, `ConfigurationEditor` owns its editor state, `PlaylistPicker` the playlist search and selection, `GitHubSyncPanel` its connect form), `src/hooks/useSpotifySession.ts` (session and PKCE redirect), `src/hooks/useRebuild.ts` (preview and rebuild flow), and `src/styles.css`.
- **Key data:** current Spotify session, browser snapshot, account playlist cache, editor state, preview state, rebuild status, and backup import input.

The UI creates private target playlists, edits configurations, archives/restores/deletes configurations, prepares rebuild previews, applies previews, records rebuild history, and exports/imports snapshot backups.

The UI is built for phones first. Every dialog goes through `Modal`: a centred card on wide screens and a full-screen sheet below 640px, with its header and actions kept in view while the body scrolls, page scrolling locked, Escape and backdrop taps routed to the innermost dialog, and portal rendering so the playlist picker can stack over the editor. The editor asks before a backdrop tap or Escape discards unsaved changes. The target playlist is only set by picking or creating one in the picker, so its name always matches its id. Errors show in a toast above any open dialog. Hover effects apply only on devices that can hover, and animations respect `prefers-reduced-motion`.

### Spotify Authorization

- **Responsibility:** perform Spotify Authorization Code with PKCE and keep browser sessions valid.
- **Interfaces:** `src/lib/spotifyAuth.ts`.
- **Key data:** `VITE_SPOTIFY_CLIENT_ID`, dynamic redirect URI from `window.location`, `spotify-playlist-builder.auth-state`, and `spotify-playlist-builder.spotify-session`.

The app stores the PKCE verifier in `sessionStorage` during redirect and stores the mapped Spotify session in `localStorage`. Refresh uses the browser-held refresh token and the public Spotify client ID. If Spotify rejects refresh with `invalid_grant`, the app clears the stored session and requires a fresh PKCE login. Spotify stops accepting a refresh token 6 months after the sign-in that created it, however often it is refreshed; `refreshTokenExpiry` works out that date for the automation token.

### Spotify API Client

- **Responsibility:** call Spotify Web API endpoints from the browser.
- **Interfaces:** `src/lib/spotifyApi.ts`.
- **Key data:** Spotify access token, account playlists, current user ID, source playlist tracks, target playlist ID, and selected track URIs.

The client lists current user playlists, creates private target playlists with `POST /me/playlists`, reads source playlist items with pagination, and replaces target playlist items in 100-URI batches, following Spotify's February 2026 Web API changes. Item counts come from `items.total`, falling back to `tracks.total` for apps that still get the older shape. Each listed playlist records whether the user owns or collaborates on it (`isOwnOrCollaborative`): Spotify only returns the items of those playlists, so the playlist picker offers only them as targets and marks followed ones, and the editor warns about followed sources, and the rebuild service explains a `403`/`404` on a source by its position, never its name. Failed requests throw `SpotifyRequestError` with the HTTP status. A `429` is retried with backoff unless its body has `"reason": "QUOTA_EXCEEDED"` or its `Retry-After` would mean waiting more than a minute; then it fails at once.

### Browser Storage

- **Responsibility:** parse, persist, archive, restore, export, and import browser-saved app data.
- **Interfaces:** `src/lib/storage.ts`.
- **Key data:** `spotify-playlist-builder.snapshot.v1`, configurations, rebuild history, backup version `1`, and exported JSON backup files.

An invalid stored snapshot is copied to `spotify-playlist-builder.snapshot.v1.unreadable` before the app falls back to an empty snapshot and warns, so the next save does not destroy it. Backup imports validate JSON shape and replace the current snapshot only after UI confirmation. Deleting a configuration removes it and its history and records `deletedConfigurationIDs[id] = deletedAt` in the snapshot (omitted when empty).

### Configuration Validation

- **Responsibility:** create empty drafts and validate configuration rules before saving or previewing.
- **Interfaces:** `src/lib/configuration.ts`.
- **Key data:** target playlist, source playlists, target track count, selection mode, percentages, archive state.

Validation requires a selected target playlist, at least one unique source playlist, a positive target track count, no target/source overlap, and percent totals of 100 for percent mode.

### Rebuild Engine

- **Responsibility:** select tracks from Spotify source playlist rows and build previews.
- **Interfaces:** `src/lib/rebuildEngine.ts`.
- **Key data:** non-local Spotify tracks, deduplicated track IDs, requested counts, random or percent selection mode, source allocations, and skipped-track counters.

The engine skips local-only and unavailable Spotify tracks, deduplicates globally by track ID, supports random selection, supports percent selection with largest-remainder requested counts and shortage rebalancing, and reports source allocation counts.

### Rebuild Service

- **Responsibility:** coordinate source track loading, preview preparation, and target playlist writes.
- **Interfaces:** `src/lib/rebuildService.ts`.
- **Key data:** current Spotify session, configuration, source track rows, preview, target playlist ID, and selected URIs.

The service fetches all source tracks before building a preview, then applies a preview by replacing the target playlist contents.

### GitHub Config Sync

- **Responsibility:** read and write the browser snapshot as a JSON file in a private GitHub repo.
- **Interfaces:** `src/lib/configSync.ts` (GitHub contents API, merge rules) and `src/useGitHubSync.ts` (React hook: pull on open, debounced push after changes).
- **Key data:** `spotify-playlist-builder.github-sync.v1` (repo, path, fine-grained token, auto-sync flag), `spotify-playlist-builder.github-sync.pending`, the file `sha` for optimistic concurrency.

Configurations merge by id: each carries an `updatedAt` stamp set when it is saved, archived or restored, and when both sides have the same configuration the later stamp wins (on a tie, or for older files without stamps, GitHub wins on load and this browser wins on save). Configurations on only one side are kept, unless either side lists the id in `deletedConfigurationIDs`: deletion records are combined (earliest time wins), and deleted configurations and their history are dropped by every merge and replace (`applyDeletions` in `storage.ts`). On open the app pulls and merges; if this device has anything newer, it pushes that next. An empty GitHub copy never replaces a device's configurations (the device pushes instead). After a change it pushes and merges the same way. Two actions replace instead of merging: "Load from GitHub" (and choosing GitHub's copy when connecting) replaces this device's list, and the first save after a backup import replaces the GitHub list (pending flag value `replace`), so configurations left out of the backup do not come back. Rebuild history is merged by entry id in both directions (`mergeRebuildHistory` in `storage.ts`). Writes send the last-read `sha`; on a 409/422 conflict the write re-reads and retries. A push that never finished is retried on the next open before any pull, so offline edits are not overwritten. When a push finishes, edits made while it was in flight are merged on top of what was written and pushed next, instead of being replaced. With automatic saving off, every local change is still flagged as pending; the next open then neither pulls nor pushes and shows the changes as not saved until the user saves or loads the GitHub copy. Device clocks decide which edit is newer, so a device with a badly wrong clock can win or lose ties it should not.

### Scheduled Rebuild

- **Responsibility:** rebuild every active configuration on a schedule and report the outcome.
- **Interfaces:** `src/lib/scheduledRebuild.ts` (environment-free logic and ntfy formatting), `automation/scheduled-rebuild.ts` (Node entry point), `.github/workflows/scheduled-rebuild.yml` (reusable workflow, `workflow_call` only, called from the private config repo).
- **Key data:** config repo Actions secrets `SPOTIFY_CLIENT_ID`, `SPOTIFY_REFRESH_TOKEN`, `NTFY_TOPIC`, `SECRETS_WRITE_TOKEN`, optional `NTFY_ACCESS_TOKEN`; variables `AUTOMATION_TOKEN_CREATED`, `CONFIG_PATH`, `NTFY_SERVER`; the commit hash the config repo pins.

The config repo's workflow is a schedule plus a call to this repo's reusable workflow at a pinned commit, so it runs in the config repo's context. A `resolve` job reads the called workflow's commit from the job OIDC token (`job_workflow_sha`), because no context exposes it. The script is built once per version: a `v*` tag runs `.github/workflows/release.yml`, whose `build` job (read-only, no secrets) tests and bundles it and whose `publish` job attests build provenance and creates the release. The `rebuild` job finds the release tag at the pinned commit with `git ls-remote`, downloads the bundle, verifies it with `gh attestation verify` (signer workflow `release.yml`, source digest = pinned commit), runs it, and reads/writes the config file with the config repo's `GITHUB_TOKEN` (`contents: write`).

Before the script runs, the job checks that `SECRETS_WRITE_TOKEN` can still reach the config repo's Actions secrets; if it is rejected the run stops before touching Spotify, because a refresh could issue a new token that could not be saved. The job then refreshes the automation token (and hands a rotated refresh token back to the workflow, which saves it with `gh secret set`), reads the config file, runs `preparePreview` and `applyPreview` per active configuration, records history entries back into the config file, and posts a summary to ntfy. From `AUTOMATION_TOKEN_CREATED` the summary adds a reminder in the last 14 days before Spotify stops accepting the automation token. A failure step alerts ntfy when the script could not report, when the secrets token was rejected, and when saving a rotated token failed, even after the script reported success. `setSessionValidator` in `spotifyApi.ts` swaps the browser token refresh for a storage-free one. The automation token comes from a separate PKCE login (`beginSpotifyLogin("automation")`) so the browser session and the job never invalidate each other's refresh token.

### Contract Tests

- **Responsibility:** keep rebuild behavior aligned between the TypeScript browser app and the Python local app.
- **Interfaces:** `src/lib/__fixtures__/rebuildContractCases.json`, `src/lib/rebuildContractCases.test.ts`, and `../spotify-playlist-builder/tests/test_rebuild_contract_fixture_sync.py`.
- **Key data:** mirrored JSON cases for random selection, percent allocation, deduplication, and insufficient-track failures.

The fixture content must match the local Flask app fixture at `../spotify-playlist-builder/tests/fixtures/rebuild_contract_cases.json`.

## Data Flow

- **Authorization:** UI starts PKCE login, stores pending verifier state in `sessionStorage`, redirects to Spotify, completes token exchange on return, then stores the Spotify session in `localStorage`.
- **Configuration management:** UI loads the browser snapshot, edits draft configurations, validates them, saves them into `localStorage`, archives/restores by toggling `isArchived`, and deletes archived configurations with a deletion record.
- **Backup:** UI serializes the browser snapshot into a versioned JSON file; import validates a selected JSON backup and replaces the current snapshot after confirmation.
- **Preview:** UI fetches source playlist tracks from Spotify, passes rows to the rebuild engine, and displays selected counts plus skipped duplicate/local/unavailable track counts before any write.
- **Rebuild:** UI applies an accepted preview, replaces target playlist items through Spotify Web API calls, and records a rebuild history entry in browser storage.
- **GitHub sync:** the app reads the config file on open and writes it after changes, merging rebuild history.
- **Scheduled rebuild:** GitHub Actions refreshes the automation token, reads the config file, rebuilds active configurations without a preview step, writes history back to the config file, saves a rotated refresh token to its secret, and notifies ntfy.

## Deployment And Runtime

- The intended runtime is any browser serving the Vite-built static files.
- Required local development dependency: Node.js 24, matching `.github/workflows/deploy.yml`.
- Runtime configuration: `VITE_SPOTIFY_CLIENT_ID` at build/dev time and exact Spotify redirect URI registration for the app URL.
- Development commands are documented in `README.md` and `AGENTS.md`.
- Production deploy runs through GitHub Pages on pushes to `main`: `npm ci`, `npm test`, `npm run build`, upload `dist`, deploy Pages. The build job has read-only permissions; only the deploy job, which runs no npm code, can publish.
- Pull requests run `.github/workflows/ci.yml` (`npm ci`, tests, app build, automation build) with a read-only token. Dependabot (`.github/dependabot.yml`) opens monthly PRs for npm packages and pinned actions. `.github/workflows/dependabot-auto-merge.yml` runs on `workflow_run` after CI succeeds and merges only Dependabot's grouped minor/patch PRs, pinned to the commit CI passed on; it checks out no PR code. A merge made with `GITHUB_TOKEN` starts no push workflows, so it dispatches Deploy, and Release when the PR touched release paths.
- `vite.config.ts` sets `base: "./"` so static assets work from a GitHub Pages project path.
- Static app metadata in `index.html` and `public/site.webmanifest` declares the favicon and iPhone home screen icon set.

## Operational Concerns

- **Observability:** no backend logs or metrics exist. User-visible errors are held in React state and shown in the UI. The scheduled rebuild reports through ntfy and the Actions run log.
- **Security:** without GitHub sync, tokens and configurations are browser-local. The app has no server-side users and no Spotify client secret. Do not expose `.env` values or browser backup contents in logs/docs. The scheduled rebuild adds GitHub as a trust boundary: it runs in the private config repo, one commit hash pins both the workflow and the app code, only a code-free `resolve` job may request an OIDC token, npm packages are installed only at release time in a job without secrets or write access, the scheduled `rebuild` job runs a release bundle whose attestation ties it to the pinned commit and installs nothing, actions are pinned to commit hashes, credentials are masked, and each personal GitHub token is scoped to the config repo and one permission. See README "Security model".
- **Persistence:** `localStorage` can be cleared by browser settings or privacy features. Snapshot backups are the only portable copy mechanism.
- **Concurrency:** the UI allows one active rebuild/preview operation at a time through `activeConfigurationID` state.
- **Performance:** source playlist reads are paged at Spotify limits. Target playlist writes are batched in groups of 100 URIs.
- **Failure handling:** token refresh runs before Spotify API requests when a session is close to expiry. `invalid_grant` clears the stored Spotify session and forces a fresh login. A used-up Spotify quota (`429` with `QUOTA_EXCEEDED`) or a `Retry-After` over a minute fails without waiting. Other Spotify API errors surface response status and response text to the UI.

## References

- [Project context](../CONTEXT.md)
- [Human setup and deployment](../README.md)
