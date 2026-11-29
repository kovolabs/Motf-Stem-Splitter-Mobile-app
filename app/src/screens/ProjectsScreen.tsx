import React, { useMemo, useState } from 'react';
import * as DocumentPicker from 'expo-document-picker';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import type { EngineCapabilities, Job } from '../../../engine/contract';

type Props = {
  projects: Job[];
  capabilities: EngineCapabilities | null;
  onCreateProject: (input: { displayName: string; inputUri: string; mode: string }) => void | Promise<void>;
  onSelectProject: (projectId: string) => void;
  selectedProjectId: string | null;
  onGoToSettings: () => void;
};

const AUDIO_EXTENSION = /\.(wav|mp3|m4a|aac|flac|ogg|oga|opus|aiff|aif|caf)$/i;

export function ProjectsScreen({
  projects,
  capabilities,
  onCreateProject,
  onSelectProject,
  selectedProjectId,
  onGoToSettings,
}: Props) {
  const modes = capabilities?.modes ?? [];
  const defaultMode = useMemo(
    () =>
      modes.find((m) => m.id === 'vocal_instrumental')?.id ??
      modes.find((m) => m.available)?.id ??
      'vocal_instrumental',
    [modes]
  );
  const [mode, setMode] = useState<string>('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const activeMode = mode || defaultMode;
  const activeModeCapability = modes.find((m) => m.id === activeMode);
  const modelRequired = activeMode === 'vocal_instrumental' && !activeModeCapability?.available;
  const canImport = Boolean(capabilities) && !modelRequired && !busy;

  const pickAudio = async () => {
    setBusy(true);
    setError(null);
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: '*/*',
        copyToCacheDirectory: true,
        multiple: false,
      });
      if (result.canceled) return;
      const asset = result.assets[0];
      if (!asset) return;
      if (!AUDIO_EXTENSION.test(asset.name)) {
        setError('Choose an audio file (WAV, MP3, M4A, AAC, FLAC, OGG, AIFF, or CAF).');
        return;
      }
      await onCreateProject({
        displayName: asset.name.replace(AUDIO_EXTENSION, ''),
        inputUri: asset.uri,
        mode: activeMode,
      });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not import that audio file.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScrollView contentContainerStyle={styles.content}>
      <View style={styles.card}>
        <Text style={styles.cardTitle}>New Project</Text>
        <Text style={styles.muted}>
          Import audio from this device. Separation runs locally on your device; no audio is
          uploaded.
        </Text>

        {modes.length > 0 ? (
          <View style={styles.modeList}>
            {modes.map((m) => {
              const selected = m.id === activeMode;
              return (
                <Pressable
                  key={m.id}
                  onPress={() => setMode(m.id)}
                  style={[
                    styles.modeChip,
                    selected && styles.modeChipSelected,
                    !m.available && styles.modeChipDisabled,
                  ]}
                >
                  <Text style={[styles.modeChipText, selected && styles.modeChipTextSelected]}>
                    {m.label}
                  </Text>
                  {!m.available ? (
                    <Text style={styles.modeChipSub}>{m.unavailableReason ?? 'Unavailable'}</Text>
                  ) : null}
                </Pressable>
              );
            })}
          </View>
        ) : (
          <Text style={styles.muted}>Loading engine capabilities...</Text>
        )}

        {modelRequired ? (
          <View style={styles.warningBox}>
            <Text style={styles.warningTitle}>Model pack required</Text>
            <Text style={styles.warningText}>
              Vocals / Instrumental needs the on-device model pack. Download and verify it in
              Settings, then separation works offline.
            </Text>
            <Pressable style={styles.secondaryButton} onPress={onGoToSettings}>
              <Text style={styles.secondaryButtonText}>Go to Settings</Text>
            </Pressable>
          </View>
        ) : null}

        {error ? <Text style={styles.errorText}>{error}</Text> : null}

        <Pressable
          style={[styles.primaryButton, !canImport && styles.primaryButtonDisabled]}
          disabled={!canImport}
          onPress={() => void pickAudio()}
        >
          <Text style={styles.primaryButtonText}>
            {busy ? 'Importing...' : 'Import Audio'}
          </Text>
        </Pressable>
        <Text style={styles.hint}>
          First run downloads a verified ~64 MB model pack from Settings. Processing uses the CPU
          and may take several minutes for long songs.
        </Text>
      </View>

      <View style={styles.card}>
        <Text style={styles.cardTitle}>Projects</Text>
        {projects.length === 0 ? (
          <Text style={styles.muted}>No projects yet. Import audio to create one.</Text>
        ) : (
          projects.map((project) => {
            const selected = project.id === selectedProjectId;
            return (
              <Pressable
                key={project.id}
                onPress={() => onSelectProject(project.id)}
                style={[styles.projectRow, selected && styles.projectRowSelected]}
              >
                <View style={{ flex: 1 }}>
                  <Text style={styles.projectName}>{project.displayName}</Text>
                  <Text style={styles.projectMeta}>
                    {project.mode} · {project.status} · {Math.round(project.progress * 100)}%
                  </Text>
                </View>
                <Text style={styles.projectChevron}>{selected ? '●' : '○'}</Text>
              </Pressable>
            );
          })
        )}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: 16, gap: 16 },
  card: { backgroundColor: '#0A0A0A', borderRadius: 16, padding: 16, gap: 12, borderWidth: 1, borderColor: '#222222' },
  cardTitle: { color: '#fff', fontSize: 17, fontWeight: '700' },
  muted: { color: '#9ca3af', fontSize: 13, lineHeight: 19 },
  hint: { color: '#6b7280', fontSize: 11, lineHeight: 16 },
  errorText: { color: '#fca5a5', fontSize: 12, lineHeight: 18 },
  modeList: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  modeChip: { paddingVertical: 8, paddingHorizontal: 10, borderRadius: 10, backgroundColor: '#141414', borderWidth: 1, borderColor: '#2A2A2A' },
  modeChipSelected: { backgroundColor: '#1A1A1A', borderColor: '#C8FF00' },
  modeChipDisabled: { opacity: 0.45 },
  modeChipText: { color: '#d1d5db', fontSize: 12, fontWeight: '600' },
  modeChipTextSelected: { color: '#fff' },
  modeChipSub: { color: '#9ca3af', fontSize: 10, marginTop: 2 },
  primaryButton: { backgroundColor: '#C8FF00', paddingVertical: 12, borderRadius: 10, alignItems: 'center' },
  primaryButtonDisabled: { opacity: 0.45 },
  primaryButtonText: { color: '#000000', fontWeight: '700', fontSize: 14 },
  warningBox: { backgroundColor: '#2b2412', borderWidth: 1, borderColor: '#92700c', borderRadius: 12, padding: 12, gap: 8 },
  warningTitle: { color: '#fde68a', fontSize: 13, fontWeight: '700' },
  warningText: { color: '#fcd34d', fontSize: 12, lineHeight: 18 },
  secondaryButton: { alignSelf: 'flex-start', backgroundColor: '#3b2f12', borderWidth: 1, borderColor: '#92700c', paddingVertical: 8, paddingHorizontal: 12, borderRadius: 8 },
  secondaryButtonText: { color: '#fde68a', fontSize: 12, fontWeight: '700' },
  projectRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 10,
    borderTopWidth: 1,
    borderTopColor: '#1A1A1A',
  },
  projectRowSelected: { backgroundColor: '#141414', marginHorizontal: -8, paddingHorizontal: 8, borderRadius: 8 },
  projectName: { color: '#f3f4f6', fontSize: 14, fontWeight: '600' },
  projectMeta: { color: '#9ca3af', fontSize: 12, marginTop: 2 },
  projectChevron: { color: '#C8FF00', fontSize: 16 },
});
