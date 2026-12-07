import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { JellyfinWebView } from '@/components/JellyfinWebView';
import { OfflineCatalogWebView } from '@/components/OfflineCatalogWebView';
import { useAuth } from '@/lib/auth';
import { colors, useAccent } from '@/lib/theme';

export default function HomeTabScreen() {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const { accent } = useAccent();
  const unreachable = useAuth((s) => s.unreachable);
  const pickServer = useAuth((s) => s.pickServer);

  if (unreachable) {
    return (
      <View style={[styles.container, { paddingTop: insets.top }]}>
        <View style={styles.banner}>
          <View style={{ flex: 1 }}>
            <Text style={styles.bannerTitle}>{t('home.unreachableTitle')}</Text>
            <Text style={styles.bannerBody}>{t('home.unreachableBody')}</Text>
          </View>
          <Pressable onPress={() => pickServer().catch(() => undefined)} style={styles.retryBtn}>
            <Text style={[styles.retryText, { color: accent }]}>{t('common.retry')}</Text>
          </Pressable>
        </View>
        <OfflineCatalogWebView />
      </View>
    );
  }

  return <JellyfinWebView initialHash="#!/home.html" />;
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bg },
  banner: {
    margin: 12,
    padding: 12,
    borderRadius: 14,
    backgroundColor: 'rgba(255,255,255,0.06)',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  bannerTitle: { color: colors.text, fontSize: 14, fontWeight: '700' },
  bannerBody: { color: colors.textSecondary, fontSize: 12, marginTop: 2 },
  retryBtn: { paddingHorizontal: 10, paddingVertical: 6 },
  retryText: { fontSize: 13, fontWeight: '700' },
});
