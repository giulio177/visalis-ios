import { useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { JellyfinWebView } from '@/components/JellyfinWebView';
import { GlassCard } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { formatBytes, useDownloads } from '@/lib/downloads';
import { colors } from '@/lib/theme';

export default function SearchTabScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const unreachable = useAuth((s) => s.unreachable);
  const items = useDownloads((s) => s.items);
  const [query, setQuery] = useState('');

  const filtered = useMemo(() => {
    const completed = items.filter((i) => i.status === 'completed');
    const q = query.trim().toLowerCase();
    if (!q) return completed;
    return completed.filter(
      (i) =>
        i.title.toLowerCase().includes(q) ||
        (i.series_name && i.series_name.toLowerCase().includes(q)),
    );
  }, [items, query]);

  // Online: loads jellyfin-web search directly so Jellyfin Enhanced / Seerr search works natively.
  if (!unreachable) {
    return <JellyfinWebView initialHash="#!/search.html" />;
  }

  return (
    <View style={[styles.container, { paddingTop: insets.top + 12 }]}>
      <Text style={styles.title}>{t('tabs.search')}</Text>
      <Text style={styles.subtitle}>{t('search.offlineBanner')}</Text>
      <TextInput
        value={query}
        onChangeText={setQuery}
        placeholder={t('search.placeholder')}
        placeholderTextColor={colors.textTertiary}
        style={styles.input}
        clearButtonMode="while-editing"
      />
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: insets.bottom + 96, gap: 10 }}>
        {filtered.length === 0 ? (
          <GlassCard>
            <Text style={styles.emptyText}>
              {query.trim() ? t('search.noResults', { query: query.trim() }) : t('downloads.emptyTitle')}
            </Text>
          </GlassCard>
        ) : (
          filtered.map((item) => (
            <Pressable
              key={item.id}
              onPress={() => router.push({ pathname: '/player', params: { itemId: item.id, offline: '1' } })}
            >
              <GlassCard>
                <Text style={styles.itemTitle} numberOfLines={1}>
                  {item.series_name ? `${item.series_name} · ${item.title}` : item.title}
                </Text>
                <Text style={styles.itemMeta}>
                  {item.quality_label} · {formatBytes(item.total_bytes || item.bytes_written)}
                </Text>
              </GlassCard>
            </Pressable>
          ))
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bg },
  title: { color: colors.text, fontSize: 28, fontWeight: '700', paddingHorizontal: 16 },
  subtitle: { color: colors.textSecondary, fontSize: 13, paddingHorizontal: 16, marginTop: 4, marginBottom: 12 },
  input: {
    marginHorizontal: 16,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 14,
    backgroundColor: 'rgba(255,255,255,0.08)',
    color: colors.text,
    fontSize: 15,
  },
  emptyText: { color: colors.textSecondary, fontSize: 14 },
  itemTitle: { color: colors.text, fontSize: 15, fontWeight: '600' },
  itemMeta: { color: colors.textSecondary, fontSize: 12, marginTop: 4 },
});
