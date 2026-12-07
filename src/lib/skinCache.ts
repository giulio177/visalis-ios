import { Directory, File } from 'expo-file-system';
import { create } from 'zustand';
import { jellyfin, normalizeServerUrl } from './jellyfin';
import { artworkFile, ensureDirectories, skinDir, type DownloadedItemRow } from './storage';

const bundleCssFile = new File(skinDir, 'bundle.css');
const metaFile = new File(skinDir, 'meta.json');
const assetsDir = new Directory(skinDir, 'assets');

type SkinMeta = {
  updatedAt: number;
  serverUrl: string;
  importCount: number;
  assetCount: number;
  bytes: number;
};

type SkinCacheState = {
  meta: SkinMeta | null;
  syncing: boolean;
  loadMeta: () => void;
  syncFromServer: (serverUrl: string, deviceId: string, token?: string | null) => Promise<void>;
  readBundleCss: () => string;
};

function simpleHash(input: string): string {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16);
}

function resolveCssUrl(raw: string, baseUrl: string): string | null {
  const cleaned = raw.trim().replace(/^['"]|['"]$/g, '');
  if (!cleaned || cleaned.startsWith('data:') || cleaned.startsWith('blob:') || cleaned.startsWith('#')) {
    return null;
  }
  try {
    return new URL(cleaned, baseUrl).toString();
  } catch {
    return null;
  }
}

async function fetchText(url: string, timeoutMs = 8000): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function cacheAssetToFile(url: string): Promise<string | null> {
  try {
    if (!assetsDir.exists) assetsDir.create({ intermediates: true });
    const extMatch = /\.([a-z0-9]{2,6})(?:[?#]|$)/i.exec(url);
    const ext = extMatch ? extMatch[1].toLowerCase() : 'bin';
    const file = new File(assetsDir, `${simpleHash(url)}.${ext}`);
    if (!file.exists) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);
      const res = await fetch(url, { signal: controller.signal }).finally(() => clearTimeout(timer));
      if (!res.ok) return null;
      const buf = new Uint8Array(await res.arrayBuffer());
      // Skip huge assets (> 4 MB) so skin caching stays fast.
      if (buf.byteLength > 4 * 1024 * 1024) return null;
      file.writeSync(buf);
    }
    return file.uri;
  } catch {
    return null;
  }
}

/**
 * Recursively resolves `@import url(...)` statements and caches referenced font/image `url(...)` assets
 * so the server's Jellyfin Custom CSS renders faithfully offline (Option A).
 */
async function resolveCssTree(
  css: string,
  baseUrl: string,
  visited: Set<string>,
  stats: { imports: number; assets: number },
  depth = 0,
): Promise<string> {
  if (depth > 5) return css;

  // 1. Expand @import rules recursively.
  const importRegex = /@import\s+(?:url\(\s*([^)]+)\s*\)|(['"][^'"]+['"]))\s*([^;]*);/gi;
  let expanded = '';
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = importRegex.exec(css)) !== null) {
    expanded += css.slice(lastIndex, match.index);
    lastIndex = match.index + match[0].length;
    const rawTarget = match[1] ?? match[2] ?? '';
    const media = (match[3] ?? '').trim();
    const absolute = resolveCssUrl(rawTarget, baseUrl);
    if (!absolute || visited.has(absolute)) continue;
    visited.add(absolute);
    const importedCss = await fetchText(absolute);
    if (!importedCss) continue;
    stats.imports += 1;
    const resolvedChild = await resolveCssTree(importedCss, absolute, visited, stats, depth + 1);
    expanded += media ? `\n@media ${media} {\n${resolvedChild}\n}\n` : `\n${resolvedChild}\n`;
  }
  expanded += css.slice(lastIndex);

  // 2. Rewrite remaining `url(...)` assets to cached local file URIs where possible.
  const urlRegex = /url\(\s*([^)]+)\s*\)/gi;
  const parts: string[] = [];
  let cursor = 0;
  while ((match = urlRegex.exec(expanded)) !== null) {
    parts.push(expanded.slice(cursor, match.index));
    cursor = match.index + match[0].length;
    const rawAsset = match[1] ?? '';
    const absolute = resolveCssUrl(rawAsset, baseUrl);
    if (!absolute) {
      parts.push(match[0]);
      continue;
    }
    const localUri = await cacheAssetToFile(absolute);
    if (localUri) {
      stats.assets += 1;
      parts.push(`url("${localUri}")`);
    } else {
      parts.push(match[0]);
    }
  }
  parts.push(expanded.slice(cursor));
  return parts.join('');
}

