# Deploying Doodlepad

Doodlepad builds to a static single-page application for Cloudflare Workers Static Assets (Git-connected builds).

## Cloudflare Dashboard Settings

| Setting | Value |
| --- | --- |
| Build command | `yarn build` |
| Deploy command | `npx wrangler deploy` |
| Production branch | `main` |
| Root directory | _(leave blank)_ |
| Output directory | `excalidraw-app/build` |
| Install command | `yarn install --frozen-lockfile` |
| Node version | `24` (pinned in [.node-version](./.node-version)) |

## Cloudflare Workers Static Assets Configuration

The repository includes [wrangler.jsonc](./wrangler.jsonc):

- `name`: `"doodlepad"`
- `compatibility_date`: `"2026-12-27"`
- `assets.directory`: `"./excalidraw-app/build"`
- `assets.not_found_handling`: `"single-page-application"`

Response headers (security headers, immutable caching for `/assets/*`, and `no-cache` for `/`, `/index.html`, and service-worker scripts) are configured in `public/_headers` (copied into `excalidraw-app/build/_headers`).

## Secrets

Every `VITE_*` environment variable is compiled into public client-side JavaScript and must **never** hold a secret, API key, token, or credential.

Real secrets never go in this repository. If you ever need private build-time credentials, set them in Cloudflare build variables or in a git-ignored local `.env.local` file.

## Environment Variables

All external backend and tracking variables are intentionally left empty or disabled for local-first operation:

| Variable | Default | Purpose |
| --- | --- | --- |
| `VITE_APP_URL` | _(empty)_ | Public site origin for canonical/OG/Twitter URLs and sitemap generation |
| `VITE_APP_DISABLE_TRACKING` | `true` | Disables analytics tracking |
| `VITE_APP_ENABLE_TRACKING` | `false` | Keeps analytics tracking off |
| `VITE_APP_DISABLE_SENTRY` | `true` | Keeps Sentry error reporting off |
| `VITE_APP_BACKEND_V2_GET_URL` | _(empty)_ | Disabled |
| `VITE_APP_BACKEND_V2_POST_URL` | _(empty)_ | Disabled |
| `VITE_APP_LIBRARY_URL` | _(empty)_ | Hides remote library browser (local `.excalidrawlib` import still works) |
| `VITE_APP_LIBRARY_BACKEND` | _(empty)_ | Disabled |
| `VITE_APP_PORTAL_URL` | _(empty)_ | Disabled |
| `VITE_APP_WS_SERVER_URL` | _(empty)_ | Disables live collaboration |
| `VITE_APP_AI_BACKEND` | _(empty)_ | Hides AI / text-to-diagram |
| `VITE_APP_PLUS_LP` | _(empty)_ | Disabled |
| `VITE_APP_PLUS_APP` | _(empty)_ | Disabled |
| `VITE_APP_PLUS_EXPORT_PUBLIC_KEY` | _(empty)_ | Disabled |
| `VITE_APP_FIREBASE_CONFIG` | _(empty)_ | Disabled |

## Release Checks

Before promoting a build, confirm the built output in `excalidraw-app/build/` satisfies all of the following:

- Zero occurrences of `digitaloceanspaces.com`, `excalidraw.com`, `plus.excalidraw`, `oss-collab`, `json.excalidraw`, `libraries.excalidraw`, `excalidraw-room-persistence`, or `Excalidraw+` in non-sourcemap build files.
- No unexpected third-party `https://` host in built `index.html` (only `https://schema.org` inside JSON-LD, and your own `VITE_APP_URL` when set).
- `window.EXCALIDRAW_ASSET_PATH` in built `index.html` is `"/"` only (no CDN array) and all `<link rel="preload">` font URLs start with `/fonts/` and exist in `excalidraw-app/build/fonts/`.
- `/version.json` includes safe `cloud` diagnostics (`urlPresent`, `keyPresent`, `keyKind`, `urlLooksValid`) with zero secret values.
- `excalidraw-app/build/_headers` is present.
