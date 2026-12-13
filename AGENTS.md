# Agent Instructions

Spotify Playlist Builder Web App is the static React/Vite browser version of the playlist builder. Optimize for small, evidence-backed changes that preserve browser-only operation, Spotify PKCE authorization, browser storage, and alignment with the local Flask app's rebuild contract.

## Response Style

Default response style is caveman lite.

- Use concise full sentences.
- Remove filler and vague hedging.
- Preserve exact technical substance.
- Keep code, commands, commits, and PR text normal unless the user asks otherwise.
- Stop only when the user says `stop caveman` or `normal mode`.

## Rules

- Keep the app static and browser-only. Do not add a backend service, server-side token store, database, or server-side user account model unless the user explicitly asks for that direction. The approved exceptions are the optional GitHub config repo sync and the reusable scheduled rebuild workflow (`.github/workflows/scheduled-rebuild.yml`, `workflow_call` only) that the private config repo calls; keep the automation Spotify token in its Actions secret only.
- Keep the scheduled rebuild hardened: `workflow_call` as its only trigger, OIDC only in the `resolve` job, no secrets or write permissions in any job that runs `npm ci` (the release `build` job), the scheduled run verifies the release bundle's attestation against the pinned commit before running it, app code and actions pinned to commit hashes, credentials masked, no playlist names in run logs.
- Keep Spotify OAuth on Authorization Code with PKCE. Do not add a Spotify client secret.
- Never log, print, commit, or include real OAuth tokens, PKCE state, `.env` values, or browser storage exports in docs or examples.
- Keep Spotify auth and token refresh in `src/lib/spotifyAuth.ts`.
- Keep Spotify Web API calls in `src/lib/spotifyApi.ts`, on the endpoints and fields of Spotify's February 2026 Web API changes (`/me/playlists`, `/playlists/{id}/items`, `items.total`).
- Keep shared rebuild selection behavior in `src/lib/rebuildEngine.ts` and preserve contract alignment with the local Flask app.
- Keep browser snapshot parsing, persistence, backup export, and backup import in `src/lib/storage.ts`.
- Do not add DJ library import to this app without an explicit product decision. Rekordbox and Traktor parsing remain local Flask app responsibilities.
- Do not edit generated or dependency output by hand: `dist/`, `automation-dist/`, `node_modules/`, `.pytest_cache/`, coverage output, and `*.tsbuildinfo`.
- Prefer updating existing docs over adding overlapping pages.

## Repo Map

- `src/App.tsx`: top-level page; composes the panels and modals, owns the snapshot, playlist cache and backup import/export.
- `src/components/`: UI pieces: `Modal` (shared dialog shell, full-screen sheet on phones), `ConfigurationsPanel`, `ArchivedPanel`, `ConfigurationEditor` (editor state), `PlaylistPicker` (searchable playlist picker), `RebuildPreviewModal`, `RebuildHistoryModal`, `AccountModal` (Settings), `GitHubSyncPanel`, `AutomationTokenModal`, `icons`.
- `src/hooks/useSpotifySession.ts`: Spotify session state, PKCE redirect completion, automation token hand-off.
- `src/hooks/useRebuild.ts`: browser preview/rebuild flow, per-configuration rebuild state, one operation at a time.
- `src/main.tsx`: React entry point.
- `src/styles.css`: application styling.
- `src/lib/types.ts`: shared TypeScript domain types.
- `src/lib/configuration.ts`: configuration defaults and validation.
- `src/lib/storage.ts`: browser snapshot storage, backup export/import parsing, archive state, and rebuild history persistence.
- `src/lib/spotifyAuth.ts`: Spotify Authorization Code with PKCE, token storage, token refresh, and redirect handling.
- `src/lib/spotifyApi.ts`: Spotify Web API calls for account playlists, target playlist creation, source track reads, and target playlist writes.
- `src/lib/rebuildEngine.ts`: random and percent rebuild selection, deduplication, local/unavailable track skipping, allocation counts, and previews.
- `src/lib/rebuildService.ts`: source playlist loading, preview preparation, and target playlist replacement coordination.
- `src/lib/history.ts`: rebuild history entries and user-facing summaries.
- `src/lib/configSync.ts`: GitHub contents API read/write of the config file, merge rules for configurations and history.
- `src/useGitHubSync.ts`: React hook for pull-on-open and debounced push of the browser snapshot.
- `src/lib/scheduledRebuild.ts`: environment-free headless rebuild of all active configurations and ntfy reporting.
- `automation/scheduled-rebuild.ts`: Node entry point for the scheduled rebuild, bundled to `automation-dist/` (generated, not committed).
- `tsconfig.automation.json`: type-check config for the Node entry point.
- `.github/workflows/scheduled-rebuild.yml`: reusable scheduled rebuild workflow, called from the private config repo at a pinned commit.
- `src/lib/__fixtures__/rebuildContractCases.json`: mirrored rebuild contract fixture shared with the local Flask app.
- `src/lib/*.test.ts`, `src/*.test.tsx`, `src/components/*.test.tsx`: Vitest coverage for storage, sync, the Spotify API client, rebuild behavior, contract fixtures, the configuration editor, and an App smoke test.
- `.github/workflows/release.yml`: builds, attests and publishes the scheduled rebuild bundle as a release; runs on rebuild-relevant pushes to main (next patch version), on `v*` tags, and by hand.
- `.github/workflows/deploy.yml`: GitHub Pages build and deploy workflow; only the deploy job may publish.
- `.github/workflows/ci.yml`: tests and builds every pull request with a read-only token and no secrets.
- `.github/dependabot.yml`: monthly grouped update PRs for npm packages and pinned actions.
- `.github/workflows/dependabot-auto-merge.yml`: merges grouped minor/patch Dependabot PRs after CI passes, then dispatches Deploy and (for release paths) Release; runs no PR code.
- `vite.config.ts`: Vite and Vitest configuration, including relative static asset base.
- `package.json`: npm scripts and dependency manifest.
- `README.md`: human setup, usage, development, deployment, and app-boundary notes.
- `CONTEXT.md`: project language and product boundaries.
- `docs/ARCHITECTURE.md`: current architecture and runtime assumptions.

