import { useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { ActivityIndicator, Linking, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';
import { useAuth } from '@/lib/auth';
import { usePreferences } from '@/lib/preferences';
import { colors, useAccent } from '@/lib/theme';
import { buildPreloadBridgeScript, type WebBridgeMessage } from '@/lib/webBridge';

type Props = {
  /** Optional Jellyfin hash route, e.g. `#/search.html`. Omit for Home so Jellyfin routes cleanly on all versions. */
  initialHash?: string;
};

export function JellyfinWebView({ initialHash = '' }: Props) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { accent } = useAccent();
  const { serverUrl, serverId, user, token, deviceId } = useAuth();
  const navStyle = usePreferences((s) => s.navStyle);
  const playerEngine = usePreferences((s) => s.playerEngine);
  const [loading, setLoading] = useState(true);

  const uri = useMemo(() => {
    if (!serverUrl) return '';
    return `${serverUrl}/web/index.html${initialHash}`;
  }, [serverUrl, initialHash]);

  const preloadScript = useMemo(() => {
    if (!serverUrl || !token || !user) return '';
    return buildPreloadBridgeScript({
      serverUrl,
      serverId: serverId ?? 'visalis',
      userId: user.Id,
      token,
      deviceId,
      navStyle,
      playerEngine,
      bottomInsetPx: insets.bottom + 84,
    });
  }, [serverUrl, serverId, user, token, deviceId, navStyle, playerEngine, insets.bottom]);

  const handleMessage = (event: WebViewMessageEvent) => {
    try {
      const msg = JSON.parse(event.nativeEvent.data) as WebBridgeMessage;
      if (msg.type === 'download' && msg.itemId) {
        router.push({ pathname: '/download-sheet', params: { itemId: msg.itemId } });
      } else if (msg.type === 'play' && msg.itemId) {
        router.push({
          pathname: '/player',
          params: {
            itemId: msg.itemId,
            ...(msg.startPositionTicks !== undefined ? { startTicks: String(msg.startPositionTicks) } : {}),
          },
        });
      } else if (msg.type === 'openDownloads') {
        router.push('/downloads-modal');
      } else if (msg.type === 'openSettings') {
        router.push('/settings-modal');
      } else if (msg.type === 'openUrl' && msg.url) {
        Linking.openURL(msg.url).catch(() => undefined);
      }
    } catch {
      // Ignore unrelated postMessage payloads from jellyfin-web or plugins.
    }
  };

  if (!uri) return <View style={styles.container} />;

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      <WebView
        key={`${serverUrl}-${navStyle}-${playerEngine}-${initialHash}`}
        source={{ uri }}
        style={styles.webview}
        injectedJavaScriptBeforeContentLoaded={preloadScript}
        onMessage={handleMessage}
        onLoadEnd={() => setLoading(false)}
        onError={() => {
          setLoading(false);
          useAuth.getState().pickServer().catch(() => undefined);
        }}
        allowsInlineMediaPlayback
        allowsFullscreenVideo
        allowsBackForwardNavigationGestures
        mediaPlaybackRequiresUserAction={false}
        sharedCookiesEnabled
        domStorageEnabled
        javaScriptEnabled
        originWhitelist={['*']}
        contentInsetAdjustmentBehavior="never"
      />
      {loading ? (
        <View pointerEvents="none" style={styles.loader}>
          <ActivityIndicator size="small" color={accent} />
        </View>
      ) : null}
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
  loader: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
