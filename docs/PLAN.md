# Visalis — Piano di sviluppo dettagliato

## Fase 1 — Fondamenta e Scaffold (attuale)
1. **Setup progetto Expo SDK 58 + CI (`xcode-27`):**
   - Configurazione `package.json`, `app.json`, `app.config.js`, `tsconfig.json`, `eslint.config.js`, `metro.config.js`.
   - Icone `assets/icon.png` e `assets/splash-icon.png` (gemella blu/ciano di Sonalis).
   - Workflow GitHub Actions `.github/workflows/ios.yml` per build unsigned `.ipa` (release + dev) e rilascio AltStore/SideStore (`scripts/altstore-source.mjs`, `scripts/fetch-builds.sh`).
2. **Core Jellyfin, Multi-Server e Preferenze (`src/lib/`):**
   - `jellyfin.ts`: client REST diretto (autenticazione password + Quick Connect, `/Users/Me`, `/Branding/Configuration`, `/Items`, `/PlaybackInfo`, `/MediaSegments`, reporting progresso/visto, URL direct & transcode).
   - `servers.ts` & `auth.ts`: multi-indirizzo LAN/remoto-VPN con switch automatico (`preferredReachable`), keychain `AFTER_FIRST_UNLOCK`, stato `offline` per accesso diretto ai download.
   - `preferences.ts`: stile navigazione (`liquid-glass` | `jellyfin`), motore player (`native` | `web`), preset download (Originale vs Transcode), lingua, accento.
   - `storage.ts`: directory `Documents/` (video visibili in File), `Library/Application Support/Visalis/` (`visalis.db`, poster/backdrop, cache skin CSS), `Caches/downloads/`, schema SQLite (`downloads`, `pending_progress`).
   - `skinCache.ts`: download Custom CSS da `/Branding/Configuration`, risoluzione ricorsiva di `@import` e asset `url(...)`, generazione catalogo HTML offline DOM-compatibile con `jellyfin-web`.
   - `downloads.ts`: coda download, sidecar sottotitoli/artwork, bridge verso il modulo Swift background e sync progresso offline.
3. **Modulo nativo Swift (`modules/visalis-native/`):**
   - `BackgroundDownloaderModule.swift`: motore `URLSessionConfiguration.background` con `AppDelegateSubscriber`, eventi live (%, MB, velocità), pausa/ripresa tramite `resumeData`, spostamento in `Documents/` al completamento.
   - `NativePlayerModule.swift` & `NativePlayerView.swift`: player nativo iOS con `AVPlayer` + PiP (`AVPictureInPictureController`) + `AVRoutePickerView` (AirPlay), progettato con astrazione `VideoBackend` per integrare **KSPlayer** (FFmpeg + VideoToolbox + libass) nel passo successivo.
4. **WebView Bridge e UI (`src/app/`, `src/components/`):**
   - `webBridge.ts` + `JellyfinWebView.tsx`: auto-login in `jellyfin-web` (`localStorage`), `window.NativeShell` (intercettazione `downloadFile` → `/download-sheet`, intercettazione playback quando `playerEngine === 'native'`, CSS clearance per Liquid Glass e controlli discreti in modalità Jellyfin full-screen).
   - Navigazione dual-mode: tab bar Apple Liquid Glass (`NativeTabs`: **Home**, **Download**, **Impostazioni** + **Cerca** staccato) o full-screen stile Jellyfin.
   - Schermate: `login.tsx`, `Home`, `Downloads` (coda live + catalogo offline con skin CSS cachata), `Search` (Jellyfin Web + Enhanced online / ricerca download offline), `Settings`, `download-sheet.tsx`, `player.tsx`.

## Fase 2 — Motore Codec Completo (KSPlayer / FFmpeg + VideoToolbox)
- Integrazione di **KSPlayer** (`kingslay/KSPlayer` + `kingslay/FFmpegKit` + `Libass`) nel modulo `modules/visalis-native` tramite `spm_dependency` / Podfile.
- Decodifica hardware VideoToolbox per MKV, HEVC, AV1, DTS, AC3, sottotitoli ASS/SSA/PGS e Picture-in-Picture nativo su `AVSampleBufferDisplayLayer`.
- Gestione completa selezione tracce audio/sottotitoli (embedded + sidecar locali) e gesti player (luminosità/volume, doppio tap ±10s, pinch zoom/aspect ratio).

## Fase 3 — Rifinitura WebView, Download Serie e Test su iPhone reale
- Verifica sul server Jellyfin dell'utente di tutti gli hook di `jellyfin-web` (Custom Tabs, Jellyfin Enhanced, Skin Manager, Custom CSS con `@import` esterni/relativi).
- Raffinamento download transcodificati (HLS → MP4 / progressive transcode Jellyfin) e selezione episodi (singolo, stagione, prossimi N non visti).
- First `xcode-27` CI build, installazione via SideStore/Impactor, test fuori casa con cambio rete Wi-Fi ↔ 5G/VPN e schermo spento.
