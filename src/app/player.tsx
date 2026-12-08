import { BlurView } from 'expo-blur';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { LinearGradient } from 'expo-linear-gradient';
import { useLocalSearchParams, useRouter } from 'expo-router';
import * as ScreenOrientation from 'expo-screen-orientation';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ActivityIndicator,
  ActionSheetIOS,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { runOnJS } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { formatPlayerTime, PlayerScrubber } from '@/components/PlayerScrubber';
import { Symbol } from '@/components/Symbol';
import { useAuth } from '@/lib/auth';
import { useDownloads } from '@/lib/downloads';
import { haptics } from '@/lib/haptics';
import {
  buildAuthHeader,
  jellyfin,
  TICKS_PER_SECOND,
  type JellyfinChapter,
  type JellyfinMediaSegment,
} from '@/lib/jellyfin';
import { documentFile, subtitleFile } from '@/lib/storage';
import { radius, useAccent } from '@/lib/theme';
import {
  VisalisDeviceControls,
  VisalisPlayerModule,
  VisalisPlayerView,
  VisalisRoutePickerView,
  type ExternalSubtitleInput,
  type PlayerBackendEngine,
  type PlayerTrackOption,
  type VisalisPlayerViewRef,
} from '../../modules/visalis-native';

const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];

// Ephemeral gesture session state for the active fullscreen player modal (avoids reading React refs in gesture memo).
const gestureSession: {
  toastTimer: ReturnType<typeof setTimeout> | null;
  rippleTimer: ReturnType<typeof setTimeout> | null;
  rippleSide: 'left' | 'right' | null;
  rippleDelta: number;
  startValue: number;
  side: 'left' | 'right' | null;
  savedRate: number;
  position: number;
  duration: number;
} = {
  toastTimer: null,
  rippleTimer: null,
  rippleSide: null,
  rippleDelta: 0,
  startValue: 0.5,
  side: null,
  savedRate: 1,
  position: 0,
  duration: 0,
};

type NextEpisodeInfo = {
  id: string;
  title: string;
  label: string;
  offline: boolean;
};

type HudToast = {
  icon: 'sun.max.fill' | 'speaker.wave.2.fill' | 'aspectratio' | 'gobackward.10' | 'goforward.10';
  label: string;
  progress?: number;
};

