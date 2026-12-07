import { NativeTabs } from 'expo-router/native-tabs';
import { useTranslation } from 'react-i18next';
import { JellyfinWebView } from '@/components/JellyfinWebView';
import { OfflineCatalogWebView } from '@/components/OfflineCatalogWebView';
import { useBackdropStyle } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { usePreferences } from '@/lib/preferences';
import { useAccent } from '@/lib/theme';

export default function TabsLayout() {
  const { t } = useTranslation();
  const { accent } = useAccent();
  const backdrop = useBackdropStyle();
  const status = useAuth((s) => s.status);
  const unreachable = useAuth((s) => s.unreachable);
  const navStyle = usePreferences((s) => s.navStyle);

  const downloadsOnly = status === 'offline';

  // Full-screen Jellyfin-only mode (toggleable in Settings): hides the native tab bar.
  if (navStyle === 'jellyfin' && !downloadsOnly) {
    return unreachable ? <OfflineCatalogWebView /> : <JellyfinWebView />;
  }

  return (
    <NativeTabs
      key={downloadsOnly ? 'offline-tabs' : 'liquid-glass-tabs'}
      tintColor={accent}
      minimizeBehavior="onScrollDown"
    >
      <NativeTabs.Trigger contentStyle={backdrop} name="(home)" hidden={downloadsOnly}>
        <NativeTabs.Trigger.Icon sf={{ default: 'house', selected: 'house.fill' }} />
        <NativeTabs.Trigger.Label>{t('tabs.home')}</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger contentStyle={backdrop} name="(downloads)">
        <NativeTabs.Trigger.Icon sf={{ default: 'arrow.down.circle', selected: 'arrow.down.circle.fill' }} />
        <NativeTabs.Trigger.Label>{t('tabs.downloads')}</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger contentStyle={backdrop} name="(settings)">
        <NativeTabs.Trigger.Icon sf={{ default: 'gearshape', selected: 'gearshape.fill' }} />
        <NativeTabs.Trigger.Label>{t('tabs.settings')}</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger
        contentStyle={backdrop}
        name="(search)"
        role="search"
        disableAutomaticSearchActivation
        hidden={downloadsOnly}
      >
        <NativeTabs.Trigger.Label>{t('tabs.search')}</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
    </NativeTabs>
  );
}
