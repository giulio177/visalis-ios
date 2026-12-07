import { useRouter } from 'expo-router';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';
import { useDownloads } from '@/lib/downloads';
import { buildOfflineCatalogHtml, useSkinCache } from '@/lib/skinCache';
import { supportDir } from '@/lib/storage';
import { colors, useAccent } from '@/lib/theme';

export function OfflineCatalogWebView({ title }: { title?: string }) {
  const { t } = useTranslation();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { accent } = useAccent();
  const items = useDownloads((s) => s.items);
  const skinMeta = useSkinCache((s) => s.meta);
  const readBundleCss = useSkinCache((s) => s.readBundleCss);

  const html = useMemo(() => {
    const customCss = readBundleCss();
    return buildOfflineCatalogHtml(items, {
      customCss,
      accent,
      title: title ?? t('downloads.offlineCatalog'),
      emptyTitle: t('downloads.emptyTitle'),
      emptyBody: t('downloads.emptyBody'),
      moviesHeading: 'Movies',
      showsHeading: 'TV Shows',
      bottomInsetPx: insets.bottom + 92,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, skinMeta?.updatedAt, accent, title, insets.bottom, t]);

  const handleMessage = (event: WebViewMessageEvent) => {
    try {
      const msg = JSON.parse(event.nativeEvent.data) as { type?: string; itemId?: string };
      if (msg.type === 'playOffline' && msg.itemId) {
        router.push({ pathname: '/player', params: { itemId: msg.itemId, offline: '1' } });
      }
    } catch {
      // ignore
    }
  };

  return (
    <View style={styles.container}>
      <WebView
        source={{ html, baseUrl: supportDir.uri }}
        style={styles.webview}
        originWhitelist={['*']}
        allowingReadAccessToURL={supportDir.uri}
        onMessage={handleMessage}
        javaScriptEnabled
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  webview: {
    flex: 1,
    backgroundColor: colors.bg,
  },
});