## Common Commands

Install dependencies:

```bash
npm install
```

Run the local dev server:

```bash
npm run dev
```

Run tests:

```bash
npm test
```

Bundle the scheduled rebuild script:

```bash
npm run build:automation
```

Run a production build check:

```bash
npm run build
```

Preview the production build:

```bash
npm run preview
```

Run the rebuild contract test only:

```bash
npm run test -- src/lib/rebuildContractCases.test.ts
```

## Runtime State And No-Touch Files

Do not commit secrets, browser exports, generated output, or dependencies:

- `.env`
- `.env.local`
- downloaded `spotify-playlist-builder-backup-*.json` files
- `dist/`
- `automation-dist/`
- `node_modules/`
- `coverage/`
- `.pytest_cache/`
- `*.tsbuildinfo`
- `.DS_Store`

Tracked examples and generated manifests are safe to edit intentionally:

- `.env.example`
- `package-lock.json`

## Change Notes

- When changing UI behavior or labels, update the component in `src/components/` (or `src/App.tsx`), `src/styles.css`, tests when behavior changes, and `README.md` or `docs/ARCHITECTURE.md` if the workflow changes.
- When changing browser storage shape, update `src/lib/storage.ts`, `src/lib/storage.test.ts`, `README.md`, and `docs/ARCHITECTURE.md`.
- When changing the config file format, sync merge rules, or the scheduled rebuild, update `src/lib/configSync.ts` or `src/lib/scheduledRebuild.ts`, their tests, `README.md` ("Scheduled automation"), and `docs/ARCHITECTURE.md`.
- When changing Spotify scopes or OAuth behavior, update `src/lib/spotifyAuth.ts`, `README.md`, and `docs/ARCHITECTURE.md`.
- When changing Spotify API behavior, update `src/lib/spotifyApi.ts`, affected UI/service tests, and docs when user-visible behavior changes.
- When changing rebuild selection behavior, update `src/lib/rebuildEngine.ts`, `src/lib/rebuildEngine.test.ts`, `src/lib/rebuildContractCases.test.ts`, `src/lib/__fixtures__/rebuildContractCases.json`, and the local Flask fixture at `../spotify-playlist-builder/tests/fixtures/rebuild_contract_cases.json`.
- After changing the mirrored rebuild fixture, run `npm test` here and `python3 -m pytest tests/test_rebuild_contract.py tests/test_rebuild_contract_fixture_sync.py -q` in `../spotify-playlist-builder`.
- Keep documentation concise and grounded in current repo files. Prefer updating existing docs over adding overlapping pages.
