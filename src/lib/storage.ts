import { Directory, File, Paths } from 'expo-file-system';
import * as SQLite from 'expo-sqlite';

/**
 * Visalis local storage layout (matching Sonalis iOS conventions):
 * - Documents/ : downloaded video files (`Movies/<Title>.<ext>` or `Shows/<Series>/Season <NN>/S<NN>E<NN> <Title>.<ext>`),
 *   visible in the iOS Files app via UIFileSharingEnabled + LSSupportsOpeningDocumentsInPlace.
 * - Library/Application Support/Visalis/ : hidden SQLite database (`visalis.db`), posters/backdrops,
 *   sidecar subtitles, cached Jellyfin Custom CSS + assets, and preferences JSON.
 * - Caches/downloads/ : in-progress download temp files and URLSession `resumeData`.
 *
 * SQLite always stores paths relative to Documents or Support, because iOS changes the sandbox container UUID on updates.
 */
export const documentsDir = Paths.document;
export const supportDir = new Directory(Paths.document.parentDirectory, 'Library', 'Application Support', 'Visalis');
export const artworkDir = new Directory(supportDir, 'artwork');
export const subtitlesDir = new Directory(supportDir, 'subtitles');
export const skinDir = new Directory(supportDir, 'skin');
export const partialDownloadsDir = new Directory(Paths.cache, 'downloads');

export function ensureDirectories() {
  for (const dir of [supportDir, artworkDir, subtitlesDir, skinDir, partialDownloadsDir]) {
    if (!dir.exists) dir.create({ intermediates: true });
  }
}

export function fsPath(entry: Directory | File): string {
  return decodeURIComponent(entry.uri.replace(/^file:\/\//, ''));
}

export function documentFile(relativePath: string): File {
  return new File(documentsDir, ...relativePath.split('/').filter(Boolean));
}

export function artworkFile(filename: string): File {
  return new File(artworkDir, filename);
}

export function subtitleFile(filename: string): File {
  return new File(subtitlesDir, filename);
}

export function safeName(value: string | null | undefined, fallback: string): string {
  const cleaned = (value ?? '')
    .replace(/[[{]/g, '(')
    .replace(/[\]}]/g, ')')
    .replace(/[^\p{L}\p{N}\p{M} _\-.,'()&+!]/gu, '_')
    .replace(/^[.\s]+|[.\s]+$/g, '')
    .slice(0, 80)
    .trim();
  return cleaned || fallback;
}

export function buildVideoRelativePath(
  item: {
    id: string;
    type: string;
    title: string;
    seriesName?: string | null;
    seasonNumber?: number | null;
    episodeNumber?: number | null;
    year?: number | null;
  },
  ext: string,
): string {
  const cleanExt = (ext || 'mp4').replace(/^\./, '').toLowerCase();
  let base: string;
  if (item.type === 'Episode') {
    const show = safeName(item.seriesName, 'TV Show');
    const seasonNum = String(item.seasonNumber ?? 1).padStart(2, '0');
    const epNum = String(item.episodeNumber ?? 0).padStart(2, '0');
    const epTitle = safeName(item.title, item.id);
    base = `Shows/${show}/Season ${seasonNum}/S${seasonNum}E${epNum} ${epTitle}`;
  } else {
    const yearSuffix = item.year ? ` (${item.year})` : '';
    base = `Movies/${safeName(item.title, item.id)}${yearSuffix}`;
  }
  const candidate = `${base}.${cleanExt}`;
  return documentFile(candidate).exists ? `${base} (${item.id.slice(0, 6)}).${cleanExt}` : candidate;
}

export function pruneEmptyDocumentFolders(relativePath: string) {
  const parts = relativePath.split('/').slice(0, -1);
  while (parts.length > 0) {
    const dir = new Directory(documentsDir, ...parts);
    try {
      if (dir.exists && dir.list().length === 0) dir.delete();
      else return;
    } catch {
      return;
    }
    parts.pop();
  }
}

export type DownloadStatus = 'queued' | 'downloading' | 'paused' | 'completed' | 'failed';

export type DownloadedItemRow = {
  id: string;
  media_source_id: string | null;
  type: 'Movie' | 'Episode' | string;
  title: string;
  overview: string | null;
  year: number | null;
  series_id: string | null;
  series_name: string | null;
  season_id: string | null;
  season_number: number | null;
  episode_number: number | null;
  runtime_ticks: number;
  position_ticks: number;
  played: number;
  status: DownloadStatus;
  quality_label: string;
  download_url: string;
  video_file: string;
  poster_file: string | null;
  backdrop_file: string | null;
  subtitles_json: string;
  bytes_written: number;
  total_bytes: number;
  error_message: string | null;
  added_at: number;
  updated_at: number;
};

export type PendingProgressRow = {
  item_id: string;
  media_source_id: string | null;
  position_ticks: number;
  played: number;
  updated_at: number;
};

let dbInstance: SQLite.SQLiteDatabase | null = null;

export function getDb(): SQLite.SQLiteDatabase {
  if (dbInstance) return dbInstance;
  ensureDirectories();
  const db = SQLite.openDatabaseSync('visalis.db', undefined, fsPath(supportDir));
  db.execSync(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS downloads (
      id TEXT PRIMARY KEY NOT NULL,
      media_source_id TEXT,
      type TEXT NOT NULL,
      title TEXT NOT NULL,
      overview TEXT,
      year INTEGER,
      series_id TEXT,
      series_name TEXT,
      season_id TEXT,
      season_number INTEGER,
      episode_number INTEGER,
      runtime_ticks INTEGER NOT NULL DEFAULT 0,
      position_ticks INTEGER NOT NULL DEFAULT 0,
      played INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'queued',
      quality_label TEXT NOT NULL DEFAULT 'Original',
      download_url TEXT NOT NULL,
      video_file TEXT NOT NULL,
      poster_file TEXT,
      backdrop_file TEXT,
      subtitles_json TEXT NOT NULL DEFAULT '[]',
      bytes_written INTEGER NOT NULL DEFAULT 0,
      total_bytes INTEGER NOT NULL DEFAULT 0,
      error_message TEXT,
      added_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS pending_progress (
      item_id TEXT PRIMARY KEY NOT NULL,
      media_source_id TEXT,
      position_ticks INTEGER NOT NULL DEFAULT 0,
      played INTEGER NOT NULL DEFAULT 0,
      updated_at INTEGER NOT NULL
    );
  `);
  dbInstance = db;
  return db;
}
