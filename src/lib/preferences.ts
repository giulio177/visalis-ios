import { File } from 'expo-file-system';
import { getLocales } from 'expo-localization';
import { create } from 'zustand';
import i18n, { resources } from './i18n';
import { ensureDirectories, supportDir } from './storage';
import { useAccent } from './theme';

export type NavStyle = 'liquid-glass' | 'jellyfin';
export type PlayerEngine = 'native' | 'web';
export type DownloadQualityPreset = 'original' | '1080p' | '720p' | '480p';
export type AppLanguage = 'auto' | 'en' | 'it';

type StoredPreferences = {
  navStyle: NavStyle;
  playerEngine: PlayerEngine;
  defaultQuality: DownloadQualityPreset;
  wifiOnlyDownloads: boolean;
  accent: string;
  language: AppLanguage;
};

const DEFAULTS: StoredPreferences = {
  navStyle: 'liquid-glass',
  playerEngine: 'native',
  defaultQuality: 'original',
  wifiOnlyDownloads: false,
  accent: 'blue',
  language: 'auto',
};

const prefsFile = new File(supportDir, 'preferences.json');

type PreferencesState = StoredPreferences & {
  loaded: boolean;
  load: () => void;
  update: (patch: Partial<StoredPreferences>) => void;
};

function applyLanguage(lang: AppLanguage) {
  if (lang === 'auto') {
    const device = getLocales()[0]?.languageCode ?? 'en';
    i18n.changeLanguage(device in resources ? device : 'en').catch(() => undefined);
    return;
  }
  i18n.changeLanguage(lang).catch(() => undefined);
}

function saveToDisk(state: StoredPreferences) {
  try {
    ensureDirectories();
    prefsFile.writeSync(JSON.stringify(state, null, 2));
  } catch (error) {
    console.warn('[preferences] save failed', error);
  }
}

export const usePreferences = create<PreferencesState>((set, get) => ({
  ...DEFAULTS,
  loaded: false,
  load: () => {
    try {
      ensureDirectories();
      if (prefsFile.exists) {
        const parsed = JSON.parse(prefsFile.textSync()) as Partial<StoredPreferences>;
        const merged: StoredPreferences = { ...DEFAULTS, ...parsed };
        set({ ...merged, loaded: true });
        useAccent.getState().setAccent(merged.accent);
        applyLanguage(merged.language);
        return;
      }
    } catch (error) {
      console.warn('[preferences] load failed', error);
    }
    set({ ...DEFAULTS, loaded: true });
    useAccent.getState().setAccent(DEFAULTS.accent);
  },
  update: (patch) => {
    const next: StoredPreferences = {
      navStyle: patch.navStyle ?? get().navStyle,
      playerEngine: patch.playerEngine ?? get().playerEngine,
      defaultQuality: patch.defaultQuality ?? get().defaultQuality,
      wifiOnlyDownloads: patch.wifiOnlyDownloads ?? get().wifiOnlyDownloads,
      accent: patch.accent ?? get().accent,
      language: patch.language ?? get().language,
    };
    set(next);
    if (patch.accent !== undefined) useAccent.getState().setAccent(next.accent);
    if (patch.language !== undefined) applyLanguage(next.language);
    saveToDisk(next);
  },
}));
