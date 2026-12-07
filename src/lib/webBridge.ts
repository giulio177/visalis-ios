import type { NavStyle, PlayerEngine } from './preferences';

export type WebBridgeConfig = {
  serverUrl: string;
  serverId: string;
  userId: string;
  token: string;
  deviceId: string;
  navStyle: NavStyle;
  playerEngine: PlayerEngine;
  bottomInsetPx: number;
};

export type WebBridgeMessage =
  | { type: 'download'; itemId: string }
  | { type: 'play'; itemId: string; startPositionTicks?: number }
  | { type: 'openDownloads' }
  | { type: 'openSettings' }
  | { type: 'playOffline'; itemId: string }
  | { type: 'routeChanged'; hash: string };

/**
 * Script injected BEFORE jellyfin-web loads.
 * 1. Seeds `jellyfin_credentials` in localStorage so the user never logs in twice.
 * 2. Exposes `window.NativeShell` so jellyfin-web shows native Download actions and calls our hooks.
 * 3. Injects minimal CSS adjustments for Apple Liquid Glass bottom clearance (or discrete buttons in Jellyfin-only mode).
 */
export function buildPreloadBridgeScript(cfg: WebBridgeConfig): string {
  const credentials = JSON.stringify({
    Servers: [
      {
        ManualAddress: cfg.serverUrl,
        Id: cfg.serverId,
        UserId: cfg.userId,
        AccessToken: cfg.token,
        DateLastAccessed: Date.now(),
      },
    ],
  });

  return `
(function() {
  try {
    if (!window.localStorage.getItem('jellyfin_credentials') || window.localStorage.getItem('visalis_last_token') !== ${JSON.stringify(cfg.token)}) {
      window.localStorage.setItem('jellyfin_credentials', ${JSON.stringify(credentials)});
      window.localStorage.setItem('visalis_last_token', ${JSON.stringify(cfg.token)});
    }
  } catch (e) {}

  function post(msg) {
    try {
      if (window.ReactNativeWebView) {
        window.ReactNativeWebView.postMessage(JSON.stringify(msg));
      }
    } catch (e) {}
  }

  function extractItemIdFromUrl(url) {
    if (!url) return null;
    var m = /\\/Items\\/([a-f0-9-]{8,})/i.exec(url) || /[?&]id=([a-f0-9-]{8,})/i.exec(url);
    return m ? m[1] : null;
  }

  var useNativePlayer = ${cfg.playerEngine === 'native' ? 'true' : 'false'};

  window.NativeShell = {
    AppHost: {
      init: function() {
        return Promise.resolve({
          deviceId: ${JSON.stringify(cfg.deviceId)},
          deviceName: 'Visalis iPhone',
          appName: 'Visalis',
          appVersion: '0.1.0'
        });
      },
      appName: function() { return 'Visalis'; },
      appVersion: function() { return '0.1.0'; },
      deviceId: function() { return ${JSON.stringify(cfg.deviceId)}; },
      deviceName: function() { return 'Visalis iPhone'; },
      supports: function(feature) {
        var supported = [
          'filedownload',
          'clientsettings',
          'externallinks',
          'htmlaudioautoplay',
          'htmlvideoautoplay',
          'displaylanguage',
          'targetblank',
          'screensaver'
        ];
        return supported.indexOf(feature) !== -1;
      },
      moreIcon: 'dots-vert'
    },
    downloadFile: function(item) {
      var id = (item && (item.itemId || item.Id || item.id)) || extractItemIdFromUrl(item && item.url) || extractItemIdFromUrl(window.location.hash);
      if (id) {
        post({ type: 'download', itemId: String(id) });
      }
    },
    openClientSettings: function() {
      post({ type: 'openSettings' });
    },
    enableFullscreen: function() {},
    disableFullscreen: function() {},
    getPlugins: function() {
      return [];
    }
  };

  // Observe hash changes for navigation state.
  window.addEventListener('hashchange', function() {
    post({ type: 'routeChanged', hash: window.location.hash || '' });
  });

  // Intercept direct Play button clicks on detail/card views when native Apple-style player is active.
  if (useNativePlayer) {
    document.addEventListener('click', function(ev) {
      var target = ev.target && ev.target.closest ? ev.target.closest('[data-action="play"], [data-action="resume"], .btnPlay, .btnResume') : null;
      if (!target) return;
      var holder = target.closest('[data-id]');
      var itemId = (holder && holder.getAttribute('data-id')) || extractItemIdFromUrl(window.location.hash);
      if (!itemId) return;
      ev.preventDefault();
      ev.stopPropagation();
      post({ type: 'play', itemId: itemId });
    }, true);
  }

  // Inject minimal layout CSS once DOM is ready.
  function injectStyle() {
    if (document.getElementById('visalis-shell-css')) return;
    var style = document.createElement('style');
    style.id = 'visalis-shell-css';
    var isGlass = ${cfg.navStyle === 'liquid-glass' ? 'true' : 'false'};
    var bottomPad = isGlass ? ${Math.max(88, cfg.bottomInsetPx)} : 16;
    style.textContent =
      'body { padding-bottom: ' + bottomPad + 'px !important; }' +
      '.mainAnimatedPages, .page { padding-bottom: ' + bottomPad + 'px !important; }' +
      '.visalis-floating-bar { position: fixed; right: 14px; bottom: max(18px, env(safe-area-inset-bottom)); z-index: 9999; display: flex; gap: 8px; }' +
      '.visalis-pill-btn { border: 1px solid rgba(255,255,255,0.16); background: rgba(16,16,24,0.82); color: #f5f5f7; border-radius: 999px; padding: 8px 13px; font-size: 13px; font-weight: 600; backdrop-filter: blur(18px); -webkit-backdrop-filter: blur(18px); }';
    (document.head || document.documentElement).appendChild(style);

    if (!isGlass && !document.getElementById('visalis-floating-bar')) {
      var bar = document.createElement('div');
      bar.id = 'visalis-floating-bar';
      bar.className = 'visalis-floating-bar';
      var dlBtn = document.createElement('button');
      dlBtn.className = 'visalis-pill-btn';
      dlBtn.textContent = 'Downloads';
      dlBtn.onclick = function() { post({ type: 'openDownloads' }); };
      var setBtn = document.createElement('button');
      setBtn.className = 'visalis-pill-btn';
      setBtn.textContent = 'Settings';
      setBtn.onclick = function() { post({ type: 'openSettings' }); };
      bar.appendChild(dlBtn);
      bar.appendChild(setBtn);
      (document.body || document.documentElement).appendChild(bar);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', injectStyle);
  } else {
    injectStyle();
  }
})();
true;
`;
}
