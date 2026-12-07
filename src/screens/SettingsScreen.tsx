import Constants from 'expo-constants';
import { useRouter } from 'expo-router';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Symbol } from '@/components/Symbol';
import { GlassCard, SecondaryButton } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { formatBytes, useDownloads } from '@/lib/downloads';
import { haptics } from '@/lib/haptics';
import { usePreferences, type AppLanguage, type DownloadQualityPreset } from '@/lib/preferences';
import { daysLeft, signatureExpiry } from '@/lib/signing';
import { useSkinCache } from '@/lib/skinCache';
import { ACCENT_PRESETS, colors, radius, useAccent } from '@/lib/theme';
import { checkForUpdate, startUpdate, useUpdates } from '@/lib/updates';

const QUALITIES: DownloadQualityPreset[] = ['original', '1080p', '720p', '480p'];
const LANGUAGES: AppLanguage[] = ['auto', 'it', 'en'];

export function SettingsScreen({ showClose }: { showClose?: boolean }) {
  const { t } = useTranslation();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { accent } = useAccent();

  const { serverUrl, serverName, addresses, user, deviceId, token, unreachable, addAddress, removeAddress, toggleAddressLocal, pickServer, signOut } =
    useAuth();
  const prefs = usePreferences();
  const items = useDownloads((s) => s.items);
  const clearAll = useDownloads((s) => s.clearAll);
  const skinMeta = useSkinCache((s) => s.meta);
  const skinSyncing = useSkinCache((s) => s.syncing);
  const syncSkin = useSkinCache((s) => s.syncFromServer);
  const updates = useUpdates();

  const totalStorage = useMemo(
    () => items.reduce((acc, item) => acc + (item.total_bytes || item.bytes_written || 0), 0),
    [items],
  );

  const sigDate = useMemo(() => signatureExpiry(), []);
  const sigDays = sigDate ? daysLeft(sigDate) : null;

  const extra = (Constants.expoConfig?.extra ?? {}) as { commit?: string | null; variant?: string | null };

  const promptAddAddress = () => {
    Alert.prompt(t('settings.addAddress'), t('settings.addAddressPrompt'), async (value) => {
      if (!value?.trim()) return;
      const res = await addAddress(value.trim());
      if (!res.ok && res.error) Alert.alert(t('common.error'), res.error);
    });
  };

  const handleCheckUpdate = async () => {
    haptics.tap();
    const upd = await checkForUpdate(true);
    if (upd) {
      Alert.alert(t('updates.title'), t('updates.available', { version: upd.version }), [
        { text: t('updates.later'), style: 'cancel' },
        { text: t('updates.update'), onPress: () => startUpdate(upd) },
      ]);
    } else {
      Alert.alert(t('settings.checkUpdates'), t('settings.upToDate'));
    }
  };

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={{
        paddingTop: insets.top + 12,
        paddingHorizontal: 16,
        paddingBottom: insets.bottom + 100,
        gap: 18,
      }}
    >
      <View style={styles.header}>
        <Text style={styles.title}>{t('settings.title')}</Text>
        {showClose ? (
          <Pressable onPress={() => router.back()} style={styles.closeBtn}>
            <Symbol name="xmark" size={16} color={colors.text} />
          </Pressable>
        ) : null}
      </View>

      {/* Server & Multi-Address */}
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>{t('settings.sectionServer')}</Text>
        <GlassCard>
          <View style={styles.rowBetween}>
            <View style={{ flex: 1 }}>
              <Text style={styles.rowTitle}>{user?.Name ?? 'Offline'}</Text>
              <Text style={styles.rowSub} numberOfLines={1}>
                {serverName ?? 'Jellyfin'} · {serverUrl ?? '—'}
              </Text>
            </View>
            <View style={[styles.statusBadge, { backgroundColor: unreachable ? 'rgba(248,113,113,0.18)' : 'rgba(74,222,128,0.18)' }]}>
              <Text style={{ color: unreachable ? colors.danger : colors.success, fontSize: 12, fontWeight: '600' }}>
                {unreachable ? t('common.offline') : t('common.online')}
              </Text>
            </View>
          </View>

          {addresses.length > 0 ? (
            <View style={styles.addressList}>
              {addresses.map((addr) => (
                <View key={addr.url} style={styles.addressRow}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.addressUrl} numberOfLines={1}>
                      {addr.url}
                    </Text>
                    <Pressable onPress={() => toggleAddressLocal(addr.url)}>
                      <Text style={[styles.addressTag, { color: accent }]}>
                        {addr.local ? t('settings.localTag') : t('settings.remoteTag')}
                      </Text>
                    </Pressable>
                  </View>
                  {addresses.length > 1 ? (
                    <Pressable onPress={() => removeAddress(addr.url)} style={styles.smallIconBtn}>
                      <Symbol name="trash" size={15} color={colors.danger} />
                    </Pressable>
                  ) : null}
                </View>
              ))}
            </View>
          ) : null}

          <View style={styles.btnRow}>
            <SecondaryButton title={t('settings.addAddress')} onPress={promptAddAddress} style={{ flex: 1 }} />
            <SecondaryButton
              title={t('settings.testAddresses')}
              onPress={() => {
                haptics.tap();
                pickServer().catch(() => undefined);
              }}
              style={{ flex: 1 }}
            />
          </View>
        </GlassCard>
      </View>

      {/* Interface & Navigation */}
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>{t('settings.sectionInterface')}</Text>
        <GlassCard>
          <View style={styles.switchRow}>
            <View style={{ flex: 1 }}>
              <Text style={styles.rowTitle}>{t('settings.navStyle')}</Text>
              <Text style={styles.rowSub}>{t('settings.navStyleSub')}</Text>
            </View>
            <Switch
              value={prefs.navStyle === 'liquid-glass'}
              onValueChange={(on) => {
                haptics.tick();
                prefs.update({ navStyle: on ? 'liquid-glass' : 'jellyfin' });
              }}
              trackColor={{ true: accent }}
            />
          </View>

          <View style={styles.divider} />

          <Text style={styles.rowTitle}>{t('settings.accent')}</Text>
          <View style={styles.accentRow}>
            {Object.entries(ACCENT_PRESETS).map(([key, val]) => (
              <Pressable
                key={key}
                onPress={() => {
                  haptics.tick();
                  prefs.update({ accent: key });
                }}
                style={[
                  styles.accentDot,
                  { backgroundColor: val.accent },
                  prefs.accent === key && styles.accentDotSelected,
                ]}
              />
            ))}
          </View>

          <View style={styles.divider} />

          <Text style={styles.rowTitle}>{t('settings.language')}</Text>
          <View style={styles.chipRow}>
            {LANGUAGES.map((lang) => {
              const active = prefs.language === lang;
              return (
                <Pressable
                  key={lang}
                  onPress={() => {
                    haptics.tick();
                    prefs.update({ language: lang });
                  }}
                  style={[styles.chip, active && { backgroundColor: accent }]}
                >
                  <Text style={[styles.chipText, active && { color: '#fff' }]}>
                    {lang === 'auto' ? t('settings.languageAuto') : lang.toUpperCase()}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </GlassCard>
      </View>

      {/* Video Player */}
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>{t('settings.sectionPlayer')}</Text>
        <GlassCard>
          <View style={styles.switchRow}>
            <View style={{ flex: 1 }}>
              <Text style={styles.rowTitle}>{t('settings.playerEngine')}</Text>
              <Text style={styles.rowSub}>{t('settings.playerEngineSub')}</Text>
            </View>
            <Switch
              value={prefs.playerEngine === 'native'}
              onValueChange={(on) => {
                haptics.tick();
                prefs.update({ playerEngine: on ? 'native' : 'web' });
              }}
              trackColor={{ true: accent }}
            />
          </View>
        </GlassCard>
      </View>

      {/* Downloads & Storage */}
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>{t('settings.sectionDownloads')}</Text>
        <GlassCard>
          <Text style={styles.rowTitle}>{t('settings.defaultQuality')}</Text>
          <View style={styles.chipRow}>
            {QUALITIES.map((q) => {
              const active = prefs.defaultQuality === q;
              return (
                <Pressable
                  key={q}
                  onPress={() => {
                    haptics.tick();
                    prefs.update({ defaultQuality: q });
                  }}
                  style={[styles.chip, active && { backgroundColor: accent }]}
                >
                  <Text style={[styles.chipText, active && { color: '#fff' }]}>
                    {q === 'original' ? 'Original' : q}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <View style={styles.divider} />

          <View style={styles.switchRow}>
            <Text style={styles.rowTitle}>{t('settings.wifiOnly')}</Text>
            <Switch
              value={prefs.wifiOnlyDownloads}
              onValueChange={(on) => prefs.update({ wifiOnlyDownloads: on })}
              trackColor={{ true: accent }}
            />
          </View>

          <View style={styles.divider} />

          <View style={styles.rowBetween}>
            <Text style={styles.rowTitle}>{t('settings.storageUsed')}</Text>
            <Text style={styles.rowSub}>
              {items.length} · {formatBytes(totalStorage)}
            </Text>
          </View>
          {items.length > 0 ? (
            <SecondaryButton
              title={t('downloads.clearAll')}
              onPress={() =>
                Alert.alert(t('downloads.clearAll'), t('downloads.clearAllConfirm'), [
                  { text: t('common.cancel'), style: 'cancel' },
                  { text: t('common.delete'), style: 'destructive', onPress: clearAll },
                ])
              }
              style={{ marginTop: 12 }}
            />
          ) : null}
        </GlassCard>
      </View>

      {/* Skin CSS Cache */}
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>{t('settings.sectionSkin')}</Text>
        <GlassCard>
          <View style={styles.rowBetween}>
            <View style={{ flex: 1 }}>
              <Text style={styles.rowTitle}>{t('settings.skinStatus')}</Text>
              <Text style={styles.rowSub}>
                {skinMeta
                  ? `${Math.round(skinMeta.bytes / 1024)} KB · ${skinMeta.importCount} @import · ${skinMeta.assetCount} assets`
                  : t('settings.skinNever')}
              </Text>
            </View>
          </View>
          {serverUrl ? (
            <SecondaryButton
              title={skinSyncing ? t('common.loading') : t('settings.skinRefresh')}
              onPress={() => {
                haptics.tap();
                syncSkin(serverUrl, deviceId, token).then(() => Alert.alert(t('settings.skinRefreshed')));
              }}
              style={{ marginTop: 12 }}
            />
          ) : null}
        </GlassCard>
      </View>

      {/* App & SideStore Updates */}
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>{t('settings.sectionApp')}</Text>
        <GlassCard>
          <View style={styles.rowBetween}>
            <Text style={styles.rowTitle}>{t('settings.version')}</Text>
            <Text style={styles.rowSub}>
              {updates.current}
              {extra.commit ? ` (${extra.commit})` : ''}
              {extra.variant ? ` · ${extra.variant}` : ''}
            </Text>
          </View>
          {sigDays !== null ? (
            <>
              <View style={styles.divider} />
              <View style={styles.rowBetween}>
                <Text style={styles.rowTitle}>{t('settings.signature')}</Text>
                <Text style={[styles.rowSub, sigDays <= 1 && { color: colors.warning }]}>
                  {sigDays >= 0 ? t('settings.signatureDays', { days: sigDays }) : t('settings.signatureExpired')}
                </Text>
              </View>
            </>
          ) : null}
          <View style={styles.divider} />
          <View style={styles.switchRow}>
            <Text style={[styles.rowTitle, { flex: 1 }]}>{t('settings.updateShortcuts')}</Text>
            <Switch
              value={updates.useShortcuts}
              onValueChange={(on) => updates.setUseShortcuts(on)}
              trackColor={{ true: accent }}
            />
          </View>
          <SecondaryButton title={t('settings.checkUpdates')} onPress={handleCheckUpdate} style={{ marginTop: 12 }} />
        </GlassCard>
      </View>

      {user ? (
        <SecondaryButton
          title={t('settings.signOut')}
          onPress={() =>
            Alert.alert(t('settings.signOut'), t('settings.signOutConfirm', { server: serverName ?? 'Jellyfin' }), [
              { text: t('common.cancel'), style: 'cancel' },
              { text: t('settings.signOut'), style: 'destructive', onPress: () => signOut() },
            ])
          }
        />
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bg },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  title: { color: colors.text, fontSize: 28, fontWeight: '700' },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: 'rgba(255,255,255,0.1)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  section: { gap: 8 },
  sectionTitle: { color: colors.textSecondary, fontSize: 12, fontWeight: '700', textTransform: 'uppercase', marginLeft: 4 },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  switchRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  rowTitle: { color: colors.text, fontSize: 15, fontWeight: '600' },
  rowSub: { color: colors.textSecondary, fontSize: 13, marginTop: 2, lineHeight: 18 },
  statusBadge: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: radius.pill },
  addressList: { marginTop: 12, gap: 10 },
  addressRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.hairline,
  },
  addressUrl: { color: colors.text, fontSize: 13, fontWeight: '500' },
  addressTag: { fontSize: 12, fontWeight: '600', marginTop: 2 },
  smallIconBtn: { padding: 6 },
  btnRow: { flexDirection: 'row', gap: 10, marginTop: 14 },
  divider: { height: StyleSheet.hairlineWidth, backgroundColor: colors.hairline, marginVertical: 12 },
  accentRow: { flexDirection: 'row', gap: 12, marginTop: 10, flexWrap: 'wrap' },
  accentDot: { width: 28, height: 28, borderRadius: 14 },
  accentDotSelected: { borderWidth: 3, borderColor: '#ffffff' },
  chipRow: { flexDirection: 'row', gap: 8, marginTop: 10, flexWrap: 'wrap' },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(255,255,255,0.08)',
  },
  chipText: { color: colors.text, fontSize: 13, fontWeight: '600' },
});
