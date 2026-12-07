import { create } from 'zustand';
import {
  VisalisDownloader,
  type DownloadCompletedEvent,
  type DownloadFailedEvent,
  type DownloadPausedEvent,
  type DownloadProgressEvent,
} from '../../modules/visalis-native';
import { useAuth } from './auth';
import { buildAuthHeader, jellyfin, type JellyfinItem, type JellyfinMediaSource } from './jellyfin';
import { usePreferences, type DownloadQualityPreset } from './preferences';
import {
  artworkFile,
  buildVideoRelativePath,
  documentFile,
  ensureDirectories,
  fsPath,
  getDb,
  pruneEmptyDocumentFolders,
  subtitleFile,
  type DownloadedItemRow,
  type DownloadStatus,
  type PendingProgressRow,
} from './storage';

export type DownloadEnqueueOptions = {
  quality: DownloadQualityPreset;
  mediaSource?: JellyfinMediaSource;
  audioStreamIndex?: number;
  subtitleStreamIndex?: number | null;
};

export type LiveTransferStats = {
  bytesWritten: number;
  totalBytes: number;
  speedBytesPerSec: number;
};

type DownloadsState = {
  items: DownloadedItemRow[];
  liveStats: Record<string, LiveTransferStats>;
  pendingSyncCount: number;
  refresh: () => void;
  enqueueItem: (item: JellyfinItem, options: DownloadEnqueueOptions) => Promise<void>;
  pauseItem: (id: string) => void;
  resumeItem: (id: string) => Promise<void>;
  removeItem: (id: string) => void;
  clearAll: () => void;
  recordLocalProgress: (itemId: string, mediaSourceId: string | null, positionTicks: number, played: boolean) => void;
  syncPendingProgress: () => Promise<number>;
};

const QUALITY_SPECS: Record<Exclude<DownloadQualityPreset, 'original'>, { height: number; bitrate: number; label: string }> = {
  '1080p': { height: 1080, bitrate: 8_000_000, label: '1080p' },
  '720p': { height: 720, bitrate: 4_000_000, label: '720p' },
  '480p': { height: 480, bitrate: 1_500_000, label: '480p' },
};

async function cacheArtwork(url: string, filename: string, headers: Record<string, string>): Promise<string | null> {
  try {
    ensureDirectories();
    const target = artworkFile(filename);
    if (target.exists) return filename;
    const res = await fetch(url, { headers });
    if (!res.ok) return null;
    const bytes = new Uint8Array(await res.arrayBuffer());
    target.writeSync(bytes);
    return filename;
  } catch {
    return null;
  }
}

async function cacheSubtitle(
  serverUrl: string,
  itemId: string,
  mediaSourceId: string,
  streamIndex: number,
  token: string,
  language: string,
): Promise<{ file: string; language: string; index: number } | null> {
  try {
    ensureDirectories();
    const url = jellyfin.subtitleUrl(serverUrl, itemId, mediaSourceId, streamIndex, token, 'vtt');
    const res = await fetch(url);
    if (!res.ok) return null;
    const text = await res.text();
    const filename = `${itemId}_${streamIndex}.vtt`;
    subtitleFile(filename).writeSync(text);
    return { file: filename, language, index: streamIndex };
  } catch {
    return null;
  }
}

let listenersAttached = false;

export function initDownloadListeners() {
  if (listenersAttached || !VisalisDownloader) return;
  listenersAttached = true;

  VisalisDownloader.addListener('onDownloadProgress', (event: DownloadProgressEvent) => {
    useDownloads.setState((state) => ({
      liveStats: {
        ...state.liveStats,
        [event.id]: {
          bytesWritten: event.bytesWritten,
          totalBytes: event.totalBytes,
          speedBytesPerSec: event.speedBytesPerSec,
        },
      },
    }));
    const db = getDb();
    db.runSync(
      `UPDATE downloads SET status = 'downloading', bytes_written = ?, total_bytes = CASE WHEN ? > 0 THEN ? ELSE total_bytes END, updated_at = ? WHERE id = ?`,
      [Math.round(event.bytesWritten), Math.round(event.totalBytes), Math.round(event.totalBytes), Date.now(), event.id],
    );
  });

  VisalisDownloader.addListener('onDownloadCompleted', (event: DownloadCompletedEvent) => {
    const db = getDb();
    db.runSync(
      `UPDATE downloads SET status = 'completed', bytes_written = ?, total_bytes = CASE WHEN ? > 0 THEN ? ELSE total_bytes END, error_message = NULL, updated_at = ? WHERE id = ?`,
      [Math.round(event.totalBytes), Math.round(event.totalBytes), Math.round(event.totalBytes), Date.now(), event.id],
    );
    useDownloads.setState((state) => {
      const nextStats = { ...state.liveStats };
      delete nextStats[event.id];
      return { liveStats: nextStats };
    });
    useDownloads.getState().refresh();
  });

  VisalisDownloader.addListener('onDownloadPaused', (event: DownloadPausedEvent) => {
    const db = getDb();
    db.runSync(`UPDATE downloads SET status = 'paused', updated_at = ? WHERE id = ?`, [Date.now(), event.id]);
    useDownloads.setState((state) => {
      const nextStats = { ...state.liveStats };
      delete nextStats[event.id];
      return { liveStats: nextStats };
    });
    useDownloads.getState().refresh();
  });

  VisalisDownloader.addListener('onDownloadFailed', (event: DownloadFailedEvent) => {
    const db = getDb();
    db.runSync(`UPDATE downloads SET status = 'failed', error_message = ?, updated_at = ? WHERE id = ?`, [
      event.error,
      Date.now(),
      event.id,
    ]);
    useDownloads.setState((state) => {
      const nextStats = { ...state.liveStats };
      delete nextStats[event.id];
      return { liveStats: nextStats };
    });
    useDownloads.getState().refresh();
  });
}

