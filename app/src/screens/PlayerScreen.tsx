import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Audio, getAudioDuration, type AudioTagHandle } from 'react-native-audio-api';
import type { Job } from '../../../engine/contract';

type Props = {
  project: Job | null;
};

type StemState = { muted: boolean; solo: boolean; volume: number };

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '00:00';
  const whole = Math.floor(seconds);
  const mins = Math.floor(whole / 60);
  const secs = whole % 60;
  return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
}

export function PlayerScreen({ project }: Props) {
  const [stemState, setStemState] = useState<Record<string, StemState>>({});
  const [playing, setPlaying] = useState(false);
  const [position, setPosition] = useState(0);
  const [duration, setDuration] = useState(0);
  const audioRefs = useRef<Record<string, AudioTagHandle | null>>({});

  const stems = project?.stems ?? [];
  const firstStemUri = stems[0]?.uri;

  useEffect(() => {
    audioRefs.current = {};
    setPlaying(false);
    setPosition(0);
    setDuration(0);
    if (!project) {
      setStemState({});
      return;
    }
    setStemState((prev) => {
      const next: Record<string, StemState> = {};
      for (const stem of project.stems) {
        next[stem.name] = prev[stem.name] ?? { muted: false, solo: false, volume: 80 };
      }
      return next;
    });
  }, [project?.id, project?.stems.length]);

  useEffect(() => {
    if (!firstStemUri) return;
    let active = true;
    getAudioDuration(firstStemUri)
      .then((value) => {
        if (active && Number.isFinite(value)) setDuration(value);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [firstStemUri]);

  const anySolo = useMemo(
    () => Object.values(stemState).some((state) => state.solo),
    [stemState]
  );

  const isAudible = (stemName: string): boolean => {
    const state = stemState[stemName] ?? { muted: false, solo: false, volume: 80 };
    return !state.muted && (!anySolo || state.solo);
  };

  useEffect(() => {
    for (const [stemName, state] of Object.entries(stemState)) {
      const handle = audioRefs.current[stemName];
      if (!handle) continue;
      handle.setMuted(!isAudible(stemName));
      handle.setVolume(state.volume / 100);
    }
    // `isAudible` is derived from stemState and anySolo.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stemState, anySolo]);

  if (!project) {
    return (
      <View style={styles.empty}>
        <Text style={styles.emptyTitle}>Player / Mixer</Text>
        <Text style={styles.muted}>
          Select a completed project to play and mix its exported stems.
        </Text>
      </View>
    );
  }

  const handles = () => Object.values(audioRefs.current).filter(Boolean) as AudioTagHandle[];

  const play = () => {
    if (handles().length === 0) return;
    for (const handle of handles()) {
      handle.seekToTime(position);
      handle.play();
    }
    setPlaying(true);
  };

  const pause = () => {
    for (const handle of handles()) handle.pause();
    setPlaying(false);
  };

  const seek = (seconds: number) => {
    const target = Math.max(0, Math.min(duration || Number.MAX_SAFE_INTEGER, seconds));
    setPosition(target);
    for (const handle of handles()) handle.seekToTime(target);
  };

  const hasStems = stems.length > 0;

  return (
    <ScrollView contentContainerStyle={styles.content}>
      <View style={styles.card}>
        <Text style={styles.cardTitle}>Player / Mixer</Text>
        <Text style={styles.projectName}>{project.displayName}</Text>
        <Text style={styles.meta}>
          {project.status} · {project.mode} · {stems.length} stems
        </Text>
        {!hasStems ? (
          <Text style={styles.muted}>
            {project.status === 'completed'
              ? 'No stem artifacts were reported for this project.'
              : `Stems will appear when separation completes (${Math.round(project.progress * 100)}%).`}
          </Text>
        ) : null}
      </View>

      {hasStems ? (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>Transport</Text>
          <View style={styles.transportRow}>
            <Pressable style={styles.transportBtn} onPress={() => seek(position - 10)}>
              <Text style={styles.transportText}>«</Text>
            </Pressable>
            <Pressable
              style={[styles.transportBtn, styles.transportPrimary]}
              onPress={() => (playing ? pause() : play())}
            >
              <Text style={styles.transportPrimaryText}>{playing ? 'Pause' : 'Play'}</Text>
            </Pressable>
            <Pressable style={styles.transportBtn} onPress={() => seek(position + 10)}>
              <Text style={styles.transportText}>»</Text>
            </Pressable>
          </View>
          <View style={styles.timeRow}>
            <Text style={styles.timeText}>{formatTime(position)}</Text>
            <View style={styles.timeTrack}>
              <View
                style={[
                  styles.timeFill,
                  {
                    width: `${duration > 0 ? Math.min(100, Math.max(0, (position / duration) * 100)) : 0}%`,
                  },
                ]}
              />
            </View>
            <Text style={styles.timeText}>{formatTime(duration)}</Text>
          </View>

          {stems.map((stem, index) => {
            const state = stemState[stem.name] ?? { muted: false, solo: false, volume: 80 };
            const audible = isAudible(stem.name);
            return (
              <Audio
                key={stem.uri}
                ref={(handle) => {
                  audioRefs.current[stem.name] = handle;
                }}
                source={{ uri: stem.uri }}
                controls={false}
                autoPlay={false}
                loop={false}
                preload="metadata"
                volume={state.volume / 100}
                muted={!audible}
                onPositionChange={index === 0 ? setPosition : undefined}
                onEnded={index === 0 ? () => setPlaying(false) : undefined}
                onError={(error) => Alert.alert('Playback error', error.message)}
              />
            );
          })}
        </View>
      ) : null}

      {hasStems ? (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>Stems</Text>
          {stems.map((stem) => {
            const state = stemState[stem.name] ?? { muted: false, solo: false, volume: 80 };
            const audible = isAudible(stem.name);
            return (
              <View key={stem.name} style={styles.stemRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.stemLabel}>{stem.label}</Text>
                  <Text style={styles.stemMeta}>
                    {stem.name} · {stem.mimeType} · {formatTime(stem.durationSeconds ?? duration)}
                  </Text>
                  <Text style={styles.stemUri} numberOfLines={1}>
                    {stem.uri}
                  </Text>
                </View>
                <View style={styles.stemControls}>
                  <Pressable
                    style={[styles.smallBtn, state.muted && styles.smallBtnWarn]}
                    onPress={() =>
                      setStemState((prev) => ({
                        ...prev,
                        [stem.name]: { ...state, muted: !state.muted },
                      }))
                    }
                  >
                    <Text style={styles.smallBtnText}>M</Text>
                  </Pressable>
                  <Pressable
                    style={[styles.smallBtn, state.solo && styles.smallBtnActive]}
                    onPress={() =>
                      setStemState((prev) => ({
                        ...prev,
                        [stem.name]: { ...state, solo: !state.solo },
                      }))
                    }
                  >
                    <Text style={styles.smallBtnText}>S</Text>
                  </Pressable>
                  <Pressable
                    style={styles.smallBtn}
                    onPress={() =>
                      setStemState((prev) => ({
                        ...prev,
                        [stem.name]: { ...state, volume: Math.max(0, state.volume - 10) },
                      }))
                    }
                  >
                    <Text style={styles.smallBtnText}>-</Text>
                  </Pressable>
                  <Text style={styles.volText}>{state.volume}</Text>
                  <Pressable
                    style={styles.smallBtn}
                    onPress={() =>
                      setStemState((prev) => ({
                        ...prev,
                        [stem.name]: { ...state, volume: Math.min(100, state.volume + 10) },
                      }))
                    }
                  >
                    <Text style={styles.smallBtnText}>+</Text>
                  </Pressable>
                </View>
                <Text style={[styles.audible, { color: audible ? '#34d399' : '#6b7280' }]}>
                  {audible ? 'AUDIBLE' : 'OFF'}
                </Text>
              </View>
            );
          })}
        </View>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: 16, gap: 16 },
  empty: { flex: 1, padding: 24, justifyContent: 'center', gap: 8 },
  emptyTitle: { color: '#fff', fontSize: 20, fontWeight: '700' },
  card: { backgroundColor: '#0A0A0A', borderRadius: 16, padding: 16, gap: 12, borderWidth: 1, borderColor: '#222222' },
  cardTitle: { color: '#fff', fontSize: 17, fontWeight: '700' },
  muted: { color: '#9ca3af', fontSize: 13, lineHeight: 19 },
  projectName: { color: '#e5e7eb', fontSize: 15, fontWeight: '600' },
  meta: { color: '#9ca3af', fontSize: 12 },
  transportRow: { flexDirection: 'row', gap: 12 },
  transportBtn: { minWidth: 64, height: 44, borderRadius: 10, backgroundColor: '#141414', alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: '#2A2A2A', paddingHorizontal: 12 },
  transportPrimary: { backgroundColor: '#C8FF00', borderColor: '#C8FF00' },
  transportText: { color: '#fff', fontSize: 16 },
  transportPrimaryText: { color: '#000000', fontWeight: '700', fontSize: 14 },
  timeRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  timeText: { color: '#9ca3af', fontSize: 11, width: 42, textAlign: 'center' },
  timeTrack: { flex: 1, height: 6, borderRadius: 999, backgroundColor: '#1A1A1A', overflow: 'hidden' },
  timeFill: { height: '100%', backgroundColor: '#C8FF00' },
  stemRow: { gap: 8, borderTopWidth: 1, borderTopColor: '#1A1A1A', paddingTop: 12 },
  stemLabel: { color: '#f3f4f6', fontSize: 14, fontWeight: '600' },
  stemMeta: { color: '#9ca3af', fontSize: 12 },
  stemUri: { color: '#6b7280', fontSize: 11 },
  stemControls: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  smallBtn: { width: 30, height: 30, borderRadius: 8, backgroundColor: '#141414', alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: '#2A2A2A' },
  smallBtnActive: { backgroundColor: '#1A1A1A', borderColor: '#C8FF00' },
  smallBtnWarn: { backgroundColor: '#3b2a1d', borderColor: '#b45309' },
  smallBtnText: { color: '#fff', fontSize: 12, fontWeight: '700' },
  volText: { color: '#d1d5db', width: 28, textAlign: 'center', fontSize: 12 },
  audible: { fontSize: 10, fontWeight: '700', letterSpacing: 0.5 },
});
