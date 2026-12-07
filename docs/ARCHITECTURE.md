# Visalis — Architettura e requisiti iniziali

Client iOS (iPhone) per Jellyfin focalizzato su film e serie TV, con connessione diretta al server Jellyfin (nessun servizio backend aggiuntivo), skin CSS del server mantenute anche offline, download affidabili in background e player video completo con accelerazione hardware.

## Stack e distribuzione

- **Framework:** Expo SDK 58 (React Native) + Expo Router (`expo-router/native-tabs`) + Expo Modules nativi in Swift (modello `sonalis-ios`).
- **Storage locale:** `expo-sqlite` + `expo-file-system` (file video in `Documents/` visibili nell'app File di iOS, metadati/poster/CSS/sottotitoli in `Library/Application Support/Visalis/`, download temporanei in `Caches/`).
- **Connessione server:** connessione diretta all'API di Jellyfin con gestione multi-indirizzo (switch automatico LAN vs remoto/VPN).
- **Build e distribuzione:** `.ipa` non firmati (release + dev) costruiti via GitHub Actions (`xcode-27`) e distribuiti tramite SideStore / AltStore con Apple ID gratuito (senza estensioni extra che consumino App ID).

## Navigazione e UI

- **Modalità Apple Liquid Glass (default, attivabile/disattivabile in Impostazioni):**
  - Tab bar nativa iOS (`NativeTabs`) in basso con:
    - **Home:** WebView di `jellyfin-web` (include home, librerie e *Custom Tabs* per Seerr).
    - **Download:** coda download live (percentuale, MB scaricati/totali, velocità, pausa/riprendi) e catalogo offline nella skin CSS cachata.
    - **Impostazioni:** preferenze app, indirizzi server, scelta player, toggle stile barra, gestione spazio/download, aggiornamenti SideStore.
    - **Cerca:** pulsante staccato a destra (`role="search"`, stile Liquid Glass). Online apre la ricerca di `jellyfin-web` (dove gira anche *Jellyfin Enhanced* per cercare e richiedere su Seerr); offline cerca tra i contenuti scaricati.
  - CSS minimo iniettato nella WebView per evitare barre doppie e gestire il `padding-bottom` sopra la tab bar galleggiante.
- **Modalità solo stile Jellyfin (toggle in Impostazioni):**
  - Disattiva la tab bar nativa e lascia `jellyfin-web` a schermo intero, aggiungendo solo l'accesso pulito a **Download** e **Impostazioni** nel menu/header di Jellyfin.

## Skin CSS online e offline (Opzione A)

- **Online:** `WKWebView` carica direttamente `jellyfin-web`, mantenendo intatti Custom CSS, Skin Manager, *Jellyfin Enhanced* e *Custom Tabs*.
- **Cache della skin:** a ogni connessione online l'app scarica il Custom CSS da `/Branding/Configuration` (e stili attivi), risolve ricorsivamente eventuali `@import` e risorse (es. font/asset remoti) e li salva in locale.
- **Offline:** WebView locale con DOM compatibile con le classi principali di `jellyfin-web` (`skinHeader`, `homeSectionsContainer`, `cardBox`, dettaglio film/serie/stagioni/episodi) + CSS cachato + poster/backdrop salvati in locale, mostrando **solo** i film e gli episodi scaricati.

## Download offline in background

- **Trigger dalla UI di Jellyfin:** intercettazione del pulsante Download dentro `jellyfin-web` (bridge `window.NativeShell.downloadFile`) per aprire un foglio nativo iOS con:
  - scelta **Originale (Direct)** o **Transcodificato** (risoluzione e bitrate configurabili);
  - selezione traccia audio e sottotitoli da salvare accanto al file;
  - per le serie: episodio singolo, intera stagione o prossimi N episodi non visti.
- **Motore nativo Swift (`URLSessionConfiguration.background`):**
  - download reali in background (anche a schermo spento);
  - stato live con percentuale, MB scaricati/totali, velocità ed errori chiari;
  - pausa, ripresa (`resumeData`) e retry automatico al cambio rete.

## Player video (selezionabile in Impostazioni)

- **Player nativo completo (default, stile Apple):**
  - architettura ibrida **MPVKit** (`libmpv` + FFmpeg + **VideoToolbox** hardware + MoltenVK/Metal + `libass` + `libdovi` + `libdav1d`, open-source LGPL su `iphoneos`) + **AVPlayer** per handoff automatico di PiP nativo e AirPlay anche su MKV (via HLS Jellyfin);
  - codec completi (MKV, HEVC, AV1, HDR/Dolby Vision, DTS, AC3, TrueHD, sottotitoli SRT/VTT/ASS/PGS);
  - controlli e gesti nativi stile Apple (tap, doppio tap ±10s, long-press 2x, swipe luminosità/volume, pinch fit/fill, blocco controlli, capitoli, prossimo episodio, Skip Intro/Outro via Media Segments API, AirPlay, PiP, Lock Screen/AirPods);
  - salvataggio locale del progresso e dello stato "visto" con sincronizzazione automatica verso Jellyfin appena torna la connessione.
- **Player web di Jellyfin (opzione in Impostazioni):**
  - online permette di mantenere il player web di `jellyfin-web` (utile se personalizzato con CSS/plugin);
  - per i contenuti scaricati offline usa comunque il player nativo.
