import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { GlassCard, PrimaryButton, SecondaryButton } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { useDownloads } from '@/lib/downloads';
import { haptics } from '@/lib/haptics';
import { jellyfin, normalizeServerUrl } from '@/lib/jellyfin';
import { useSkinCache } from '@/lib/skinCache';
import { colors, useAccent } from '@/lib/theme';

export default function LoginScreen() {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const { accent } = useAccent();
  const { signIn, signInWithQuickConnect, enterOfflineMode, deviceId } = useAuth();
  const downloadedCount = useDownloads((s) => s.items.filter((i) => i.status === 'completed').length);

  const [server, setServer] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [qcCode, setQcCode] = useState<string | null>(null);
  const pollTimer = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    return () => {
      if (pollTimer.current) clearInterval(pollTimer.current);
    };
  }, []);

  const syncSkinAfterLogin = () => {
    const auth = useAuth.getState();
    if (auth.serverUrl) {
      useSkinCache.getState().syncFromServer(auth.serverUrl, auth.deviceId, auth.token).catch(() => undefined);
    }
  };

  const handleSignIn = async () => {
    const normalized = normalizeServerUrl(server);
    if (!normalized) {
      setError(t('login.errorInvalidUrl'));
      return;
    }
    setError(null);
    setBusy(true);
    try {
      await signIn(normalized, username.trim(), password);
      haptics.success();
      syncSkinAfterLogin();
    } catch {
      haptics.error();
      setError(t('login.errorFailed'));
    } finally {
      setBusy(false);
    }
  };

  const handleQuickConnect = async () => {
    const normalized = normalizeServerUrl(server);
    if (!normalized) {
      setError(t('login.errorInvalidUrl'));
      return;
    }
    setError(null);
    setBusy(true);
    try {
      const init = await jellyfin.quickConnectInitiate(normalized, deviceId || 'visalis-ios');
      setQcCode(init.Code);
      if (pollTimer.current) clearInterval(pollTimer.current);
      pollTimer.current = setInterval(async () => {
        try {
          const status = await jellyfin.quickConnectConnect(normalized, deviceId || 'visalis-ios', init.Secret);
          if (status.Authenticated) {
            if (pollTimer.current) clearInterval(pollTimer.current);
            pollTimer.current = null;
            await signInWithQuickConnect(normalized, init.Secret);
            haptics.success();
            syncSkinAfterLogin();
          }
        } catch {
          // keep polling until approved or cancelled
        }
      }, 2500);
    } catch {
      haptics.error();
      setError(t('login.errorFailed'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <KeyboardAvoidingView
      style={styles.flex}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView
        contentContainerStyle={[
          styles.container,
          { paddingTop: insets.top + 40, paddingBottom: insets.bottom + 32 },
        ]}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.brand}>
          <Text style={[styles.brandName, { color: accent }]}>Visalis</Text>
          <Text style={styles.title}>{t('login.title')}</Text>
          <Text style={styles.subtitle}>{t('login.subtitle')}</Text>
        </View>

        <GlassCard style={styles.card}>
          <View style={styles.field}>
            <Text style={styles.label}>{t('login.serverUrl')}</Text>
            <TextInput
              value={server}
              onChangeText={setServer}
              placeholder={t('login.serverPlaceholder')}
              placeholderTextColor={colors.textTertiary}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              style={styles.input}
            />
          </View>

          <View style={styles.field}>
            <Text style={styles.label}>{t('login.username')}</Text>
            <TextInput
              value={username}
              onChangeText={setUsername}
              autoCapitalize="none"
              autoCorrect={false}
              style={styles.input}
            />
          </View>

          <View style={styles.field}>
            <Text style={styles.label}>{t('login.password')}</Text>
            <TextInput
              value={password}
              onChangeText={setPassword}
              secureTextEntry
              autoCapitalize="none"
              autoCorrect={false}
              style={styles.input}
            />
          </View>

          {error ? <Text style={styles.error}>{error}</Text> : null}

          {qcCode ? (
            <View style={styles.qcBox}>
              <Text style={styles.qcHint}>{t('login.quickConnectCode')}</Text>
              <Text style={[styles.qcCode, { color: accent }]}>{qcCode}</Text>
              <View style={styles.qcRow}>
                <ActivityIndicator size="small" color={accent} />
                <Text style={styles.qcWaiting}>{t('login.quickConnectWaiting')}</Text>
              </View>
            </View>
          ) : null}

          <PrimaryButton
            title={busy ? t('common.loading') : t('login.signIn')}
            onPress={handleSignIn}
            disabled={busy || !server.trim() || !username.trim()}
            style={{ marginTop: 6 }}
          />
          <SecondaryButton
            title={t('login.quickConnect')}
            onPress={handleQuickConnect}
            style={{ marginTop: 10 }}
          />
        </GlassCard>

        {downloadedCount > 0 ? (
          <SecondaryButton
            title={t('login.openOffline', { count: downloadedCount })}
            onPress={() => {
              haptics.tap();
              enterOfflineMode();
            }}
          />
        ) : null}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  container: { flexGrow: 1, paddingHorizontal: 20, justifyContent: 'center', gap: 20 },
  brand: { gap: 6 },
  brandName: { fontSize: 15, fontWeight: '700', letterSpacing: 1, textTransform: 'uppercase' },
  title: { color: colors.text, fontSize: 30, fontWeight: '700' },
  subtitle: { color: colors.textSecondary, fontSize: 14, lineHeight: 20 },
  card: {},
  field: { marginBottom: 14 },
  label: { color: colors.textSecondary, fontSize: 13, fontWeight: '600', marginBottom: 6 },
  input: {
    backgroundColor: 'rgba(255,255,255,0.07)',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    color: colors.text,
    fontSize: 15,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.glassBorder,
  },
  error: { color: colors.danger, fontSize: 13, marginBottom: 10 },
  qcBox: {
    marginVertical: 10,
    padding: 14,
    borderRadius: 12,
    backgroundColor: 'rgba(255,255,255,0.06)',
    alignItems: 'center',
    gap: 6,
  },
  qcHint: { color: colors.textSecondary, fontSize: 12, textAlign: 'center' },
  qcCode: { fontSize: 28, fontWeight: '800', letterSpacing: 4 },
  qcRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  qcWaiting: { color: colors.textSecondary, fontSize: 12 },
});
