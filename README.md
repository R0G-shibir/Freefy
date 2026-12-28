# Music Player (`com.fuad.musicplayer`)

An offline-first Android music player built with **React Native** and **Expo**, featuring local storage playback, time-synced LRC lyrics, manual metadata editing, and optional AI metadata enrichment.

## Features

- **Local Audio Playback:** Scans and plays audio files directly from phone storage using `expo-audio` with background playback, silent-mode support, scrubbing, shuffle, repeat (`Off` / `All` / `One`), and a **Play Next** queue.
- **Synced & Plain Lyrics:** Displays time-synced LRC lyrics with auto-scroll, tap-to-seek lines, manual timing offset adjustment (`-0.5s` / `+0.5s`), offline caching, manual lyric search, and custom pasted lyrics.
- **Metadata Management:** Edit track title, artist, and album manually (marked `userEdited` so background indexing won't overwrite them) and write best-effort audio tags via `writeTrackTags`.
- **Optional AI Metadata Enrichment:** Automatically enriches unedited tracks in the background (and supports manual **Auto-Fill** in the metadata editor) using an OpenAI-compatible HTTPS Chat Completions endpoint with strict JSON-schema responses.
- **UI:** Dark liquid-glass interface with ambient gradients, animated lyric lines, favorites, play history tracking, and library search/sort.

## Requirements

- **Node.js:** `>= 22.13.0` (required by this Expo/Metro setup; EAS builds checked on `22.24.0`)
- **EAS CLI:** `>= 28.5.0` (per `eas.json`)
- **Android device** (or emulator) for local audio scanning and playback testing

## Project Structure

```text
App.js                                  # Main player, queue, lyrics, metadata & AI indexing orchestration
src/
  components/
    AnimatedLyricLine.js
    EditMetadataModal.js
    LibraryModal.js
    LiquidGlassSurface.js
    LyricsSearchModal.js
    ScaleTouchable.js
    TrackOptionsSheet.js
  hooks/
    usePhoneAudioLibrary.js             # Local audio scanning, search & sort
  services/
    lyricsStorage.js                    # Offline lyrics, metadata & play history persistence
    metadataEnrichment.js               # AI metadata batch lookup (HTTPS, strict JSON schema)
    trackTagWriter.js                   # Best-effort audio tag updates
  theme/
    liquidGlassStyles.js
  utils/
    format.js
```

## Environment Variables

Copy `.env.example` to `.env.local` for local development (`.env.local` is gitignored):

```env
EXPO_PUBLIC_AI_METADATA_API_URL=https://<host>/v1/chat/completions
EXPO_PUBLIC_AI_METADATA_MODEL=<model-supporting-strict-json-schema>
EXPO_PUBLIC_AI_METADATA_API_KEY=<key-or-proxy-token>
```

- `EXPO_PUBLIC_AI_METADATA_API_URL` must be an **HTTPS** OpenAI-compatible Chat Completions endpoint (HTTP is blocked by Android cleartext restrictions and rejected by `metadataEnrichment.js`).
- `EXPO_PUBLIC_AI_METADATA_MODEL` must support strict JSON-schema responses.
- If these variables are unset, the app still works normally with automatic AI metadata enrichment disabled.

> **Security Note:** All `EXPO_PUBLIC_*` values are bundled into the client APK/AAB. For distributed builds, use a trusted HTTPS proxy that keeps private provider API keys server-side rather than shipping a raw provider key inside the app.

## Local Development

```bash
npm install
npx expo start -c
```

## Building with EAS

`eas.json` defines two build profiles:

| Profile | Environment | Output | Distribution |
| :--- | :--- | :--- | :--- |
| `preview` | `preview` | Android APK | Internal |
| `production` | `production` | Android App Bundle (AAB) | Store / Release |

### 1. Set EAS Environment Variables

Configure the same three variables in **both** `preview` and `production` environments before building:

```bash
npx eas-cli env:create --name EXPO_PUBLIC_AI_METADATA_API_URL --value "https://<host>/v1/chat/completions" --environment preview --visibility plaintext
npx eas-cli env:create --name EXPO_PUBLIC_AI_METADATA_MODEL --value "<model>" --environment preview --visibility plaintext
npx eas-cli env:create --name EXPO_PUBLIC_AI_METADATA_API_KEY --value "<key-or-proxy-token>" --environment preview --visibility secret
```

Repeat with `--environment production`. Confirm with:

```bash
npx eas-cli env:list --environment preview
npx eas-cli env:list --environment production
```

### 2. Build the Preview APK

```bash
npx eas-cli build --platform android --profile preview
```

### 3. Build the Production AAB

```bash
npx eas-cli build --platform android --profile production
```
