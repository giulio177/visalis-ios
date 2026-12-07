# Visalis

iOS (iPhone) client for Jellyfin movies and TV shows. Connects directly to your Jellyfin server with no intermediate backend.

## Features

- **Direct Jellyfin connection:** authenticates directly against Jellyfin (password and Quick Connect) with automatic LAN vs remote/VPN address switching.
- **Custom CSS skins online and offline:** renders `jellyfin-web` online (preserving Custom CSS, Skin Manager, Custom Tabs, and Jellyfin Enhanced) and caches the resolved Custom CSS tree (`@import` and assets) for a skin-matched offline catalog of downloaded items.
- **Apple Liquid Glass navigation:** native iOS tab bar (`Home`, `Downloads`, `Settings`, plus detached `Search`), toggleable in Settings to full-screen Jellyfin UI.
- **Background downloads:** intercepts `jellyfin-web` download actions with a native options sheet (Direct vs Transcode, audio/subtitle tracks, single episode, full season, or next unwatched) backed by `URLSessionConfiguration.background` with live progress, speed, pause, and `resumeData`.
- **Native Apple-style video player:** hardware playback with PiP, AirPlay, Skip Intro (Media Segments API), and offline watch-state sync, plus a Settings toggle to keep Jellyfin's web player online.
- **Sideload ready:** builds unsigned release and development `.ipa` files via GitHub Actions (`xcode-27`) for SideStore / AltStore with a free Apple ID.

## Development

```bash
npm install
npm run typecheck
npm run lint
npx expo prebuild --platform ios --no-install
```

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) and [docs/PLAN.md](docs/PLAN.md) for architecture and roadmap details.