export const useDownloads = create<DownloadsState>((set, get) => ({
  items: [],
  liveStats: {},
  pendingSyncCount: 0,

  refresh: () => {
    const db = getDb();
    const rows = db.getAllSync<DownloadedItemRow>('SELECT * FROM downloads ORDER BY added_at DESC');
    // Drop completed entries whose file the user manually removed in the iOS Files app.
    const valid: DownloadedItemRow[] = [];
    for (const row of rows) {
      if (row.status === 'completed' && !documentFile(row.video_file).exists) {
        db.runSync('DELETE FROM downloads WHERE id = ?', [row.id]);
        continue;
      }
      valid.push(row);
    }
    const pendingRow = db.getFirstSync<{ c: number }>('SELECT COUNT(*) as c FROM pending_progress');
    set({ items: valid, pendingSyncCount: pendingRow?.c ?? 0 });
  },

  enqueueItem: async (item, options) => {
    const { serverUrl, token, deviceId } = useAuth.getState();
    if (!serverUrl || !token) throw new Error('Not signed in');
    ensureDirectories();

    const source = options.mediaSource ?? item.MediaSources?.[0];
    const qualitySpec = options.quality === 'original' ? null : QUALITY_SPECS[options.quality];
    const ext = !qualitySpec ? source?.Container?.split(',')[0] || 'mkv' : 'mp4';
    const qualityLabel = !qualitySpec ? 'Original' : qualitySpec.label;

    const downloadUrl = !qualitySpec
      ? jellyfin.directDownloadUrl(serverUrl, item.Id, token, source?.Id)
      : jellyfin.transcodedDownloadUrl(serverUrl, item.Id, token, {
          mediaSourceId: source?.Id,
          maxHeight: qualitySpec.height,
          videoBitrate: qualitySpec.bitrate,
          audioStreamIndex: options.audioStreamIndex,
          subtitleStreamIndex: options.subtitleStreamIndex ?? undefined,
        });

    const relativePath = buildVideoRelativePath(
      {
        id: item.Id,
        type: item.Type,
        title: item.Name,
        seriesName: item.SeriesName,
        seasonNumber: item.ParentIndexNumber,
        episodeNumber: item.IndexNumber,
        year: item.ProductionYear,
      },
      ext,
    );

    const headers = { Authorization: buildAuthHeader(deviceId, token) };
    const posterItemId = item.Type === 'Episode' && item.SeriesId ? item.SeriesId : item.Id;
    const posterFile = await cacheArtwork(
      jellyfin.posterUrl(serverUrl, posterItemId, 480),
      `${posterItemId}_poster.jpg`,
      headers,
    );
    const backdropFile = await cacheArtwork(
      jellyfin.backdropUrl(serverUrl, posterItemId, 1280),
      `${posterItemId}_backdrop.jpg`,
      headers,
    );

    const savedSubtitles: { file: string; language: string; index: number }[] = [];
    if (options.subtitleStreamIndex != null && source?.Id) {
      const subStream = source.MediaStreams?.find((s) => s.Index === options.subtitleStreamIndex);
      if (subStream?.IsTextSubtitleStream) {
        const saved = await cacheSubtitle(
          serverUrl,
          item.Id,
          source.Id,
          subStream.Index,
          token,
          subStream.DisplayTitle ?? subStream.Language ?? 'Subtitle',
        );
        if (saved) savedSubtitles.push(saved);
      }
    }

    const now = Date.now();
    const db = getDb();
    db.runSync(
      `INSERT OR REPLACE INTO downloads (
        id, media_source_id, type, title, overview, year,
        series_id, series_name, season_id, season_number, episode_number,
        runtime_ticks, position_ticks, played, status, quality_label,
        download_url, video_file, poster_file, backdrop_file, subtitles_json,
        bytes_written, total_bytes, error_message, added_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        item.Id,
        source?.Id ?? null,
        item.Type,
        item.Name,
        item.Overview ?? null,
        item.ProductionYear ?? null,
        item.SeriesId ?? null,
        item.SeriesName ?? null,
        item.SeasonId ?? null,
        item.ParentIndexNumber ?? null,
        item.IndexNumber ?? null,
        item.RunTimeTicks ?? source?.RunTimeTicks ?? 0,
        item.UserData?.PlaybackPositionTicks ?? 0,
        item.UserData?.Played ? 1 : 0,
        'downloading' as DownloadStatus,
        qualityLabel,
        downloadUrl,
        relativePath,
        posterFile,
        backdropFile,
        JSON.stringify(savedSubtitles),
        0,
        !qualitySpec ? source?.Size ?? 0 : 0,
        null,
        now,
        now,
      ],
    );

    get().refresh();

    if (VisalisDownloader) {
      const destPath = fsPath(documentFile(relativePath));
      const wifiOnly = usePreferences.getState().wifiOnlyDownloads;
      await VisalisDownloader.startDownload(item.Id, downloadUrl, destPath, headers, wifiOnly);
    }
  },

  pauseItem: (id) => {
    VisalisDownloader?.pauseDownload(id);
    const db = getDb();
    db.runSync(`UPDATE downloads SET status = 'paused', updated_at = ? WHERE id = ?`, [Date.now(), id]);
    get().refresh();
  },

  resumeItem: async (id) => {
    const row = get().items.find((i) => i.id === id);
    if (!row) return;
    const { token, deviceId } = useAuth.getState();
    const headers: Record<string, string> = token ? { Authorization: buildAuthHeader(deviceId, token) } : {};
    const db = getDb();
    db.runSync(`UPDATE downloads SET status = 'downloading', error_message = NULL, updated_at = ? WHERE id = ?`, [
      Date.now(),
      id,
    ]);
    get().refresh();
    if (VisalisDownloader) {
      const destPath = fsPath(documentFile(row.video_file));
      const wifiOnly = usePreferences.getState().wifiOnlyDownloads;
      await VisalisDownloader.startDownload(row.id, row.download_url, destPath, headers, wifiOnly);
    }
  },

  removeItem: (id) => {
    const row = get().items.find((i) => i.id === id);
    VisalisDownloader?.cancelDownload(id);
    if (row) {
      try {
        const f = documentFile(row.video_file);
        if (f.exists) f.delete();
        pruneEmptyDocumentFolders(row.video_file);
      } catch {
        // ignore file removal errors
      }
      try {
        const subs = JSON.parse(row.subtitles_json || '[]') as { file: string }[];
        for (const s of subs) {
          const sf = subtitleFile(s.file);
          if (sf.exists) sf.delete();
        }
      } catch {
        // ignore
      }
    }
    const db = getDb();
    db.runSync('DELETE FROM downloads WHERE id = ?', [id]);
    set((state) => {
      const nextStats = { ...state.liveStats };
      delete nextStats[id];
      return { liveStats: nextStats };
    });
    get().refresh();
  },

  clearAll: () => {
    for (const row of get().items) {
      get().removeItem(row.id);
    }
  },

  recordLocalProgress: (itemId, mediaSourceId, positionTicks, played) => {
    const db = getDb();
    const now = Date.now();
    db.runSync('UPDATE downloads SET position_ticks = ?, played = ?, updated_at = ? WHERE id = ?', [
      Math.round(positionTicks),
      played ? 1 : 0,
      now,
      itemId,
    ]);
    db.runSync(
      'INSERT OR REPLACE INTO pending_progress (item_id, media_source_id, position_ticks, played, updated_at) VALUES (?, ?, ?, ?, ?)',
      [itemId, mediaSourceId, Math.round(positionTicks), played ? 1 : 0, now],
    );
    get().refresh();
  },

  syncPendingProgress: async () => {
    const { serverUrl, token, deviceId, user, unreachable } = useAuth.getState();
    if (!serverUrl || !token || !user || unreachable) return 0;
    const db = getDb();
    const pending = db.getAllSync<PendingProgressRow>('SELECT * FROM pending_progress ORDER BY updated_at ASC');
    let synced = 0;
    for (const row of pending) {
      try {
        if (row.played) {
          await jellyfin.markPlayed(serverUrl, deviceId, token, user.Id, row.item_id);
        } else {
          await jellyfin.reportStopped(
            serverUrl,
            deviceId,
            token,
            row.item_id,
            row.media_source_id ?? row.item_id,
            row.position_ticks,
          );
        }
        db.runSync('DELETE FROM pending_progress WHERE item_id = ?', [row.item_id]);
        synced += 1;
      } catch {
        // Stop on first network failure; remaining entries stay queued.
        break;
      }
    }
    get().refresh();
    return synced;
  },
}));

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB';
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
