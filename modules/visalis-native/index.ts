import { requireNativeModule, requireNativeViewManager } from 'expo-modules-core';
import type { ComponentType } from 'react';
import type { ViewProps } from 'react-native';

export type DownloadProgressEvent = {
  id: string;
  bytesWritten: number;
  totalBytes: number;
  speedBytesPerSec: number;
};

export type DownloadCompletedEvent = {
  id: string;
  path: string;
  totalBytes: number;
};

export type DownloadFailedEvent = {
  id: string;
  error: string;
  resumable?: boolean;
};

export type DownloadPausedEvent = {
  id: string;
  hasResumeData: boolean;
};

export type VisalisDownloaderNativeType = {
  startDownload: (
    id: string,
    url: string,
    destinationPath: string,
    headers: Record<string, string>,
    wifiOnly: boolean,
  ) => Promise<void>;
  pauseDownload: (id: string) => void;
  cancelDownload: (id: string) => void;
  addListener: (eventName: string, listener: (event: any) => void) => { remove: () => void };
};

export type PlayerBackendEngine = 'mpv' | 'avplayer';

export type PlayerStatusEvent = {
  position: number;
  duration: number;
  bufferedPosition: number;
  isPlaying: boolean;
  isBuffering: boolean;
  isPipPossible: boolean;
  isPipActive: boolean;
  isHdr: boolean;
  activeEngine: PlayerBackendEngine | string;
};

export type PlayerTrackOption = {
  id: number;
  title: string;
  language: string;
  codec: string;
  selected: boolean;
  external: boolean;
};

export type PlayerTracksEvent = {
  audio: PlayerTrackOption[];
  subtitles: PlayerTrackOption[];
  selectedAudioId: number;
  selectedSubtitleId: number;
};

export type ExternalSubtitleInput = {
  url: string;
  title: string;
  language: string;
};

export type VisalisPlayerViewRef = {
  seekTo: (seconds: number) => Promise<void>;
  togglePictureInPicture: () => Promise<void>;
  selectAudioTrack: (id: number) => Promise<void>;
  selectSubtitleTrack: (id: number) => Promise<void>;
  addExternalSubtitle: (url: string, title: string, language: string) => Promise<void>;
  setSubtitleScale: (scale: number) => Promise<void>;
  setSubtitleDelay: (seconds: number) => Promise<void>;
};

export type VisalisPlayerViewProps = ViewProps & {
  source: {
    url: string;
    pipUrl?: string;
    headers?: Record<string, string>;
    startPositionSec?: number;
    externalSubtitles?: ExternalSubtitleInput[];
    engine?: PlayerBackendEngine;
    title?: string;
    subtitle?: string;
  };
  paused?: boolean;
  rate?: number;
  aspectMode?: 'fit' | 'fill';
  onStatus?: (event: { nativeEvent: PlayerStatusEvent }) => void;
  onTracks?: (event: { nativeEvent: PlayerTracksEvent }) => void;
  onEnded?: () => void;
  onError?: (event: { nativeEvent: { message: string } }) => void;
};

export type VisalisPlayerModuleType = {
  supportsMpv: () => boolean;
};

export type VisalisDeviceControlsType = {
  getBrightness: () => number;
  setBrightness: (value: number) => void;
  getVolume: () => number;
  setVolume: (value: number) => void;
};

function safeModule<T>(name: string): T | null {
  try {
    return requireNativeModule(name) as T;
  } catch {
    return null;
  }
}

function safeView<T>(name: string): ComponentType<T> | null {
  try {
    return requireNativeViewManager(name) as ComponentType<T>;
  } catch {
    return null;
  }
}

export const VisalisDownloader = safeModule<VisalisDownloaderNativeType>('VisalisDownloader');
export const VisalisPlayerModule = safeModule<VisalisPlayerModuleType>('VisalisPlayer');
export const VisalisDeviceControls = safeModule<VisalisDeviceControlsType>('VisalisDeviceControls');
export const VisalisPlayerView = safeView<VisalisPlayerViewProps>('VisalisPlayer');
export const VisalisRoutePickerView = safeView<ViewProps>('VisalisRoutePicker');
