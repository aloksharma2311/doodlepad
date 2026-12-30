# Doodlepad

A free, hand-drawn-style whiteboard.

Doodlepad is a local-first whiteboard for sketching diagrams, wireframes, and ideas. All drawings are saved locally in your browser. No sign-up is needed, and no data is sent to external analytics or backend services.

## Features

- Free, hand-drawn style diagramming and wireframing
- Local-first autosave in browser storage (`localStorage` / `IndexedDB`)
- Import and export `.excalidraw`, `.excalidrawlib`, PNG, and SVG files
- Light and dark mode themes
- Installable Progressive Web App (PWA)

## Running locally

Requires Node.js `18.0.0 - 22.x.x` (Node 20 LTS recommended) and Yarn `1.22.x`.

```bash
yarn install
yarn start
```

## Building for production

```bash
yarn build
```

The static output is generated in `excalidraw-app/build`.

See [DEPLOY.md](./DEPLOY.md) for deployment instructions.

## Testing

```bash
yarn test --watch=false
```

## Cloud boards (optional)

Signed-out users always stay local-first with zero network calls. If you want optional cloud-saved boards backed by your own Supabase project (Google/GitHub sign-in, autosave, conflict detection, and image storage), see [docs/CLOUD_SETUP.md](./docs/CLOUD_SETUP.md).

Leave `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` empty to keep the cloud features completely disabled.

## License and Attribution

This project is licensed under the MIT License — see [LICENSE](./LICENSE).

Doodlepad is an independent project, not affiliated with or endorsed by Excalidraw. Built on the open-source [Excalidraw editor](https://github.com/excalidraw/excalidraw) (MIT License). See [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md) for full attribution details.
