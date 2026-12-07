import Constants from 'expo-constants';

export type JellyfinPublicSystemInfo = {
  Id: string;
  ServerName: string;
  Version: string;
  LocalAddress?: string;
};

export type JellyfinUser = {
  Id: string;
  Name: string;
  PrimaryImageTag?: string;
};

export type JellyfinAuthResult = {
  AccessToken: string;
  ServerId: string;
  User: JellyfinUser;
};

export type JellyfinMediaStream = {
  Index: number;
  Type: 'Video' | 'Audio' | 'Subtitle' | 'EmbeddedImage' | string;
  Codec?: string;
  Language?: string;
  DisplayTitle?: string;
  Title?: string;
  IsDefault?: boolean;
  IsExternal?: boolean;
  IsTextSubtitleStream?: boolean;
  DeliveryUrl?: string;
  Width?: number;
  Height?: number;
  Channels?: number;
  BitRate?: number;
};

export type JellyfinMediaSource = {
  Id: string;
  Name?: string;
  Container?: string;
  Size?: number;
  Bitrate?: number;
  RunTimeTicks?: number;
  SupportsDirectPlay?: boolean;
  SupportsDirectStream?: boolean;
  SupportsTranscoding?: boolean;
  TranscodingUrl?: string;
  MediaStreams?: JellyfinMediaStream[];
};

export type JellyfinChapter = {
  StartPositionTicks: number;
  Name?: string;
};

export type JellyfinItem = {
  Id: string;
  Name: string;
  Type: 'Movie' | 'Series' | 'Season' | 'Episode' | string;
  Overview?: string;
  ProductionYear?: number;
  RunTimeTicks?: number;
  SeriesId?: string;
  SeriesName?: string;
  SeasonId?: string;
  SeasonName?: string;
  ParentIndexNumber?: number;
  IndexNumber?: number;
  ImageTags?: { Primary?: string; Thumb?: string; Logo?: string };
  BackdropImageTags?: string[];
  SeriesPrimaryImageTag?: string;
  Chapters?: JellyfinChapter[];
  MediaSources?: JellyfinMediaSource[];
  UserData?: {
    PlaybackPositionTicks?: number;
    Played?: boolean;
    PlayedPercentage?: number;
  };
};

export type JellyfinMediaSegment = {
  Id?: string;
  ItemId: string;
  Type: 'Intro' | 'Outro' | 'Recap' | 'Preview' | 'Commercial' | string;
  StartTicks: number;
  EndTicks: number;
};

export type JellyfinBrandingConfig = {
  LoginDisclaimer?: string;
  CustomCss?: string;
  SplashscreenEnabled?: boolean;
};

export type QuickConnectResult = {
  Secret: string;
  Code: string;
  Authenticated: boolean;
};

export const TICKS_PER_SECOND = 10_000_000;

export function normalizeServerUrl(raw: string): string {
  let url = raw.trim();
  if (!url) return '';
  if (!/^https?:\/\//i.test(url)) {
    url = `http://${url}`;
  }
  return url.replace(/\/+$/, '');
}

export function buildAuthHeader(deviceId: string, token?: string | null): string {
  const version = Constants.expoConfig?.version ?? '0.1.0';
  const parts = [
    'Client="Visalis"',
    'Device="iPhone"',
    `DeviceId="${deviceId}"`,
    `Version="${version}"`,
  ];
  if (token) parts.push(`Token="${token}"`);
  return `MediaBrowser ${parts.join(', ')}`;
}

type RequestOptions = {
  server: string;
  deviceId: string;
  token?: string | null;
  method?: 'GET' | 'POST' | 'DELETE';
  body?: unknown;
  timeoutMs?: number;
};

export class JellyfinError extends Error {
  status: number;
  constructor(message: string, status = 0) {
    super(message);
    this.status = status;
  }
}

export async function jfFetch<T>(path: string, opts: RequestOptions): Promise<T> {
  const base = normalizeServerUrl(opts.server);
  if (!base) throw new JellyfinError('Missing server URL', 0);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 12000);
  try {
    const headers: Record<string, string> = {
      Accept: 'application/json',
      Authorization: buildAuthHeader(opts.deviceId, opts.token),
    };
    if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(`${base}${path}`, {
      method: opts.method ?? 'GET',
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new JellyfinError(`HTTP ${res.status}`, res.status);
    }
    if (res.status === 204) return undefined as T;
    const text = await res.text();
    if (!text) return undefined as T;
    return JSON.parse(text) as T;
  } finally {
    clearTimeout(timer);
  }
}

