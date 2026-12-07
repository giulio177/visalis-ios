import { useMemo, useState } from 'react';
import { StyleSheet, Text, View, type GestureResponderEvent } from 'react-native';
import { haptics } from '@/lib/haptics';
import { TICKS_PER_SECOND, type JellyfinChapter, type JellyfinMediaSegment } from '@/lib/jellyfin';
import { radius, useAccent } from '@/lib/theme';

type Props = {
  position: number;
  duration: number;
  bufferedPosition: number;
  chapters: JellyfinChapter[];
  segments: JellyfinMediaSegment[];
  onSeekStart?: () => void;
  onSeekCommit: (seconds: number) => void;
};

export function formatPlayerTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function PlayerScrubber({
  position,
  duration,
  bufferedPosition,
  chapters,
  segments,
  onSeekStart,
  onSeekCommit,
}: Props) {
  const { accent } = useAccent();
  const [barWidth, setBarWidth] = useState(1);
  const [dragging, setDragging] = useState(false);
  const [dragSec, setDragSec] = useState(0);

  const computeSeconds = (ev: GestureResponderEvent) => {
    const w = Math.max(1, barWidth);
    const ratio = Math.max(0, Math.min(1, ev.nativeEvent.locationX / w));
    return ratio * Math.max(0, duration);
  };

  const handleGrant = (ev: GestureResponderEvent) => {
    const sec = computeSeconds(ev);
    setDragging(true);
    setDragSec(sec);
    haptics.tick();
    onSeekStart?.();
  };

  const handleMove = (ev: GestureResponderEvent) => {
    setDragSec(computeSeconds(ev));
  };

  const handleRelease = (ev: GestureResponderEvent) => {
    const sec = computeSeconds(ev);
    setDragging(false);
    haptics.tick();
    onSeekCommit(sec);
  };

  const effectivePos = dragging ? dragSec : position;
  const safeDuration = Math.max(1, duration);
  const progressRatio = Math.max(0, Math.min(1, effectivePos / safeDuration));
  const bufferedRatio = Math.max(progressRatio, Math.min(1, bufferedPosition / safeDuration));

  const activeChapterName = useMemo(() => {
    if (!chapters.length) return null;
    const ticks = effectivePos * TICKS_PER_SECOND;
    let current: JellyfinChapter | null = null;
    for (const ch of chapters) {
      if (ch.StartPositionTicks <= ticks) current = ch;
      else break;
    }
    return current?.Name ?? null;
  }, [chapters, effectivePos]);

  return (
    <View style={styles.wrap}>
      {dragging ? (
        <View
          pointerEvents="none"
          style={[
            styles.previewPill,
            {
              left: Math.max(8, Math.min(barWidth - 130, progressRatio * barWidth - 60)),
            },
          ]}
        >
          <Text style={styles.previewTime}>{formatPlayerTime(dragSec)}</Text>
          {activeChapterName ? (
            <Text style={styles.previewChapter} numberOfLines={1}>
              {activeChapterName}
            </Text>
          ) : null}
        </View>
      ) : null}

      <View
        style={styles.touchArea}
        onLayout={(ev) => setBarWidth(ev.nativeEvent.layout.width)}
        onStartShouldSetResponder={() => true}
        onMoveShouldSetResponder={() => true}
        onResponderGrant={handleGrant}
        onResponderMove={handleMove}
        onResponderRelease={handleRelease}
        onResponderTerminate={() => setDragging(false)}
      >
        <View style={[styles.track, dragging && styles.trackActive]}>
          <View style={[styles.bufferedFill, { width: `${bufferedRatio * 100}%` }]} />

          {duration > 0
            ? segments.map((seg, idx) => {
                const startPct = Math.max(0, Math.min(100, (seg.StartTicks / TICKS_PER_SECOND / safeDuration) * 100));
                const endPct = Math.max(startPct, Math.min(100, (seg.EndTicks / TICKS_PER_SECOND / safeDuration) * 100));
                if (endPct - startPct < 0.4) return null;
                return (
                  <View
                    key={`${seg.Type}-${idx}`}
                    style={[styles.segmentBand, { left: `${startPct}%`, width: `${endPct - startPct}%` }]}
                  />
                );
              })
            : null}

          <View style={[styles.progressFill, { width: `${progressRatio * 100}%`, backgroundColor: accent }]} />

          {duration > 0
            ? chapters.map((ch, idx) => {
                const pct = (ch.StartPositionTicks / TICKS_PER_SECOND / safeDuration) * 100;
                if (pct <= 1 || pct >= 99) return null;
                return <View key={idx} style={[styles.chapterTick, { left: `${pct}%` }]} />;
              })
            : null}
        </View>
      </View>

      <View style={styles.timesRow}>
        <Text style={styles.timeText}>{formatPlayerTime(effectivePos)}</Text>
        {activeChapterName && !dragging ? (
          <Text style={styles.chapterInline} numberOfLines={1}>
            {activeChapterName}
          </Text>
        ) : (
          <View />
        )}
        <Text style={styles.timeText}>-{formatPlayerTime(Math.max(0, duration - effectivePos))}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    width: '100%',
  },
  touchArea: {
    height: 30,
    justifyContent: 'center',
  },
  track: {
    height: 5,
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.22)',
    overflow: 'hidden',
    position: 'relative',
  },
  trackActive: {
    height: 10,
  },
  bufferedFill: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    backgroundColor: 'rgba(255,255,255,0.28)',
  },
  segmentBand: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    backgroundColor: 'rgba(251,191,36,0.55)',
  },
  progressFill: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    borderRadius: 999,
  },
  chapterTick: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    width: 2,
    backgroundColor: 'rgba(0,0,0,0.65)',
  },
  timesRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 10,
  },
  timeText: {
    color: 'rgba(255,255,255,0.88)',
    fontSize: 12,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  chapterInline: {
    color: 'rgba(255,255,255,0.65)',
    fontSize: 12,
    flex: 1,
    textAlign: 'center',
  },
  previewPill: {
    position: 'absolute',
    bottom: 44,
    minWidth: 110,
    maxWidth: 180,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(18,18,24,0.9)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.2)',
    alignItems: 'center',
  },
  previewTime: {
    color: '#ffffff',
    fontSize: 14,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  previewChapter: {
    color: 'rgba(255,255,255,0.75)',
    fontSize: 11,
    marginTop: 1,
  },
});
