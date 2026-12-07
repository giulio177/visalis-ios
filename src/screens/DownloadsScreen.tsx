import { Image } from 'expo-image';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { OfflineCatalogWebView } from '@/components/OfflineCatalogWebView';
import { Symbol } from '@/components/Symbol';
import { GlassCard, SecondaryButton } from '@/components/ui';
import { formatBytes, useDownloads } from '@/lib/downloads';
import { haptics } from '@/lib/haptics';
import { artworkFile, type DownloadedItemRow } from '@/lib/storage';
import { colors, radius, useAccent } from '@/lib/theme';

export function DownloadsScreen({ showClose }: { showClose?: boolean }) {
  const { t } = useTranslation();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { accent } = useAccent();
  const items = useDownloads((s) => s.items);
  const liveStats = useDownloads((s) => s.liveStats);
  const pendingSyncCount = useDownloads((s) => s.pendingSyncCount);
  const pauseItem = useDownloads((s) => s.pauseItem);
  const resumeItem = useDownloads((s) => s.resumeItem);
  const removeItem = useDownloads((s) => s.removeItem);
  const syncPendingProgress = useDownloads((s) => s.syncPendingProgress);

  const [viewMode, setViewMode] = useState<'skin' | 'native'>('skin');

  const activeItems = items.filter((i) => i.status !== 'completed');
  const completedItems = items.filter((i) => i.status === 'completed');

  const confirmDelete = (item: DownloadedItemRow) => {
    Alert.alert(t('downloads.deleteConfirmTitle'), t('downloads.deleteConfirmBody', { title: item.title }), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('common.delete'),
        style: 'destructive',
        onPress: () => {
          haptics.tap();
          removeItem(item.id);
        },
      },
    ]);
  };

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      <View style={styles.header}>
        <Text style={styles.title}>{t('downloads.title')}</Text>
        <View style={styles.headerRight}>
          <Pressable
            onPress={() => {
              haptics.tick();
              setViewMode((m) => (m === 'skin' ? 'native' : 'skin'));
            }}
            style={styles.modePill}
          >
            <Symbol name={viewMode === 'skin' ? 'list.bullet' : 'paintbrush'} size={15} color={accent} />
            <Text style={[styles.modePillText, { color: accent }]}>
              {viewMode === 'skin' ? t('downloads.nativeView') : t('downloads.skinView')}
            </Text>
          </Pressable>
          {showClose ? (
            <Pressable onPress={() => router.back()} style={styles.closeBtn}>
              <Symbol name="xmark" size={16} color={colors.text} />
            </Pressable>
          ) : null}
        </View>
      </View>

      {pendingSyncCount > 0 ? (
        <View style={styles.syncBanner}>
          <Text style={styles.syncText}>{t('downloads.pendingSync', { count: pendingSyncCount })}</Text>
          <Pressable
            onPress={() => {
              haptics.tap();
              syncPendingProgress().catch(() => undefined);
            }}
          >
            <Text style={[styles.syncAction, { color: accent }]}>{t('downloads.syncNow')}</Text>
          </Pressable>
        </View>
      ) : null}

      {activeItems.length > 0 ? (
        <View style={styles.queueWrap}>
          <Text style={styles.sectionLabel}>{t('downloads.activeQueue')}</Text>
          {activeItems.map((item) => {
            const live = liveStats[item.id];
            const written = live?.bytesWritten ?? item.bytes_written;
            const total = live?.totalBytes || item.total_bytes;
            const speed = live?.speedBytesPerSec ?? 0;
            const pct = total > 0 ? Math.min(100, Math.round((written / total) * 100)) : 0;
            const isPaused = item.status === 'paused' || item.status === 'failed';

            return (
              <GlassCard key={item.id} style={styles.queueCard}>
                <View style={styles.queueTop}>
                  <View style={styles.queueInfo}>
                    <Text style={styles.itemTitle} numberOfLines={1}>
                      {item.series_name ? `${item.series_name} · ${item.title}` : item.title}
                    </Text>
                    <Text style={styles.itemMeta} numberOfLines={1}>
                      {item.status === 'failed'
                        ? `${t('downloads.failed')}: ${item.error_message ?? ''}`
                        : `${pct}% · ${formatBytes(written)}${total > 0 ? ` / ${formatBytes(total)}` : ''}${speed > 0 ? ` · ${formatBytes(speed)}/s` : ''}`}
                    </Text>
                  </View>
                  <View style={styles.queueActions}>
                    <Pressable
                      onPress={() => {
                        haptics.tap();
                        if (isPaused) resumeItem(item.id).catch(() => undefined);
                        else pauseItem(item.id);
                      }}
                      style={styles.iconAction}
                    >
                      <Symbol name={isPaused ? 'play.fill' : 'pause.fill'} size={16} color={accent} />
                    </Pressable>
                    <Pressable onPress={() => confirmDelete(item)} style={styles.iconAction}>
                      <Symbol name="trash" size={16} color={colors.danger} />
                    </Pressable>
                  </View>
                </View>
                <View style={styles.progressTrack}>
                  <View style={[styles.progressFill, { width: `${pct}%`, backgroundColor: accent }]} />
                </View>
              </GlassCard>
            );
          })}
        </View>
      ) : null}

      {viewMode === 'skin' ? (
        <View style={styles.flex}>
          <OfflineCatalogWebView title={t('downloads.offlineCatalog')} />
        </View>
      ) : (
        <ScrollView
          style={styles.flex}
          contentContainerStyle={{ padding: 16, paddingBottom: insets.bottom + 96, gap: 12 }}
        >
          {completedItems.length === 0 ? (
            <GlassCard>
              <Text style={styles.emptyTitle}>{t('downloads.emptyTitle')}</Text>
              <Text style={styles.emptyBody}>{t('downloads.emptyBody')}</Text>
            </GlassCard>
          ) : (
            completedItems.map((item) => {
              const poster = item.poster_file ? artworkFile(item.poster_file) : null;
              return (
                <Pressable
                  key={item.id}
                  onPress={() => router.push({ pathname: '/player', params: { itemId: item.id, offline: '1' } })}
                  onLongPress={() => confirmDelete(item)}
                >
                  <GlassCard>
                    <View style={styles.nativeRow}>
                      {poster?.exists ? (
                        <Image source={{ uri: poster.uri }} style={styles.poster} contentFit="cover" />
                      ) : (
                        <View style={[styles.poster, styles.posterFallback]}>
                          <Symbol name="film" size={20} color={colors.textTertiary} />
                        </View>
                      )}
                      <View style={styles.nativeRowText}>
                        <Text style={styles.itemTitle} numberOfLines={1}>
                          {item.title}
                        </Text>
                        <Text style={styles.itemMeta} numberOfLines={1}>
                          {item.series_name
                            ? `${item.series_name} · S${String(item.season_number ?? 1).padStart(2, '0')}E${String(item.episode_number ?? 0).padStart(2, '0')}`
                            : `${item.year ?? ''} · ${item.quality_label}`}
                        </Text>
                        <Text style={styles.itemSubMeta}>{formatBytes(item.total_bytes || item.bytes_written)}</Text>
                      </View>
                      <SecondaryButton title="" onPress={() => confirmDelete(item)} style={styles.smallDeleteBtn} />
                    </View>
                  </GlassCard>
                </Pressable>
              );
            })
          )}
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bg },
  flex: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  title: { color: colors.text, fontSize: 28, fontWeight: '700' },
  headerRight: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  modePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(255,255,255,0.08)',
  },
  modePillText: { fontSize: 13, fontWeight: '600' },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: 'rgba(255,255,255,0.1)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  syncBanner: {
    marginHorizontal: 16,
    marginBottom: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 12,
    backgroundColor: 'rgba(255,255,255,0.06)',
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  syncText: { color: colors.textSecondary, fontSize: 13, flex: 1 },
  syncAction: { fontSize: 13, fontWeight: '600', marginLeft: 10 },
  queueWrap: { paddingHorizontal: 16, gap: 10, marginBottom: 10 },
  sectionLabel: { color: colors.textSecondary, fontSize: 13, fontWeight: '600', textTransform: 'uppercase' },
  queueCard: {},
  queueTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  queueInfo: { flex: 1 },
  queueActions: { flexDirection: 'row', gap: 8 },
  iconAction: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: 'rgba(255,255,255,0.08)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  progressTrack: {
    marginTop: 10,
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(255,255,255,0.1)',
    overflow: 'hidden',
  },
  progressFill: { height: '100%', borderRadius: 2 },
  nativeRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  poster: { width: 52, height: 78, borderRadius: radius.poster, backgroundColor: 'rgba(255,255,255,0.08)' },
  posterFallback: { alignItems: 'center', justifyContent: 'center' },
  nativeRowText: { flex: 1, gap: 3 },
  itemTitle: { color: colors.text, fontSize: 15, fontWeight: '600' },
  itemMeta: { color: colors.textSecondary, fontSize: 13 },
  itemSubMeta: { color: colors.textTertiary, fontSize: 12 },
  emptyTitle: { color: colors.text, fontSize: 17, fontWeight: '600', marginBottom: 4 },
  emptyBody: { color: colors.textSecondary, fontSize: 14, lineHeight: 20 },
  smallDeleteBtn: { display: 'none' },
});