export const useSkinCache = create<SkinCacheState>((set, get) => ({
  meta: null,
  syncing: false,

  loadMeta: () => {
    try {
      ensureDirectories();
      if (metaFile.exists) {
        set({ meta: JSON.parse(metaFile.textSync()) as SkinMeta });
      }
    } catch {
      set({ meta: null });
    }
  },

  syncFromServer: async (rawServerUrl, deviceId, token) => {
    if (get().syncing) return;
    const serverUrl = normalizeServerUrl(rawServerUrl);
    if (!serverUrl) return;
    set({ syncing: true });
    try {
      ensureDirectories();
      const branding = await jellyfin.branding(serverUrl, deviceId, token);
      const rawCss = branding.CustomCss ?? '';
      const visited = new Set<string>();
      const stats = { imports: 0, assets: 0 };
      const bundled = rawCss
        ? await resolveCssTree(rawCss, `${serverUrl}/web/`, visited, stats)
        : '';
      bundleCssFile.writeSync(bundled);
      const meta: SkinMeta = {
        updatedAt: Date.now(),
        serverUrl,
        importCount: stats.imports,
        assetCount: stats.assets,
        bytes: bundled.length,
      };
      metaFile.writeSync(JSON.stringify(meta, null, 2));
      set({ meta });
    } catch (error) {
      console.warn('[skinCache] sync failed', error);
    } finally {
      set({ syncing: false });
    }
  },

  readBundleCss: () => {
    try {
      return bundleCssFile.exists ? bundleCssFile.textSync() : '';
    } catch {
      return '';
    }
  },
}));

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Generates an offline HTML document with jellyfin-web compatible DOM structure (`skinHeader`,
 * `homeSectionsContainer`, `cardBox`, `cardScalable`, `cardText`) layered with the cached
 * server Custom CSS so offline browsing looks like the user's Jellyfin skin while showing ONLY
 * downloaded movies, series, and episodes.
 */