export const jellyfin = {
  publicInfo: (server: string, deviceId: string, timeoutMs = 4000) =>
    jfFetch<JellyfinPublicSystemInfo>('/System/Info/Public', { server, deviceId, timeoutMs }),

  me: (server: string, deviceId: string, token: string, timeoutMs = 4000) =>
    jfFetch<JellyfinUser>('/Users/Me', { server, deviceId, token, timeoutMs }),

  authenticateByName: (server: string, deviceId: string, username: string, password: string) =>
    jfFetch<JellyfinAuthResult>('/Users/AuthenticateByName', {
      server,
      deviceId,
      method: 'POST',
      body: { Username: username, Pw: password },
    }),

  quickConnectInitiate: (server: string, deviceId: string) =>
    jfFetch<QuickConnectResult>('/QuickConnect/Initiate', {
      server,
      deviceId,
      method: 'POST',
    }),

  quickConnectConnect: (server: string, deviceId: string, secret: string) =>
    jfFetch<QuickConnectResult>(`/QuickConnect/Connect?secret=${encodeURIComponent(secret)}`, {
      server,
      deviceId,
    }),

  authenticateWithQuickConnect: (server: string, deviceId: string, secret: string) =>
    jfFetch<JellyfinAuthResult>('/Users/AuthenticateWithQuickConnect', {
      server,
      deviceId,
      method: 'POST',
      body: { Secret: secret },
    }),

  branding: (server: string, deviceId: string, token?: string | null) =>
    jfFetch<JellyfinBrandingConfig>('/Branding/Configuration', { server, deviceId, token }),

  item: (server: string, deviceId: string, token: string, userId: string, itemId: string) =>
    jfFetch<JellyfinItem>(`/Users/${userId}/Items/${itemId}`, { server, deviceId, token }),

  playbackInfo: (server: string, deviceId: string, token: string, userId: string, itemId: string) =>
    jfFetch<{ MediaSources: JellyfinMediaSource[]; PlaySessionId?: string }>(
      `/Items/${itemId}/PlaybackInfo?UserId=${encodeURIComponent(userId)}`,
      { server, deviceId, token, method: 'POST', body: {} },
    ),

  seasonEpisodes: (
    server: string,
    deviceId: string,
    token: string,
    userId: string,
    seriesId: string,
    seasonId?: string,
  ) => {
    const q = new URLSearchParams({ userId, fields: 'Overview,MediaSources,UserData' });
    if (seasonId) q.set('seasonId', seasonId);
    return jfFetch<{ Items: JellyfinItem[] }>(`/Shows/${seriesId}/Episodes?${q.toString()}`, {
      server,
      deviceId,
      token,
    });
  },

  mediaSegments: (server: string, deviceId: string, token: string, itemId: string) =>
    jfFetch<{ Items: JellyfinMediaSegment[] }>(`/MediaSegments/${itemId}`, {
      server,
      deviceId,
      token,
      timeoutMs: 5000,
    }).catch(() => ({ Items: [] })),

  reportStart: (
    server: string,
    deviceId: string,
    token: string,
    itemId: string,
    mediaSourceId: string,
    positionTicks: number,
  ) =>
    jfFetch<void>('/Sessions/Playing', {
      server,
      deviceId,
      token,
      method: 'POST',
      body: {
        ItemId: itemId,
        MediaSourceId: mediaSourceId,
        PositionTicks: Math.max(0, Math.round(positionTicks)),
        IsPaused: false,
        PlayMethod: 'DirectStream',
      },
    }).catch(() => undefined),

  reportProgress: (
    server: string,
    deviceId: string,
    token: string,
    itemId: string,
    mediaSourceId: string,
    positionTicks: number,
    isPaused: boolean,
  ) =>
    jfFetch<void>('/Sessions/Playing/Progress', {
      server,
      deviceId,
      token,
      method: 'POST',
      body: {
        ItemId: itemId,
        MediaSourceId: mediaSourceId,
        PositionTicks: Math.max(0, Math.round(positionTicks)),
        IsPaused: isPaused,
        PlayMethod: 'DirectStream',
      },
    }).catch(() => undefined),

  reportStopped: (
    server: string,
    deviceId: string,
    token: string,
    itemId: string,
    mediaSourceId: string,
    positionTicks: number,
  ) =>
    jfFetch<void>('/Sessions/Playing/Stopped', {
      server,
      deviceId,
      token,
      method: 'POST',
      body: {
        ItemId: itemId,
        MediaSourceId: mediaSourceId,
        PositionTicks: Math.max(0, Math.round(positionTicks)),
      },
    }).catch(() => undefined),

  markPlayed: (server: string, deviceId: string, token: string, userId: string, itemId: string) =>
    jfFetch<void>(`/Users/${userId}/PlayedItems/${itemId}`, {
      server,
      deviceId,
      token,
      method: 'POST',
    }),

  posterUrl: (server: string, itemId: string, maxWidth = 480) =>
    `${normalizeServerUrl(server)}/Items/${itemId}/Images/Primary?fillWidth=${maxWidth}&quality=90`,

  backdropUrl: (server: string, itemId: string, maxWidth = 1280) =>
    `${normalizeServerUrl(server)}/Items/${itemId}/Images/Backdrop/0?maxWidth=${maxWidth}&quality=85`,

  directDownloadUrl: (server: string, itemId: string, token: string, mediaSourceId?: string) => {
    const q = new URLSearchParams({ api_key: token });
    if (mediaSourceId) q.set('mediaSourceId', mediaSourceId);
    return `${normalizeServerUrl(server)}/Items/${itemId}/Download?${q.toString()}`;
  },

  directStreamUrl: (server: string, itemId: string, token: string, mediaSourceId?: string, container = 'mp4') => {
    const q = new URLSearchParams({
      static: 'true',
      api_key: token,
    });
    if (mediaSourceId) q.set('mediaSourceId', mediaSourceId);
    return `${normalizeServerUrl(server)}/Videos/${itemId}/stream.${container}?${q.toString()}`;
  },

  /** HLS URL compatible with Apple AVPlayer (used for seamless PiP / AirPlay handoff on MKV streams). */
  hlsStreamUrl: (server: string, itemId: string, token: string, deviceId: string, mediaSourceId?: string) => {
    const q = new URLSearchParams({
      api_key: token,
      DeviceId: deviceId,
      VideoCodec: 'hevc,h264',
      AudioCodec: 'aac,ac3,eac3',
      MaxAudioChannels: '6',
      SegmentContainer: 'mp4',
      MinSegments: '2',
      BreakOnNonKeyFrames: 'true',
      PlaySessionId: `visalis-pip-${Date.now()}`,
    });
    if (mediaSourceId) q.set('MediaSourceId', mediaSourceId);
    return `${normalizeServerUrl(server)}/Videos/${itemId}/master.m3u8?${q.toString()}`;
  },

  transcodedDownloadUrl: (
    server: string,
    itemId: string,
    token: string,
    opts: {
      mediaSourceId?: string;
      maxHeight: number;
      videoBitrate: number;
      audioStreamIndex?: number;
      subtitleStreamIndex?: number;
    },
  ) => {
    const q = new URLSearchParams({
      api_key: token,
      videoCodec: 'h264',
      audioCodec: 'aac',
      maxHeight: String(opts.maxHeight),
      videoBitRate: String(opts.videoBitrate),
      audioBitRate: '192000',
      maxAudioChannels: '2',
      container: 'mp4',
      transcodingProtocol: 'http',
    });
    if (opts.mediaSourceId) q.set('mediaSourceId', opts.mediaSourceId);
    if (opts.audioStreamIndex !== undefined) q.set('audioStreamIndex', String(opts.audioStreamIndex));
    if (opts.subtitleStreamIndex !== undefined) q.set('subtitleStreamIndex', String(opts.subtitleStreamIndex));
    return `${normalizeServerUrl(server)}/Videos/${itemId}/stream.mp4?${q.toString()}`;
  },

  subtitleUrl: (server: string, itemId: string, mediaSourceId: string, streamIndex: number, token: string, format = 'vtt') =>
    `${normalizeServerUrl(server)}/Videos/${itemId}/${mediaSourceId}/Subtitles/${streamIndex}/0/Stream.${format}?api_key=${encodeURIComponent(token)}`,
};
