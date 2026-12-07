import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Symbol } from '@/components/Symbol';
import { GlassCard, PrimaryButton } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { formatBytes, useDownloads } from '@/lib/downloads';
import { haptics } from '@/lib/haptics';
import { jellyfin, type JellyfinItem, type JellyfinMediaSource } from '@/lib/jellyfin';
import { usePreferences, type DownloadQualityPreset } from '@/lib/preferences';
import { colors, radius, useAccent } from '@/lib/theme';

type EpisodeScope = 'single' | 'season' | 'next3' | 'next5';

export default function DownloadSheetScreen() {
  const { itemId } = useLocalSearchParams<{ itemId: string }>();
  const { t } = useTranslation();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { accent } = useAccent();
  const { serverUrl, deviceId, token, user } = useAuth();
  const defaultQuality = usePreferences((s) => s.defaultQuality);
  const enqueueItem = useDownloads((s) => s.enqueueItem);

  const [item, setItem] = useState<JellyfinItem | null>(null);
  const [source, setSource] = useState<JellyfinMediaSource | null>(null);
  const [loading, setLoading] = useState(true);
  const [starting, setStarting] = useState(false);

  const [quality, setQuality] = useState<DownloadQualityPreset>(defaultQuality);
  const [audioIndex, setAudioIndex] = useState<number | undefined>(undefined);
  const [subtitleIndex, setSubtitleIndex] = useState<number | null>(null);
  const [scope, setScope] = useState<EpisodeScope>('single');

  useEffect(() => {
    let active = true;
    async function load() {
      if (!serverUrl || !token || !user || !itemId) {
        setLoading(false);
        return;
      }
      try {
        const [fetchedItem, playback] = await Promise.all([
          jellyfin.item(serverUrl, deviceId, token, user.Id, itemId),
          jellyfin.playbackInfo(serverUrl, deviceId, token, user.Id, itemId).catch(() => ({ MediaSources: [] })),
        ]);
        if (!active) return;
        const primarySource = playback.MediaSources[0] ?? fetchedItem.MediaSources?.[0] ?? null;
        setItem(fetchedItem);
        setSource(primarySource);

        const audioTracks = (primarySource?.MediaStreams ?? []).filter((s) => s.Type === 'Audio');
        const defaultAudio = audioTracks.find((s) => s.IsDefault) ?? audioTracks[0];
        if (defaultAudio) setAudioIndex(defaultAudio.Index);

        const subTracks = (primarySource?.MediaStreams ?? []).filter((s) => s.Type === 'Subtitle');
        const defaultSub = subTracks.find((s) => s.IsDefault);
        if (defaultSub) setSubtitleIndex(defaultSub.Index);
      } catch (error) {
        console.warn('[download-sheet] load failed', error);
      } finally {
        if (active) setLoading(false);
      }
    }
    load();
    return () => {
      active = false;
    };
  }, [serverUrl, deviceId, token, user, itemId]);

  const audioStreams = (source?.MediaStreams ?? []).filter((s) => s.Type === 'Audio');
  const subtitleStreams = (source?.MediaStreams ?? []).filter((s) => s.Type === 'Subtitle');
  const isEpisodic = item?.Type === 'Episode' || item?.Type === 'Season' || item?.Type === 'Series';

  const handleStart = async () => {
    if (!item || !serverUrl || !token || !user) return;
    setStarting(true);
    try {
      let targets: JellyfinItem[] = [item];

      if (item.Type === 'Series' || item.Type === 'Season') {
        const seriesId = item.Type === 'Series' ? item.Id : item.SeriesId ?? item.Id;
        const seasonId = item.Type === 'Season' ? item.Id : undefined;
        const eps = await jellyfin.seasonEpisodes(serverUrl, deviceId, token, user.Id, seriesId, seasonId);
        const all = eps.Items ?? [];
        if (scope === 'next3') targets = all.filter((e) => !e.UserData?.Played).slice(0, 3);
        else if (scope === 'next5') targets = all.filter((e) => !e.UserData?.Played).slice(0, 5);
        else targets = all;
      } else if (item.Type === 'Episode' && scope !== 'single' && item.SeriesId) {
        const eps = await jellyfin.seasonEpisodes(
          serverUrl,
          deviceId,
          token,
          user.Id,
          item.SeriesId,
          scope === 'season' ? item.SeasonId : undefined,
        );
        const all = eps.Items ?? [];
        if (scope === 'season') {
          targets = all;
        } else {
          const idx = all.findIndex((e) => e.Id === item.Id);
          const remaining = (idx >= 0 ? all.slice(idx) : all).filter((e) => !e.UserData?.Played);
          targets = remaining.slice(0, scope === 'next3' ? 3 : 5);
        }
      }

      for (const target of targets) {
        await enqueueItem(target, {
          quality,
          mediaSource: target.Id === item.Id ? source ?? undefined : target.MediaSources?.[0],
          audioStreamIndex: audioIndex,
          subtitleStreamIndex: subtitleIndex,
        });
      }
      haptics.success();
      router.back();
    } catch (error) {
      haptics.error();
      Alert.alert(t('common.error'), String(error));
    } finally {
      setStarting(false);
    }
  };

  return (
    <View style={[styles.container, { paddingTop: 18 }]}>
      <View style={styles.header}>
        <Text style={styles.headerTitle}>{t('downloadSheet.title')}</Text>
        <Pressable onPress={() => router.back()} style={styles.closeBtn}>
          <Symbol name="xmark" size={16} color={colors.text} />
        </Pressable>
      </View>

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator color={accent} />
        </View>
      ) : !item ? (
        <View style={styles.center}>
          <Text style={styles.metaText}>{t('common.error')}</Text>
        </View>
      ) : (
        <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: insets.bottom + 32, gap: 16 }}>
          <GlassCard>
            <Text style={styles.itemTitle}>{item.Name}</Text>
            <Text style={styles.metaText}>
              {item.SeriesName ? `${item.SeriesName} · ` : ''}
              {source?.Size ? formatBytes(source.Size) : item.Type}
            </Text>
          </GlassCard>

          {/* Video quality */}
          <View style={styles.group}>
            <Text style={styles.groupLabel}>{t('downloadSheet.quality')}</Text>
            <GlassCard>
              {(
                [
                  { id: 'original', label: t('downloadSheet.original'), sub: t('downloadSheet.originalSub') },
                  { id: '1080p', label: t('downloadSheet.transcode1080') },
                  { id: '720p', label: t('downloadSheet.transcode720') },
                  { id: '480p', label: t('downloadSheet.transcode480') },
                ] as { id: DownloadQualityPreset; label: string; sub?: string }[]
              ).map((opt, idx) => (
                <Pressable
                  key={opt.id}
                  onPress={() => {
                    haptics.tick();
                    setQuality(opt.id);
                  }}
                  style={[styles.optionRow, idx > 0 && styles.rowDivider]}
                >
                  <View style={{ flex: 1 }}>
                    <Text style={styles.optionText}>{opt.label}</Text>
                    {opt.sub ? <Text style={styles.optionSub}>{opt.sub}</Text> : null}
                  </View>
                  {quality === opt.id ? <Symbol name="checkmark.circle.fill" size={20} color={accent} /> : null}
                </Pressable>
              ))}
            </GlassCard>
          </View>

          {/* Episode scope */}
          {isEpisodic ? (
            <View style={styles.group}>
              <Text style={styles.groupLabel}>{t('downloadSheet.scope')}</Text>
              <GlassCard>
                {(
                  [
                    { id: 'single', label: t('downloadSheet.scopeSingle') },
                    { id: 'season', label: t('downloadSheet.scopeSeason') },
                    { id: 'next3', label: t('downloadSheet.scopeNext3') },
                    { id: 'next5', label: t('downloadSheet.scopeNext5') },
                  ] as { id: EpisodeScope; label: string }[]
                ).map((opt, idx) => (
                  <Pressable
                    key={opt.id}
                    onPress={() => {
                      haptics.tick();
                      setScope(opt.id);
                    }}
                    style={[styles.optionRow, idx > 0 && styles.rowDivider]}
                  >
                    <Text style={styles.optionText}>{opt.label}</Text>
                    {scope === opt.id ? <Symbol name="checkmark.circle.fill" size={20} color={accent} /> : null}
                  </Pressable>
                ))}
              </GlassCard>
            </View>
          ) : null}

          {/* Audio track */}
          {audioStreams.length > 0 ? (
            <View style={styles.group}>
              <Text style={styles.groupLabel}>{t('downloadSheet.audioTrack')}</Text>
              <GlassCard>
                {audioStreams.map((stream, idx) => (
                  <Pressable
                    key={stream.Index}
                    onPress={() => {
                      haptics.tick();
                      setAudioIndex(stream.Index);
                    }}
                    style={[styles.optionRow, idx > 0 && styles.rowDivider]}
                  >
                    <Text style={styles.optionText}>
                      {stream.DisplayTitle ?? stream.Title ?? stream.Language ?? `Track ${stream.Index}`}
                    </Text>
                    {audioIndex === stream.Index ? (
                      <Symbol name="checkmark.circle.fill" size={20} color={accent} />
                    ) : null}
                  </Pressable>
                ))}
              </GlassCard>
            </View>
          ) : null}

          {/* Subtitle track */}
          {subtitleStreams.length > 0 ? (
            <View style={styles.group}>
              <Text style={styles.groupLabel}>{t('downloadSheet.subtitleTrack')}</Text>
              <GlassCard>
                <Pressable
                  onPress={() => {
                    haptics.tick();
                    setSubtitleIndex(null);
                  }}
                  style={styles.optionRow}
                >
                  <Text style={styles.optionText}>{t('downloadSheet.subtitlesNone')}</Text>
                  {subtitleIndex === null ? <Symbol name="checkmark.circle.fill" size={20} color={accent} /> : null}
                </Pressable>
                {subtitleStreams.map((stream) => (
                  <Pressable
                    key={stream.Index}
                    onPress={() => {
                      haptics.tick();
                      setSubtitleIndex(stream.Index);
                    }}
                    style={[styles.optionRow, styles.rowDivider]}
                  >
                    <Text style={styles.optionText}>
                      {stream.DisplayTitle ?? stream.Title ?? stream.Language ?? `Subtitle ${stream.Index}`}
                    </Text>
                    {subtitleIndex === stream.Index ? (
                      <Symbol name="checkmark.circle.fill" size={20} color={accent} />
                    ) : null}
                  </Pressable>
                ))}
              </GlassCard>
            </View>
          ) : null}

          <PrimaryButton
            title={starting ? t('common.loading') : t('downloadSheet.startDownload')}
            onPress={handleStart}
            disabled={starting}
          />
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bg },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingBottom: 12,
  },
  headerTitle: { color: colors.text, fontSize: 20, fontWeight: '700' },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: 'rgba(255,255,255,0.1)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  itemTitle: { color: colors.text, fontSize: 17, fontWeight: '700' },
  metaText: { color: colors.textSecondary, fontSize: 13, marginTop: 4 },
  group: { gap: 8 },
  groupLabel: {
    color: colors.textSecondary,
    fontSize: 12,
    fontWeight: '700',
    textTransform: 'uppercase',
    marginLeft: 4,
  },
  optionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 10,
    gap: 10,
  },
  rowDivider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.hairline },
  optionText: { color: colors.text, fontSize: 15, fontWeight: '500', flex: 1 },
  optionSub: { color: colors.textSecondary, fontSize: 12, marginTop: 2 },
  badge: { borderRadius: radius.pill },
});
