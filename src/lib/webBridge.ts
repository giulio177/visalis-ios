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
  | { type: 'play'; itemId: string; mediaSourceId?: string; startPositionTicks?: number }
  | { type: 'openDownloads' }
  | { type: 'openSettings' }
  | { type: 'openUrl'; url: string }
  | { type: 'playOffline'; itemId: string }
  | { type: 'routeChanged'; hash: string };

/**
 * Script injected BEFORE jellyfin-web loads.
 * Implements the complete official jellyfin-expo `window.NativeShell` + `AppHost` contract
 * (including `getDefaultLayout`, `getDeviceProfile`, `openUrl`, `updateMediaSession`, `hideMediaSession`,
 * and the `VisalisVideoPlayer` native mediaplayer plugin) so jellyfin-web boots cleanly across all
 * server versions (10.8 through 10.11+).
 */
export function buildPreloadBridgeScript(cfg: WebBridgeConfig): string {
  const credentials = JSON.stringify({
    Servers: [
      {
        ManualAddress: cfg.serverUrl,
        LocalAddress: cfg.serverUrl,
        Id: cfg.serverId,
        UserId: cfg.userId,
        AccessToken: cfg.token,
        DateLastAccessed: Date.now(),
        LastConnectionMode: 2,
      },
    ],
  });

  const useNativePlayer = cfg.playerEngine === 'native';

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

  var appInfo = {
    deviceId: ${JSON.stringify(cfg.deviceId)},
    deviceName: 'Visalis iPhone',
    appName: 'Visalis',
    appVersion: '0.1.1'
  };

  var supportedFeatures = [
    'exit',
    'plugins',
    'clientsettings',
    'externallinks',
    'externalpremium',
    'externallinkdisplay',
    'fullscreenchange',
    'physicalvolumecontrol',
    'remotecontrol',
    'remotevideo',
    'displaylanguage',
    'otherapppromotions',
    'displaymode',
    'subtitleappearancesettings',
    'subtitleburnsettings',
    'filedownload',
    'fileinput',
    'htmlaudioautoplay',
    'htmlvideoautoplay',
    'targetblank',
    'screensaver'
  ];

  var useNativePlayer = ${useNativePlayer ? 'true' : 'false'};

  // Official jellyfin-web mediaplayer plugin bridging Play/Resume directly to our native MPVKit/AVPlayer.
  function VisalisVideoPlayer(deps) {
    this.name = 'VisalisVideoPlayer';
    this.type = 'mediaplayer';
    this.id = 'visalisvideoplayer';
    this.priority = -1;
    this.isLocalPlayer = true;
    this.events = deps && deps.events;
    this.playbackManager = deps && deps.playbackManager;
    this.loading = deps && deps.loading;
    this.item = null;
    this.mediaSource = null;
    this._isPlaying = false;
    this._positionMillis = 0;
  }

  VisalisVideoPlayer.prototype.canPlayMediaType = function(mediaType) {
    return (mediaType || '').toLowerCase() === 'video';
  };

  VisalisVideoPlayer.prototype.canPlayItem = function() {
    return useNativePlayer;
  };

  VisalisVideoPlayer.prototype.canPlayUrl = function() {
    return false;
  };

  VisalisVideoPlayer.prototype.getDeviceProfile = function() {
    return Promise.resolve({
      Name: 'Visalis iOS (MPVKit)',
      MaxStreamingBitrate: 120000000,
      DirectPlayProfiles: [
        { Type: 'Video' }
      ],
      TranscodingProfiles: [
        {
          Container: 'mp4',
          Type: 'Video',
          VideoCodec: 'hevc,h264',
          AudioCodec: 'aac,ac3,eac3',
          Protocol: 'hls'
        }
      ],
      SubtitleProfiles: [
        { Format: 'srt', Method: 'Embed' },
        { Format: 'ass', Method: 'Embed' },
        { Format: 'ssa', Method: 'Embed' },
        { Format: 'pgssub', Method: 'Embed' },
        { Format: 'dvdsub', Method: 'Embed' },
        { Format: 'vtt', Method: 'External' },
        { Format: 'srt', Method: 'External' },
        { Format: 'ass', Method: 'External' }
      ]
    });
  };

  VisalisVideoPlayer.prototype.play = function(options) {
    this.item = options && options.item ? options.item : null;
    this.mediaSource = options && options.mediaSource ? options.mediaSource : null;
    var itemId = (this.item && (this.item.Id || this.item.id)) || extractItemIdFromUrl(window.location.hash);
    if (this.loading && typeof this.loading.hide === 'function') {
      try { this.loading.hide(); } catch (e) {}
    }
    if (itemId) {
      post({
        type: 'play',
        itemId: String(itemId),
        mediaSourceId: this.mediaSource && this.mediaSource.Id ? String(this.mediaSource.Id) : undefined,
        startPositionTicks: options && typeof options.playerStartPositionTicks === 'number' ? options.playerStartPositionTicks : undefined
      });
    }
    if (this.events && typeof this.events.trigger === 'function') {
      try { this.events.trigger(this, 'stopped'); } catch (e) {}
    }
    return Promise.resolve();
  };

  VisalisVideoPlayer.prototype.stop = function() {
    this._isPlaying = false;
    return Promise.resolve();
  };

  VisalisVideoPlayer.prototype.destroy = function() {
    this.item = null;
    this.mediaSource = null;
    this._isPlaying = false;
  };

  VisalisVideoPlayer.prototype.currentItem = function() { return this.item; };
  VisalisVideoPlayer.prototype.currentMediaSource = function() { return this.mediaSource; };
  VisalisVideoPlayer.prototype.currentTime = function() { return this._positionMillis; };
  VisalisVideoPlayer.prototype.duration = function() { return null; };
  VisalisVideoPlayer.prototype.isMuted = function() { return false; };
  VisalisVideoPlayer.prototype.isPlaying = function() { return this._isPlaying; };
  VisalisVideoPlayer.prototype.paused = function() { return !this._isPlaying; };
  VisalisVideoPlayer.prototype.volume = function() { return 100; };
  VisalisVideoPlayer.prototype.playPause = function() {};

  window.VisalisVideoPlayer = function() { return VisalisVideoPlayer; };

  window.NativeShell = {
    AppHost: {
      init: function() {
        return Promise.resolve(appInfo);
      },
      appName: function() { return appInfo.appName; },
      appVersion: function() { return appInfo.appVersion; },
      deviceId: function() { return appInfo.deviceId; },
      deviceName: function() { return appInfo.deviceName; },
      exit: function() {},
      getDefaultLayout: function() { return 'mobile'; },
      getDeviceProfile: function(profileBuilder) {
        if (typeof profileBuilder === 'function') {
          try {
            return profileBuilder({
              audioChannels: 6,
              enableMkvProgressive: true,
              disableHlsVideoAudioCodecs: []
            });
          } catch (e) {}
        }
        return {};
      },
      supports: function(command) {
        return !!(command && supportedFeatures.indexOf(String(command).toLowerCase()) !== -1);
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
    openUrl: function(url) {
      if (url) post({ type: 'openUrl', url: String(url) });
    },
    enableFullscreen: function() {},
    disableFullscreen: function() {},
    updateMediaSession: function() {},
    hideMediaSession: function() {},
    getPlugins: function() {
      return useNativePlayer ? ['VisalisVideoPlayer'] : [];
    }
  };

  window.addEventListener('hashchange', function() {
    post({ type: 'routeChanged', hash: window.location.hash || '' });
  });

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