export default function PlayerScreen() {
  const { itemId: initialItemId, offline, startTicks } = useLocalSearchParams<{
    itemId: string;
    offline?: string;
    startTicks?: string;
  }>();
  const { t } = useTranslation();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();
  const { accent } = useAccent();
  const { serverUrl, deviceId, token, user } = useAuth();
  const downloads = useDownloads((s) => s.items);
  const recordLocalProgress = useDownloads((s) => s.recordLocalProgress);

  const [overrideItemId, setOverrideItemId] = useState<string | null>(null);
  const activeItemId = overrideItemId ?? initialItemId ?? '';
  const playerRef = useRef<VisalisPlayerViewRef>(null);

  const [title, setTitle] = useState('');
  const [subtitle, setSubtitle] = useState('');
  const [mediaSourceId, setMediaSourceId] = useState<string | null>(null);
  const [sourceUrl, setSourceUrl] = useState<string | null>(null);
  const [pipUrl, setPipUrl] = useState<string>('');
  const [headers, setHeaders] = useState<Record<string, string>>({});
  const [externalSubs, setExternalSubs] = useState<ExternalSubtitleInput[]>([]);
  const [startPosSec, setStartPosSec] = useState(0);
  const [isLocalFile, setIsLocalFile] = useState(false);

  const supportsMpv = useMemo(() => VisalisPlayerModule?.supportsMpv() ?? false, []);
  const [engine, setEngine] = useState<PlayerBackendEngine>(supportsMpv ? 'mpv' : 'avplayer');
  const [activeEngineLabel, setActiveEngineLabel] = useState<string>(supportsMpv ? 'mpv' : 'avplayer');

  const [paused, setPaused] = useState(false);
  const [rate, setRate] = useState(1);
  const [speedBoosting, setSpeedBoosting] = useState(false);
  const [aspectMode, setAspectMode] = useState<'fit' | 'fill'>('fit');
  const [position, setPosition] = useState(0);
  const [duration, setDuration] = useState(0);
  const [bufferedPosition, setBufferedPosition] = useState(0);
  const [buffering, setBuffering] = useState(true);
  const [isHdr, setIsHdr] = useState(false);
  const [pipPossible, setPipPossible] = useState(true);

  const [controlsVisible, setControlsVisible] = useState(true);
  const [controlsLocked, setControlsLocked] = useState(false);
  const [showSubPanel, setShowSubPanel] = useState(false);
  const [subScale, setSubScale] = useState(1.0);
  const [subDelay, setSubDelay] = useState(0);

  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [audioTracks, setAudioTracks] = useState<PlayerTrackOption[]>([]);
  const [subtitleTracks, setSubtitleTracks] = useState<PlayerTrackOption[]>([]);
  const [selectedAudioId, setSelectedAudioId] = useState(-1);
  const [selectedSubtitleId, setSelectedSubtitleId] = useState(-1);
  const [chapters, setChapters] = useState<JellyfinChapter[]>([]);
  const [segments, setSegments] = useState<JellyfinMediaSegment[]>([]);
  const [nextEpisode, setNextEpisode] = useState<NextEpisodeInfo | null>(null);
  const [hudToast, setHudToast] = useState<HudToast | null>(null);
  const [seekRipple, setSeekRipple] = useState<{ side: 'left' | 'right'; delta: number } | null>(null);

  const lastReportedRef = useRef(0);
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Allow free landscape/portrait rotation and keep screen awake during playback.
  useEffect(() => {
    ScreenOrientation.unlockAsync().catch(() => undefined);
    activateKeepAwakeAsync('visalis-player').catch(() => undefined);
    return () => {
      deactivateKeepAwake('visalis-player').catch(() => undefined);
      ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP).catch(() => undefined);
    };
  }, []);

  const flashToast = useCallback((toast: HudToast, ms = 1300) => {
    setHudToast(toast);
    if (gestureSession.toastTimer) clearTimeout(gestureSession.toastTimer);
    gestureSession.toastTimer = setTimeout(() => setHudToast(null), ms);
  }, []);

  const scheduleAutoHide = useCallback(() => {
    if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
    if (paused || showSubPanel) return;
    hideTimerRef.current = setTimeout(() => {
      setControlsVisible(false);
    }, 4000);
  }, [paused, showSubPanel]);

  useEffect(() => {
    if (controlsVisible && !paused && !showSubPanel) {
      scheduleAutoHide();
    } else if (hideTimerRef.current) {
      clearTimeout(hideTimerRef.current);
    }
    return () => {
      if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
    };
  }, [controlsVisible, paused, showSubPanel, scheduleAutoHide]);

  // Resolve media source (always prefers downloaded local file if present), external subtitles, chapters, segments & next episode.
  useEffect(() => {
    let active = true;
    async function resolveSource() {
      if (!activeItemId) return;
      setErrorMessage(null);
      setBuffering(true);
      setNextEpisode(null);
      setChapters([]);
      setSegments([]);
      setAudioTracks([]);
      setSubtitleTracks([]);

      const localEntry = downloads.find((d) => d.id === activeItemId && d.status === 'completed');
      if (localEntry) {
        const file = documentFile(localEntry.video_file);
        if (file.exists) {
          if (!active) return;
          setTitle(localEntry.title);
          setSubtitle(
            localEntry.series_name
              ? `${localEntry.series_name} · S${String(localEntry.season_number ?? 1).padStart(2, '0')}E${String(localEntry.episode_number ?? 0).padStart(2, '0')}`
              : localEntry.quality_label,
          );
          setMediaSourceId(localEntry.media_source_id ?? localEntry.id);
          setStartPosSec((localEntry.position_ticks ?? 0) / TICKS_PER_SECOND);
          setIsLocalFile(true);
          setHeaders({});
          setPipUrl(file.uri.endsWith('.mp4') || file.uri.endsWith('.m4v') || file.uri.endsWith('.mov') ? file.uri : '');

          // Attach downloaded sidecar subtitles.
          try {
            const parsedSubs = JSON.parse(localEntry.subtitles_json || '[]') as {
              file: string;
              language: string;
            }[];
            const loadedSubs: ExternalSubtitleInput[] = parsedSubs
              .map((s) => {
                const sf = subtitleFile(s.file);
                return sf.exists ? { url: sf.uri, title: s.language || 'Subtitle', language: s.language || '' } : null;
              })
              .filter((x): x is ExternalSubtitleInput => x !== null);
            setExternalSubs(loadedSubs);
          } catch {
            setExternalSubs([]);
          }

          // Find next downloaded episode in the same series.
          if (localEntry.type === 'Episode' && (localEntry.series_id || localEntry.series_name)) {
            const siblings = downloads
              .filter(
                (d) =>
                  d.status === 'completed' &&
                  d.type === 'Episode' &&
                  ((localEntry.series_id && d.series_id === localEntry.series_id) ||
                    (localEntry.series_name && d.series_name === localEntry.series_name)),
              )
              .sort(
                (a, b) =>
                  (a.season_number ?? 0) - (b.season_number ?? 0) ||
                  (a.episode_number ?? 0) - (b.episode_number ?? 0),
              );
            const idx = siblings.findIndex((s) => s.id === localEntry.id);
            if (idx >= 0 && idx + 1 < siblings.length) {
              const next = siblings[idx + 1];
              setNextEpisode({
                id: next.id,
                title: next.title,
                label: `S${String(next.season_number ?? 1).padStart(2, '0')}E${String(next.episode_number ?? 0).padStart(2, '0')}`,
                offline: true,
              });
            }
          }

          setSourceUrl(file.uri);

          if (serverUrl && token && offline !== '1') {
            jellyfin.mediaSegments(serverUrl, deviceId, token, activeItemId).then((res) => {
              if (active) setSegments(res.Items ?? []);
            });
          }
          return;
        }
      }

      if (!serverUrl || !token || !user) {
        setErrorMessage(t('player.loadError'));
        return;
      }

      try {
        const [item, playback, segs] = await Promise.all([
          jellyfin.item(serverUrl, deviceId, token, user.Id, activeItemId),
          jellyfin.playbackInfo(serverUrl, deviceId, token, user.Id, activeItemId),
          jellyfin.mediaSegments(serverUrl, deviceId, token, activeItemId),
        ]);
        if (!active) return;

        const primary = playback.MediaSources[0] ?? item.MediaSources?.[0];
        const container = primary?.Container?.split(',')[0] || 'mkv';
        const directUrl = jellyfin.directStreamUrl(serverUrl, item.Id, token, primary?.Id, container);
        const hlsUrl = jellyfin.hlsStreamUrl(serverUrl, item.Id, token, deviceId, primary?.Id);

        // Collect external text subtitles from Jellyfin so MPV loads them automatically.
        const extSubs: ExternalSubtitleInput[] = (primary?.MediaStreams ?? [])
          .filter((s) => s.Type === 'Subtitle' && s.IsExternal && s.IsTextSubtitleStream && primary?.Id)
          .map((s) => ({
            url: jellyfin.subtitleUrl(serverUrl, item.Id, primary!.Id, s.Index, token, 'vtt'),
            title: s.DisplayTitle ?? s.Title ?? s.Language ?? `Sub ${s.Index}`,
            language: s.Language ?? '',
          }));

        setTitle(item.Name);
        setSubtitle(
          item.SeriesName
            ? `${item.SeriesName} · S${String(item.ParentIndexNumber ?? 1).padStart(2, '0')}E${String(item.IndexNumber ?? 0).padStart(2, '0')}`
            : item.ProductionYear
              ? String(item.ProductionYear)
              : '',
        );
        setMediaSourceId(primary?.Id ?? item.Id);
        setHeaders({ Authorization: buildAuthHeader(deviceId, token) });
        setExternalSubs(extSubs);
        setChapters(item.Chapters ?? []);
        setSegments(segs.Items ?? []);
        setPipUrl(hlsUrl);
        setIsLocalFile(false);

        const requestedTicks = !overrideItemId && startTicks ? Number(startTicks) : NaN;
        const resolvedStartTicks = Number.isFinite(requestedTicks)
          ? requestedTicks
          : (item.UserData?.PlaybackPositionTicks ?? 0);
        setStartPosSec(resolvedStartTicks / TICKS_PER_SECOND);
        setSourceUrl(directUrl);

        jellyfin.reportStart(serverUrl, deviceId, token, item.Id, primary?.Id ?? item.Id, resolvedStartTicks);

        // Fetch next episode for TV shows.
        if (item.Type === 'Episode' && item.SeriesId) {
          jellyfin
            .seasonEpisodes(serverUrl, deviceId, token, user.Id, item.SeriesId, item.SeasonId)
            .then((eps) => {
              if (!active) return;
              const list = eps.Items ?? [];
              const idx = list.findIndex((e) => e.Id === item.Id);
              if (idx >= 0 && idx + 1 < list.length) {
                const next = list[idx + 1];
                setNextEpisode({
                  id: next.Id,
                  title: next.Name,
                  label: `S${String(next.ParentIndexNumber ?? 1).padStart(2, '0')}E${String(next.IndexNumber ?? 0).padStart(2, '0')}`,
                  offline: false,
                });
              }
            })
            .catch(() => undefined);
        }
      } catch {
        if (active) setErrorMessage(t('player.loadError'));
      }
    }
    resolveSource();
    return () => {
      active = false;
    };
  }, [activeItemId, overrideItemId, startTicks, offline, serverUrl, deviceId, token, user, downloads, t]);

  const flushPlaybackProgress = useCallback(
    (forcePlayed = false) => {
      if (!activeItemId) return;
      const posTicks = Math.round(gestureSession.position * TICKS_PER_SECOND);
      const dur = gestureSession.duration;
      const played = forcePlayed || (dur > 0 && gestureSession.position / dur >= 0.9);
      if (isLocalFile) {
        recordLocalProgress(activeItemId, mediaSourceId, posTicks, played);
      }
      const auth = useAuth.getState();
      if (auth.serverUrl && auth.token && auth.user && !auth.unreachable) {
        if (played) {
          jellyfin
            .markPlayed(auth.serverUrl, auth.deviceId, auth.token, auth.user.Id, activeItemId)
            .catch(() => undefined);
        } else {
          jellyfin.reportStopped(
            auth.serverUrl,
            auth.deviceId,
            auth.token,
            activeItemId,
            mediaSourceId ?? activeItemId,
            posTicks,
          );
        }
      }
    },
    [activeItemId, mediaSourceId, isLocalFile, recordLocalProgress],
  );

  // Report stopped progress when leaving or switching episodes.
  useEffect(() => {
    return () => {
      flushPlaybackProgress(false);
    };
  }, [flushPlaybackProgress]);

  const activeSegment = useMemo(() => {
    const posTicks = position * TICKS_PER_SECOND;
    return segments.find(
      (seg) =>
        (seg.Type === 'Intro' || seg.Type === 'Outro' || seg.Type === 'Recap') &&
        posTicks >= seg.StartTicks &&
        posTicks < seg.EndTicks - TICKS_PER_SECOND,
    );
  }, [segments, position]);

  const showNextEpisodeCard = useMemo(() => {
    if (!nextEpisode || duration <= 0) return false;
    if (activeSegment?.Type === 'Outro') return true;
    return duration - position <= 25 && position > 10;
  }, [nextEpisode, duration, position, activeSegment]);

  const [pendingSeekTarget, setPendingSeekTarget] = useState<{ sec: number; nonce: number } | null>(null);

  useEffect(() => {
    if (!pendingSeekTarget) return;
    playerRef.current?.seekTo(pendingSeekTarget.sec).catch(() => undefined);
  }, [pendingSeekTarget]);

  const seekBy = useCallback((delta: number, showVisual = false) => {
    haptics.tick();
    const target = Math.max(0, Math.min(gestureSession.duration || Infinity, gestureSession.position + delta));
    gestureSession.position = target;
    setPosition(target);
    setPendingSeekTarget({ sec: target, nonce: Date.now() });

    if (showVisual) {
      const side: 'left' | 'right' = delta < 0 ? 'left' : 'right';
      const nextDelta = gestureSession.rippleSide === side ? gestureSession.rippleDelta + delta : delta;
      gestureSession.rippleSide = side;
      gestureSession.rippleDelta = nextDelta;
      setSeekRipple({ side, delta: nextDelta });
      if (gestureSession.rippleTimer) clearTimeout(gestureSession.rippleTimer);
      gestureSession.rippleTimer = setTimeout(() => {
        gestureSession.rippleSide = null;
        gestureSession.rippleDelta = 0;
        setSeekRipple(null);
      }, 700);
    }
  }, []);

  const playNextEpisode = useCallback(() => {
    if (!nextEpisode) return;
    haptics.success();
    flushPlaybackProgress(true);
    setSourceUrl(null);
    setPosition(0);
    setDuration(0);
    setOverrideItemId(nextEpisode.id);
  }, [nextEpisode, flushPlaybackProgress]);

  const toggleAspect = useCallback(() => {
    haptics.tick();
    setAspectMode((prev) => {
      const next = prev === 'fit' ? 'fill' : 'fit';
      flashToast({
        icon: 'aspectratio',
        label: next === 'fill' ? t('player.aspectFill') : t('player.aspectFit'),
      });
      return next;
    });
  }, [flashToast, t]);

  // Gestures: single tap, double tap ±10s, long press 2x, left brightness / right volume swipe, pinch fit/fill.
  const handleSingleTap = useCallback(() => {
    setControlsVisible((v) => !v);
    setShowSubPanel(false);
  }, []);

  const handleDoubleTap = useCallback(
    (x: number) => {
      if (controlsLocked) return;
      if (x < screenWidth * 0.42) seekBy(-10, true);
      else if (x > screenWidth * 0.58) seekBy(10, true);
      else {
        haptics.tap();
        setPaused((p) => !p);
      }
    },
    [controlsLocked, screenWidth, seekBy],
  );

  const handleLongPressStart = useCallback(() => {
    if (controlsLocked || paused) return;
    haptics.tick();
    gestureSession.savedRate = rate;
    setRate(2);
    setSpeedBoosting(true);
  }, [controlsLocked, paused, rate]);

  const handleLongPressEnd = useCallback(() => {
    if (!speedBoosting) return;
    setRate(gestureSession.savedRate);
    setSpeedBoosting(false);
  }, [speedBoosting]);

  const handleVerticalStart = useCallback(
    (x: number) => {
      if (controlsLocked) {
        gestureSession.side = null;
        return;
      }
      if (x < screenWidth * 0.36) {
        gestureSession.side = 'left';
        gestureSession.startValue = VisalisDeviceControls?.getBrightness() ?? 0.5;
      } else if (x > screenWidth * 0.64) {
        gestureSession.side = 'right';
        gestureSession.startValue = VisalisDeviceControls?.getVolume() ?? 0.5;
      } else {
        gestureSession.side = null;
      }
    },
    [controlsLocked, screenWidth],
  );

  const handleVerticalMove = useCallback(
    (translationY: number) => {
      const side = gestureSession.side;
      if (!side) return;
      const sensitivity = Math.max(180, screenHeight * 0.55);
      const next = Math.max(0, Math.min(1, gestureSession.startValue - translationY / sensitivity));
      if (side === 'left') {
        VisalisDeviceControls?.setBrightness(next);
        flashToast({ icon: 'sun.max.fill', label: t('player.brightness'), progress: next }, 900);
      } else {
        VisalisDeviceControls?.setVolume(next);
        flashToast({ icon: 'speaker.wave.2.fill', label: t('player.volume'), progress: next }, 900);
      }
    },
    [screenHeight, flashToast, t],
  );

  const handlePinchScale = useCallback(
    (scale: number) => {
      if (controlsLocked) return;
      if (scale > 1.15 && aspectMode !== 'fill') {
        haptics.tick();
        setAspectMode('fill');
        flashToast({ icon: 'aspectratio', label: t('player.aspectFill') });
      } else if (scale < 0.85 && aspectMode !== 'fit') {
        haptics.tick();
        setAspectMode('fit');
        flashToast({ icon: 'aspectratio', label: t('player.aspectFit') });
      }
    },
    [controlsLocked, aspectMode, flashToast, t],
  );

  const composedGesture = useMemo(() => {
    const doubleTap = Gesture.Tap()
      .numberOfTaps(2)
      .maxDuration(250)
      .onEnd((ev, success) => {
        if (success) runOnJS(handleDoubleTap)(ev.x);
      });

    const singleTap = Gesture.Tap()
      .numberOfTaps(1)
      .onEnd((_ev, success) => {
        if (success) runOnJS(handleSingleTap)();
      });

    const longPress = Gesture.LongPress()
      .minDuration(420)
      .onStart(() => {
        runOnJS(handleLongPressStart)();
      })
      .onFinalize(() => {
        runOnJS(handleLongPressEnd)();
      });

    const verticalPan = Gesture.Pan()
      .activeOffsetY([-18, 18])
      .failOffsetX([-24, 24])
      .onBegin((ev) => {
        runOnJS(handleVerticalStart)(ev.x);
      })
      .onUpdate((ev) => {
        runOnJS(handleVerticalMove)(ev.translationY);
      });

    const pinch = Gesture.Pinch().onEnd((ev) => {
      runOnJS(handlePinchScale)(ev.scale);
    });

    return Gesture.Simultaneous(
      Gesture.Exclusive(doubleTap, singleTap),
      longPress,
      verticalPan,
      pinch,
    );
  }, [
    handleDoubleTap,
    handleSingleTap,
    handleLongPressStart,
    handleLongPressEnd,
    handleVerticalStart,
    handleVerticalMove,
    handlePinchScale,
  ]);

  // Action sheet pickers
  const openAudioPicker = () => {
    if (!audioTracks.length) return;
    haptics.tap();
    const opts = audioTracks.map((tr) => {
      const check = tr.id === selectedAudioId ? '✓ ' : '';
      const codec = tr.codec ? ` · ${tr.codec.toUpperCase()}` : '';
      return `${check}${tr.title}${codec}`;
    });
    ActionSheetIOS.showActionSheetWithOptions(
      {
        title: t('player.audio'),
        options: [...opts, t('common.cancel')],
        cancelButtonIndex: opts.length,
      },
      (idx) => {
        if (idx < audioTracks.length) {
          haptics.tick();
          playerRef.current?.selectAudioTrack(audioTracks[idx].id).catch(() => undefined);
        }
      },
    );
  };

  const openSubtitlePicker = () => {
    haptics.tap();
    const offLabel = `${selectedSubtitleId < 0 ? '✓ ' : ''}${t('player.subtitlesOff')}`;
    const trackLabels = subtitleTracks.map((tr) => `${tr.id === selectedSubtitleId ? '✓ ' : ''}${tr.title}`);
    const extraOptions = activeEngineLabel === 'mpv' ? [t('player.subtitlesSettings')] : [];
    const options = [offLabel, ...trackLabels, ...extraOptions, t('common.cancel')];

    ActionSheetIOS.showActionSheetWithOptions(
      {
        title: t('player.subtitles'),
        options,
        cancelButtonIndex: options.length - 1,
      },
      (idx) => {
        if (idx === 0) {
          haptics.tick();
          playerRef.current?.selectSubtitleTrack(-1).catch(() => undefined);
        } else if (idx <= subtitleTracks.length) {
          haptics.tick();
          playerRef.current?.selectSubtitleTrack(subtitleTracks[idx - 1].id).catch(() => undefined);
        } else if (activeEngineLabel === 'mpv' && idx === subtitleTracks.length + 1) {
          setShowSubPanel(true);
        }
      },
    );
  };

  const openChaptersPicker = () => {
    if (!chapters.length) return;
    haptics.tap();
    const opts = chapters.map(
      (ch, idx) => `${formatPlayerTime(ch.StartPositionTicks / TICKS_PER_SECOND)} · ${ch.Name || `Chapter ${idx + 1}`}`,
    );
    ActionSheetIOS.showActionSheetWithOptions(
      {
        title: t('player.chapters'),
        options: [...opts, t('common.cancel')],
        cancelButtonIndex: opts.length,
      },
      (idx) => {
        if (idx < chapters.length) {
          haptics.tick();
          const sec = chapters[idx].StartPositionTicks / TICKS_PER_SECOND;
          setPosition(sec);
          playerRef.current?.seekTo(sec).catch(() => undefined);
        }
      },
    );
  };

  const openSpeedPicker = () => {
    haptics.tap();
    const opts = SPEEDS.map((s) => `${s === rate ? '✓ ' : ''}${s}x`);
    ActionSheetIOS.showActionSheetWithOptions(
      {
        title: t('player.speed'),
        options: [...opts, t('common.cancel')],
        cancelButtonIndex: opts.length,
      },
      (idx) => {
        if (idx < SPEEDS.length) {
          haptics.tick();
          setRate(SPEEDS[idx]);
        }
      },
    );
  };

  const openEnginePicker = () => {
    if (!supportsMpv) return;
    haptics.tap();
    const opts = [
      `${activeEngineLabel === 'mpv' ? '✓ ' : ''}${t('player.engineMpv')}`,
      `${activeEngineLabel === 'avplayer' ? '✓ ' : ''}${t('player.engineAv')}`,
      t('common.cancel'),
    ];
    ActionSheetIOS.showActionSheetWithOptions(
      {
        title: t('player.switchEngine'),
        options: opts,
        cancelButtonIndex: 2,
      },
      (idx) => {
        if (idx === 0) setEngine('mpv');
        else if (idx === 1) setEngine('avplayer');
      },
    );
  };

  const skipLabel =
    activeSegment?.Type === 'Outro'
      ? t('player.skipCredits')
      : activeSegment?.Type === 'Recap'
        ? t('player.skipRecap')
        : t('player.skipIntro');

  return (
    <View style={styles.root}>
      <StatusBar hidden={!controlsVisible} style="light" />

      {sourceUrl && VisalisPlayerView ? (
        <VisalisPlayerView
          // @ts-expect-error Expo native view ref exposes AsyncFunction commands
          ref={playerRef}
          style={StyleSheet.absoluteFill}
          source={{
            url: engine === 'avplayer' && pipUrl ? pipUrl : sourceUrl,
            pipUrl,
            headers,
            startPositionSec: startPosSec,
            externalSubtitles: externalSubs,
            engine,
            title,
            subtitle,
          }}
          paused={paused}
          rate={rate}
          aspectMode={aspectMode}
          onStatus={({ nativeEvent }) => {
            setPosition(nativeEvent.position);
            setDuration(nativeEvent.duration);
            setBufferedPosition(nativeEvent.bufferedPosition ?? nativeEvent.position);
            setBuffering(nativeEvent.isBuffering);
            setIsHdr(nativeEvent.isHdr);
            setPipPossible(nativeEvent.isPipPossible);
            setActiveEngineLabel(nativeEvent.activeEngine || engine);
            gestureSession.position = nativeEvent.position;
            gestureSession.duration = nativeEvent.duration;

            const now = Date.now();
            if (now - lastReportedRef.current > 15000 && activeItemId) {
              lastReportedRef.current = now;
              const ticks = Math.round(nativeEvent.position * TICKS_PER_SECOND);
              if (isLocalFile) {
                recordLocalProgress(activeItemId, mediaSourceId, ticks, false);
              } else if (serverUrl && token) {
                jellyfin.reportProgress(
                  serverUrl,
                  deviceId,
                  token,
                  activeItemId,
                  mediaSourceId ?? activeItemId,
                  ticks,
                  !nativeEvent.isPlaying,
                );
              }
            }
          }}
          onTracks={({ nativeEvent }) => {
            setAudioTracks(nativeEvent.audio ?? []);
            setSubtitleTracks(nativeEvent.subtitles ?? []);
            setSelectedAudioId(nativeEvent.selectedAudioId ?? -1);
            setSelectedSubtitleId(nativeEvent.selectedSubtitleId ?? -1);
          }}
          onEnded={() => {
            if (nextEpisode) {
              playNextEpisode();
            } else {
              flushPlaybackProgress(true);
              setControlsVisible(true);
            }
          }}
          onError={({ nativeEvent }) => {
            setBuffering(false);
            setErrorMessage(nativeEvent.message || t('player.loadError'));
          }}
        />
      ) : null}

      {/* Fullscreen Gesture Layer */}
      <GestureDetector gesture={composedGesture}>
        <View style={StyleSheet.absoluteFill} />
      </GestureDetector>

      {/* Buffering Indicator */}
      {buffering && !errorMessage ? (
        <View pointerEvents="none" style={styles.centerOverlay}>
          <ActivityIndicator size="large" color="#ffffff" />
        </View>
      ) : null}

      {/* Error State */}
      {errorMessage ? (
        <View style={styles.centerOverlay}>
          <Text style={styles.errorText}>{errorMessage}</Text>
          <Pressable onPress={() => router.back()} style={styles.pillBtn}>
            <Text style={styles.pillBtnText}>{t('common.close')}</Text>
          </Pressable>
        </View>
      ) : null}

      {/* 2x Long-Press Speed Boost Pill */}
      {speedBoosting ? (
        <View pointerEvents="none" style={[styles.topCenterPill, { top: Math.max(20, insets.top + 8) }]}>
          <BlurView intensity={40} tint="dark" style={StyleSheet.absoluteFill} />
          <Symbol name="forward.fill" size={14} color={accent} />
          <Text style={styles.toastText}>{t('player.speedBoost')}</Text>
        </View>
      ) : null}

      {/* Brightness / Volume / Aspect HUD Toast */}
      {hudToast ? (
        <View pointerEvents="none" style={[styles.topCenterPill, { top: Math.max(20, insets.top + 8) }]}>
          <BlurView intensity={40} tint="dark" style={StyleSheet.absoluteFill} />
          <Symbol name={hudToast.icon} size={16} color="#ffffff" />
          <Text style={styles.toastText}>{hudToast.label}</Text>
          {hudToast.progress !== undefined ? (
            <View style={styles.miniBarTrack}>
              <View style={[styles.miniBarFill, { width: `${Math.round(hudToast.progress * 100)}%`, backgroundColor: accent }]} />
            </View>
          ) : null}
        </View>
      ) : null}

      {/* Double-Tap Seek Ripple Feedback */}
      {seekRipple ? (
        <View
          pointerEvents="none"
          style={[
            styles.ripplePill,
            seekRipple.side === 'left' ? { left: Math.max(36, insets.left + 28) } : { right: Math.max(36, insets.right + 28) },
          ]}
        >
          <BlurView intensity={35} tint="dark" style={StyleSheet.absoluteFill} />
          <Symbol name={seekRipple.side === 'left' ? 'gobackward.10' : 'goforward.10'} size={24} color="#ffffff" />
          <Text style={styles.rippleText}>{seekRipple.delta > 0 ? `+${seekRipple.delta}s` : `${seekRipple.delta}s`}</Text>
        </View>
      ) : null}

      {/* Skip Intro / Credits / Recap Floating Pill */}
      {activeSegment && !controlsLocked ? (
        <Pressable
          onPress={() => {
            haptics.success();
            const endSec = activeSegment.EndTicks / TICKS_PER_SECOND;
            setPosition(endSec);
            playerRef.current?.seekTo(endSec).catch(() => undefined);
          }}
          style={[
            styles.skipBtn,
            {
              bottom: controlsVisible ? insets.bottom + 146 : insets.bottom + 36,
              right: Math.max(20, insets.right + 12),
              borderColor: accent,
            },
          ]}
        >
          <BlurView intensity={42} tint="dark" style={StyleSheet.absoluteFill} />
          <Symbol name="forward.end.fill" size={14} color="#ffffff" />
          <Text style={styles.skipText}>{skipLabel}</Text>
        </Pressable>
      ) : null}

      {/* Next Episode Card */}
      {showNextEpisodeCard && nextEpisode && !controlsLocked ? (
        <Pressable
          onPress={playNextEpisode}
          style={[
            styles.nextCard,
            {
              bottom: controlsVisible ? insets.bottom + 146 : insets.bottom + 36,
              left: Math.max(20, insets.left + 12),
            },
          ]}
        >
          <BlurView intensity={45} tint="dark" style={StyleSheet.absoluteFill} />
          <View style={{ flex: 1 }}>
            <Text style={[styles.nextKicker, { color: accent }]}>{t('player.nextEpisode')}</Text>
            <Text style={styles.nextTitle} numberOfLines={1}>
              {nextEpisode.label} · {nextEpisode.title}
            </Text>
          </View>
          <View style={[styles.nextPlayCircle, { backgroundColor: accent }]}>
            <Symbol name="play.fill" size={14} color="#ffffff" />
          </View>
        </Pressable>
      ) : null}

      {/* Subtitle Appearance & Delay Popover (MPV) */}
      {showSubPanel ? (
        <View style={[styles.subPanel, { bottom: insets.bottom + 110, right: Math.max(20, insets.right + 16) }]}>
          <BlurView intensity={55} tint="dark" style={StyleSheet.absoluteFill} />
          <View style={styles.subPanelHeader}>
            <Text style={styles.subPanelTitle}>{t('player.subtitlesSettings')}</Text>
            <Pressable onPress={() => setShowSubPanel(false)}>
              <Symbol name="xmark" size={15} color="#ffffff" />
            </Pressable>
          </View>
          <View style={styles.subPanelRow}>
            <Text style={styles.subPanelLabel}>{t('player.subtitleSize')}</Text>
            <View style={styles.subStepper}>
              <Pressable
                onPress={() => {
                  const next = Math.max(0.6, Math.round((subScale - 0.1) * 10) / 10);
                  setSubScale(next);
                  playerRef.current?.setSubtitleScale(next).catch(() => undefined);
                }}
                style={styles.stepBtn}
              >
                <Text style={styles.stepText}>-</Text>
              </Pressable>
              <Text style={styles.stepVal}>{Math.round(subScale * 100)}%</Text>
              <Pressable
                onPress={() => {
                  const next = Math.min(1.8, Math.round((subScale + 0.1) * 10) / 10);
                  setSubScale(next);
                  playerRef.current?.setSubtitleScale(next).catch(() => undefined);
                }}
                style={styles.stepBtn}
              >
                <Text style={styles.stepText}>+</Text>
              </Pressable>
            </View>
          </View>
          <View style={styles.subPanelRow}>
            <Text style={styles.subPanelLabel}>{t('player.subtitleDelay')}</Text>
            <View style={styles.subStepper}>
              <Pressable
                onPress={() => {
                  const next = Math.round((subDelay - 0.5) * 10) / 10;
                  setSubDelay(next);
                  playerRef.current?.setSubtitleDelay(next).catch(() => undefined);
                }}
                style={styles.stepBtn}
              >
                <Text style={styles.stepText}>-0.5</Text>
              </Pressable>
              <Text style={styles.stepVal}>{subDelay >= 0 ? `+${subDelay.toFixed(1)}s` : `${subDelay.toFixed(1)}s`}</Text>
              <Pressable
                onPress={() => {
                  const next = Math.round((subDelay + 0.5) * 10) / 10;
                  setSubDelay(next);
                  playerRef.current?.setSubtitleDelay(next).catch(() => undefined);
                }}
                style={styles.stepBtn}
              >
                <Text style={styles.stepText}>+0.5</Text>
              </Pressable>
            </View>
          </View>
        </View>
      ) : null}

      {/* Locked Mode Overlay */}
      {controlsVisible && controlsLocked ? (
        <View pointerEvents="box-none" style={[styles.lockOverlay, { bottom: Math.max(28, insets.bottom + 14) }]}>
          <Pressable
            onPress={() => {
              haptics.tick();
              setControlsLocked(false);
            }}
            style={styles.unlockPill}
          >
            <BlurView intensity={45} tint="dark" style={StyleSheet.absoluteFill} />
            <Symbol name="lock.open.fill" size={16} color="#ffffff" />
            <Text style={styles.pillBtnText}>{t('player.unlock')}</Text>
          </Pressable>
        </View>
      ) : null}

      {/* Apple-Style Glass Controls HUD */}
      {controlsVisible && !controlsLocked ? (
        <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
          {/* Top Gradient + Bar */}
          <LinearGradient
            pointerEvents="box-none"
            colors={['rgba(0,0,0,0.78)', 'rgba(0,0,0,0.28)', 'transparent']}
            style={[
              styles.topBar,
              {
                paddingTop: Math.max(14, insets.top + 4),
                paddingLeft: Math.max(16, insets.left + 8),
                paddingRight: Math.max(16, insets.right + 8),
              },
            ]}
          >
            <Pressable onPress={() => router.back()} style={styles.circleBtn}>
              <BlurView intensity={35} tint="dark" style={StyleSheet.absoluteFill} />
              <Symbol name="xmark" size={17} color="#ffffff" weight="semibold" />
            </Pressable>

            <View style={styles.titleWrap}>
              <View style={styles.titleRow}>
                <Text style={styles.playerTitle} numberOfLines={1}>
                  {title}
                </Text>
                {isHdr ? (
                  <View style={styles.miniBadge}>
                    <Text style={styles.miniBadgeText}>HDR</Text>
                  </View>
                ) : null}
                <Pressable onPress={openEnginePicker} style={styles.miniBadge}>
                  <Text style={styles.miniBadgeText}>{activeEngineLabel === 'mpv' ? 'MPV' : 'AV'}</Text>
                </Pressable>
              </View>
              {subtitle ? (
                <Text style={styles.playerSubtitle} numberOfLines={1}>
                  {isLocalFile ? `${t('player.offlineBadge')} · ` : ''}
                  {subtitle}
                </Text>
              ) : null}
            </View>

            <View style={styles.topActions}>
              <Pressable
                onPress={() => {
                  haptics.tick();
                  setControlsLocked(true);
                }}
                style={styles.circleBtn}
              >
                <BlurView intensity={35} tint="dark" style={StyleSheet.absoluteFill} />
                <Symbol name="lock.fill" size={16} color="#ffffff" />
              </Pressable>

              <Pressable onPress={toggleAspect} style={styles.circleBtn}>
                <BlurView intensity={35} tint="dark" style={StyleSheet.absoluteFill} />
                <Symbol
                  name={aspectMode === 'fill' ? 'arrow.down.right.and.arrow.up.left' : 'arrow.up.left.and.arrow.down.right'}
                  size={16}
                  color="#ffffff"
                />
              </Pressable>

              {pipPossible ? (
                <Pressable
                  onPress={() => {
                    haptics.tap();
                    playerRef.current?.togglePictureInPicture().catch(() => undefined);
                  }}
                  style={styles.circleBtn}
                >
                  <BlurView intensity={35} tint="dark" style={StyleSheet.absoluteFill} />
                  <Symbol name="pip.enter" size={17} color="#ffffff" />
                </Pressable>
              ) : null}

              {VisalisRoutePickerView ? (
                <View style={styles.circleBtn}>
                  <BlurView intensity={35} tint="dark" style={StyleSheet.absoluteFill} />
                  <VisalisRoutePickerView style={{ width: 26, height: 26 }} />
                </View>
              ) : null}
            </View>
          </LinearGradient>

          {/* Center Transport Controls */}
          <View pointerEvents="box-none" style={styles.centerControls}>
            <Pressable onPress={() => seekBy(-10, true)} style={styles.transportBtn}>
              <BlurView intensity={32} tint="dark" style={StyleSheet.absoluteFill} />
              <Symbol name="gobackward.10" size={28} color="#ffffff" />
            </Pressable>

            <Pressable
              onPress={() => {
                haptics.tap();
                setPaused((p) => !p);
              }}
              style={styles.playPauseBtn}
            >
              <BlurView intensity={40} tint="dark" style={StyleSheet.absoluteFill} />
              <Symbol name={paused ? 'play.fill' : 'pause.fill'} size={34} color="#ffffff" />
            </Pressable>

            <Pressable onPress={() => seekBy(10, true)} style={styles.transportBtn}>
              <BlurView intensity={32} tint="dark" style={StyleSheet.absoluteFill} />
              <Symbol name="goforward.10" size={28} color="#ffffff" />
            </Pressable>

            {nextEpisode ? (
              <Pressable onPress={playNextEpisode} style={styles.transportBtn}>
                <BlurView intensity={32} tint="dark" style={StyleSheet.absoluteFill} />
                <Symbol name="forward.end.fill" size={22} color="#ffffff" />
              </Pressable>
            ) : null}
          </View>

          {/* Bottom Gradient + Scrubber + Glass Pills */}
          <LinearGradient
            pointerEvents="box-none"
            colors={['transparent', 'rgba(0,0,0,0.45)', 'rgba(0,0,0,0.84)']}
            style={[
              styles.bottomBar,
              {
                paddingBottom: Math.max(16, insets.bottom + 4),
                paddingLeft: Math.max(18, insets.left + 12),
                paddingRight: Math.max(18, insets.right + 12),
              },
            ]}
          >
            <PlayerScrubber
              position={position}
              duration={duration}
              bufferedPosition={bufferedPosition}
              chapters={chapters}
              segments={segments}
              onSeekStart={() => {
                if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
              }}
              onSeekCommit={(sec) => {
                setPosition(sec);
                playerRef.current?.seekTo(sec).catch(() => undefined);
                scheduleAutoHide();
              }}
            />

            <View style={styles.bottomActions}>
              <Pressable onPress={openAudioPicker} style={styles.pillBtn}>
                <BlurView intensity={32} tint="dark" style={StyleSheet.absoluteFill} />
                <Symbol name="waveform" size={14} color="#ffffff" />
                <Text style={styles.pillBtnText}>{t('player.audio')}</Text>
              </Pressable>

              <Pressable onPress={openSubtitlePicker} style={styles.pillBtn}>
                <BlurView intensity={32} tint="dark" style={StyleSheet.absoluteFill} />
                <Symbol name="captions.bubble" size={14} color={selectedSubtitleId >= 0 ? accent : '#ffffff'} />
                <Text style={styles.pillBtnText}>{t('player.subtitles')}</Text>
              </Pressable>

              {chapters.length > 0 ? (
                <Pressable onPress={openChaptersPicker} style={styles.pillBtn}>
                  <BlurView intensity={32} tint="dark" style={StyleSheet.absoluteFill} />
                  <Symbol name="list.bullet" size={14} color="#ffffff" />
                  <Text style={styles.pillBtnText}>{t('player.chapters')}</Text>
                </Pressable>
              ) : null}

              <Pressable onPress={openSpeedPicker} style={styles.pillBtn}>
                <BlurView intensity={32} tint="dark" style={StyleSheet.absoluteFill} />
                <Symbol name="gauge.with.needle" size={14} color={rate !== 1 ? accent : '#ffffff'} />
                <Text style={styles.pillBtnText}>{rate}x</Text>
              </Pressable>
            </View>
          </LinearGradient>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#000000' },
  centerOverlay: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 14,
  },
  errorText: { color: '#ffffff', fontSize: 15, textAlign: 'center', paddingHorizontal: 24 },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingBottom: 24,
  },
  titleWrap: { flex: 1 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  playerTitle: { color: '#ffffff', fontSize: 16, fontWeight: '700', flexShrink: 1 },
  playerSubtitle: { color: 'rgba(255,255,255,0.75)', fontSize: 12, marginTop: 2 },
  miniBadge: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    backgroundColor: 'rgba(255,255,255,0.16)',
  },
  miniBadgeText: { color: '#ffffff', fontSize: 10, fontWeight: '700', letterSpacing: 0.4 },
  topActions: { flexDirection: 'row', gap: 8 },
  circleBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    overflow: 'hidden',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.18)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  centerControls: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 32,
  },
  transportBtn: {
    width: 54,
    height: 54,
    borderRadius: 27,
    overflow: 'hidden',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.16)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  playPauseBtn: {
    width: 72,
    height: 72,
    borderRadius: 36,
    overflow: 'hidden',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.22)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  bottomBar: {
    paddingTop: 24,
    gap: 10,
  },
  bottomActions: {
    flexDirection: 'row',
    justifyContent: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  pillBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: radius.pill,
    overflow: 'hidden',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.18)',
  },
  pillBtnText: { color: '#ffffff', fontSize: 13, fontWeight: '600' },
  topCenterPill: {
    position: 'absolute',
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: radius.pill,
    overflow: 'hidden',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.2)',
  },
  toastText: { color: '#ffffff', fontSize: 13, fontWeight: '600' },
  miniBarTrack: {
    width: 72,
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(255,255,255,0.22)',
    overflow: 'hidden',
  },
  miniBarFill: { height: '100%', borderRadius: 2 },
  ripplePill: {
    position: 'absolute',
    top: '44%',
    width: 82,
    height: 82,
    borderRadius: 41,
    overflow: 'hidden',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.2)',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
  },
  rippleText: { color: '#ffffff', fontSize: 13, fontWeight: '700' },
  skipBtn: {
    position: 'absolute',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: radius.pill,
    overflow: 'hidden',
    borderWidth: 1.5,
  },
  skipText: { color: '#ffffff', fontSize: 14, fontWeight: '700' },
  nextCard: {
    position: 'absolute',
    maxWidth: 280,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 16,
    overflow: 'hidden',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.22)',
  },
  nextKicker: { fontSize: 11, fontWeight: '700', textTransform: 'uppercase' },
  nextTitle: { color: '#ffffff', fontSize: 13, fontWeight: '600', marginTop: 2 },
  nextPlayCircle: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  lockOverlay: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
  },
  unlockPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: radius.pill,
    overflow: 'hidden',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.24)',
  },
  subPanel: {
    position: 'absolute',
    width: 260,
    borderRadius: 16,
    overflow: 'hidden',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.22)',
    padding: 14,
    gap: 12,
  },
  subPanelHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  subPanelTitle: { color: '#ffffff', fontSize: 13, fontWeight: '700' },
  subPanelRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  subPanelLabel: { color: 'rgba(255,255,255,0.8)', fontSize: 13 },
  subStepper: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  stepBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    backgroundColor: 'rgba(255,255,255,0.14)',
  },
  stepText: { color: '#ffffff', fontSize: 12, fontWeight: '700' },
  stepVal: { color: '#ffffff', fontSize: 12, fontWeight: '600', minWidth: 42, textAlign: 'center' },
});