export function buildOfflineCatalogHtml(
  items: DownloadedItemRow[],
  options: {
    customCss: string;
    accent: string;
    title: string;
    emptyTitle: string;
    emptyBody: string;
    moviesHeading: string;
    showsHeading: string;
    bottomInsetPx: number;
  },
): string {
  const completed = items.filter((item) => item.status === 'completed');
  const movies = completed.filter((i) => i.type === 'Movie');
  const episodes = completed.filter((i) => i.type !== 'Movie');

  // Group downloaded episodes by series so the user sees series cards + episode rows cleanly.
  const seriesMap = new Map<string, { name: string; poster: string | null; episodes: DownloadedItemRow[] }>();
  for (const ep of episodes) {
    const key = ep.series_id ?? ep.series_name ?? ep.id;
    const existing = seriesMap.get(key);
    if (existing) {
      existing.episodes.push(ep);
    } else {
      seriesMap.set(key, {
        name: ep.series_name ?? ep.title,
        poster: ep.poster_file,
        episodes: [ep],
      });
    }
  }

  const posterSrc = (file: string | null) => {
    if (!file) return '';
    const f = artworkFile(file);
    return f.exists ? f.uri : '';
  };

  const renderCard = (item: DownloadedItemRow, subtitle: string) => {
    const img = posterSrc(item.poster_file);
    const pct =
      item.runtime_ticks > 0
        ? Math.min(100, Math.round((item.position_ticks / item.runtime_ticks) * 100))
        : 0;
    const badge = item.played ? '<div class="playedIndicator">✓</div>' : '';
    const progress =
      pct > 2 && !item.played
        ? `<div class="itemProgressBar"><div class="itemProgressBarForeground" style="width:${pct}%"></div></div>`
        : '';
    return `
      <div class="card portraitCard" data-id="${escapeHtml(item.id)}" onclick="playItem('${escapeHtml(item.id)}')">
        <div class="cardBox cardBox-bottompadded">
          <div class="cardScalable">
            <div class="cardPadder cardPadder-portrait"></div>
            <div class="cardImageContainer" style="${img ? `background-image:url('${escapeHtml(img)}')` : ''}">
              ${!img ? `<div class="cardFallback">${escapeHtml(item.title.slice(0, 2).toUpperCase())}</div>` : ''}
              ${badge}
              ${progress}
            </div>
          </div>
          <div class="cardText cardTextCentered cardText-first">${escapeHtml(item.title)}</div>
          <div class="cardText cardTextCentered cardText-secondary">${escapeHtml(subtitle)}</div>
        </div>
      </div>
    `;
  };

  const moviesSection = movies.length
    ? `
      <div class="verticalSection">
        <div class="sectionTitleContainer"><h2 class="sectionTitle sectionTitle-cards">${escapeHtml(options.moviesHeading)} (${movies.length})</h2></div>
        <div class="itemsContainer scrollSlider">
          ${movies.map((m) => renderCard(m, m.year ? String(m.year) : m.quality_label)).join('')}
        </div>
      </div>
    `
    : '';

  const showsSection = seriesMap.size
    ? `
      <div class="verticalSection">
        <div class="sectionTitleContainer"><h2 class="sectionTitle sectionTitle-cards">${escapeHtml(options.showsHeading)} (${episodes.length})</h2></div>
        ${Array.from(seriesMap.values())
          .map((group) => {
            const sorted = [...group.episodes].sort(
              (a, b) => (a.season_number ?? 0) - (b.season_number ?? 0) || (a.episode_number ?? 0) - (b.episode_number ?? 0),
            );
            return `
              <div class="seriesGroup">
                <div class="seriesGroupHeader">${escapeHtml(group.name)}</div>
                <div class="itemsContainer scrollSlider">
                  ${sorted
                    .map((ep) =>
                      renderCard(
                        ep,
                        `S${String(ep.season_number ?? 1).padStart(2, '0')}E${String(ep.episode_number ?? 0).padStart(2, '0')}`,
                      ),
                    )
                    .join('')}
                </div>
              </div>
            `;
          })
          .join('')}
      </div>
    `
    : '';

  const bodyContent =
    completed.length === 0
      ? `<div class="visalisEmpty"><h3>${escapeHtml(options.emptyTitle)}</h3><p>${escapeHtml(options.emptyBody)}</p></div>`
      : `<div class="homeSectionsContainer">${moviesSection}${showsSection}</div>`;

  return `<!DOCTYPE html>
<html class="preload">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover, maximum-scale=1, user-scalable=no" />
<style>
  :root {
    --visalis-accent: ${options.accent};
  }
  * { box-sizing: border-box; -webkit-tap-highlight-color: transparent; }
  html, body {
    margin: 0;
    padding: 0;
    background: #09090d;
    color: #f5f5f7;
    font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif;
    min-height: 100%;
  }
  .skinHeader {
    position: sticky;
    top: 0;
    z-index: 20;
    padding: 14px 16px 10px;
    background: rgba(9, 9, 13, 0.78);
    backdrop-filter: blur(20px);
    -webkit-backdrop-filter: blur(20px);
    display: flex;
    align-items: center;
    justify-content: space-between;
    border-bottom: 1px solid rgba(255,255,255,0.06);
  }
  .pageTitle { font-size: 20px; font-weight: 700; margin: 0; }
  .offlinePill {
    font-size: 11px;
    font-weight: 600;
    padding: 4px 10px;
    border-radius: 999px;
    background: rgba(255,255,255,0.09);
    color: var(--visalis-accent);
  }
  .homeSectionsContainer {
    padding: 12px 14px ${Math.max(96, options.bottomInsetPx)}px;
  }
  .verticalSection { margin-bottom: 24px; }
  .sectionTitle {
    font-size: 18px;
    font-weight: 700;
    margin: 0 0 12px 2px;
  }
  .seriesGroup { margin-bottom: 18px; }
  .seriesGroupHeader {
    font-size: 14px;
    font-weight: 600;
    color: #c4c4cf;
    margin: 0 0 8px 2px;
  }
  .itemsContainer {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 12px;
  }
  .card { cursor: pointer; }
  .cardBox { display: flex; flex-direction: column; }
  .cardScalable {
    position: relative;
    width: 100%;
    border-radius: 12px;
    overflow: hidden;
    background: rgba(255,255,255,0.06);
    border: 1px solid rgba(255,255,255,0.08);
  }
  .cardPadder-portrait { padding-bottom: 150%; }
  .cardImageContainer {
    position: absolute;
    inset: 0;
    background-size: cover;
    background-position: center;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .cardFallback { font-size: 22px; font-weight: 700; color: rgba(255,255,255,0.45); }
  .playedIndicator {
    position: absolute;
    top: 6px;
    right: 6px;
    width: 22px;
    height: 22px;
    border-radius: 999px;
    background: var(--visalis-accent);
    color: #fff;
    font-size: 12px;
    font-weight: 700;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .itemProgressBar {
    position: absolute;
    left: 0; right: 0; bottom: 0;
    height: 4px;
    background: rgba(0,0,0,0.55);
  }
  .itemProgressBarForeground {
    height: 100%;
    background: var(--visalis-accent);
  }
  .cardText {
    font-size: 12px;
    line-height: 1.3;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .cardText-first { margin-top: 6px; font-weight: 600; color: #f5f5f7; }
  .cardText-secondary { color: #a1a1aa; font-size: 11px; }
  .visalisEmpty {
    padding: 64px 24px;
    text-align: center;
    color: #a1a1aa;
  }
  .visalisEmpty h3 { color: #f5f5f7; margin: 0 0 8px; font-size: 18px; }
  .visalisEmpty p { margin: 0; font-size: 14px; line-height: 1.45; }
</style>
<style id="visalis-cached-skin">
${options.customCss}
</style>
</head>
<body class="force-scroll libraryDocument">
  <div class="skinHeader skinHeader-withBackground">
    <h1 class="pageTitle">${escapeHtml(options.title)}</h1>
    <span class="offlinePill">Offline</span>
  </div>
  ${bodyContent}
  <script>
    function playItem(id) {
      if (window.ReactNativeWebView) {
        window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'playOffline', itemId: id }));
      }
    }
  </script>
</body>
</html>`;
}
