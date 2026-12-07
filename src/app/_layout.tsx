import '@/lib/i18n';
import { DarkTheme, Stack, ThemeProvider, type Theme } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { AppState, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { Backdrop } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { initDownloadListeners, useDownloads } from '@/lib/downloads';
import { usePreferences } from '@/lib/preferences';
import { useSkinCache } from '@/lib/skinCache';
import { colors } from '@/lib/theme';
import { onAppActive } from '@/lib/updates';

SplashScreen.preventAutoHideAsync().catch(() => undefined);

const theme: Theme = {
  ...DarkTheme,
  colors: { ...DarkTheme.colors, background: 'transparent', card: colors.bg },
};

function bootstrapSession() {
  useAuth
    .getState()
    .load()
    .then(() => {
      const { status, serverUrl, deviceId, token, unreachable } = useAuth.getState();
      if (status === 'signedIn' && serverUrl && !unreachable) {
        useSkinCache.getState().syncFromServer(serverUrl, deviceId, token).catch(() => undefined);
        useDownloads.getState().syncPendingProgress().catch(() => undefined);
      }
    })
    .catch((error) => {
      console.error('[startup] session', error);
      useAuth.setState({ status: 'signedOut' });
    });
}

export default function RootLayout() {
  const status = useAuth((s) => s.status);

  useEffect(() => {
    usePreferences.getState().load();
    useSkinCache.getState().loadMeta();
    initDownloadListeners();
    try {
      useDownloads.getState().refresh();
    } catch (error) {
      console.error('[startup] downloads', error);
    }
    bootstrapSession();
    onAppActive().catch(() => undefined);

    const timer = setTimeout(() => SplashScreen.hideAsync().catch(() => undefined), 5000);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (status !== 'loading' && status !== 'locked') {
      SplashScreen.hideAsync().catch(() => undefined);
    }
  }, [status]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (nextState) => {
      if (nextState !== 'active') return;
      useDownloads.getState().refresh();
      onAppActive().catch(() => undefined);
      const auth = useAuth.getState();
      if (auth.status === 'locked') {
        bootstrapSession();
      } else if (auth.status === 'signedIn') {
        auth.verify().then((ok) => {
          if (!ok) return;
          const cur = useAuth.getState();
          if (cur.serverUrl) {
            useSkinCache.getState().syncFromServer(cur.serverUrl, cur.deviceId, cur.token).catch(() => undefined);
            useDownloads.getState().syncPendingProgress().catch(() => undefined);
          }
        });
      }
    });
    return () => sub.remove();
  }, []);

  if (status === 'loading' || status === 'locked') {
    return <View style={{ flex: 1, backgroundColor: colors.bg }} />;
  }

  return (
    <ThemeProvider value={theme}>
      <GestureHandlerRootView style={{ flex: 1, backgroundColor: colors.bg }}>
        <StatusBar style="light" />
        <Backdrop />
        <Stack
          screenOptions={{
            headerShown: false,
            contentStyle: { backgroundColor: 'transparent' },
          }}
        >
          <Stack.Protected guard={status === 'signedIn' || status === 'offline'}>
            <Stack.Screen name="(tabs)" />
            <Stack.Screen
              name="player"
              options={{
                presentation: 'fullScreenModal',
                animation: 'fade',
                contentStyle: { backgroundColor: '#000000' },
              }}
            />
            <Stack.Screen
              name="download-sheet"
              options={{
                presentation: 'modal',
                contentStyle: { backgroundColor: colors.bg },
              }}
            />
            <Stack.Screen
              name="downloads-modal"
              options={{
                presentation: 'modal',
                contentStyle: { backgroundColor: colors.bg },
              }}
            />
            <Stack.Screen
              name="settings-modal"
              options={{
                presentation: 'modal',
                contentStyle: { backgroundColor: colors.bg },
              }}
            />
          </Stack.Protected>
          <Stack.Protected guard={status === 'signedOut'}>
            <Stack.Screen name="login" options={{ animation: 'fade' }} />
          </Stack.Protected>
        </Stack>
      </GestureHandlerRootView>
    </ThemeProvider>
  );
}
