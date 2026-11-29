import React, { useCallback, useEffect, useRef, useState } from 'react';
import { StatusBar } from 'expo-status-bar';
import * as FileSystem from 'expo-file-system';
import { Linking, SafeAreaView, StyleSheet, Text, Pressable, View } from 'react-native';
import type { EngineCapabilities, Job } from '../engine/contract';
import { engine, modelManager } from './src/engine/engineBridge';
import { writeWav16 } from './src/engine/audio';
import type { ModelPack } from './src/engine/modelManager';
import { PlayerScreen } from './src/screens/PlayerScreen';
import { ProgressScreen } from './src/screens/ProgressScreen';
import { ProjectsScreen } from './src/screens/ProjectsScreen';
import { SettingsScreen } from './src/screens/SettingsScreen';

type Tab = 'projects' | 'progress' | 'player' | 'settings';

const OUTPUT_BASE_DIR = FileSystem.documentDirectory
  ? `${FileSystem.documentDirectory}motf-output/`
  : 'motf-output/';
const DEV_MODEL_PACK_ID = 'uvr-mdx-net-inst-hq-3';

const TABS: Array<{ id: Tab; label: string }> = [
  { id: 'projects', label: 'Projects' },
  { id: 'progress', label: 'Progress' },
  { id: 'player', label: 'Player' },
  { id: 'settings', label: 'Settings' },
];

export default function App() {
  const [tab, setTab] = useState<Tab>('projects');
  const [capabilities, setCapabilities] = useState<EngineCapabilities | null>(null);
  const [modelPacks, setModelPacks] = useState<ModelPack[]>([]);
  const [projects, setProjects] = useState<Job[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);
  const unsubsRef = useRef<Record<string, () => void>>({});

  const refreshProjects = useCallback(async () => {
    const next = await engine.listJobs();
    setProjects(next);
  }, []);

  const refreshCapabilities = useCallback(async () => {
    const [caps, packs] = await Promise.all([engine.getCapabilities(), modelManager.listPacks()]);
    setCapabilities(caps);
    setModelPacks(packs);
  }, []);

  const upsertProject = useCallback((project: Job) => {
    setProjects((prev) => {
      const idx = prev.findIndex((j) => j.id === project.id);
      if (idx === -1) {
        return [project, ...prev].sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
      }
      const next = [...prev];
      next[idx] = project;
      return next;
    });
  }, []);

  const ensureSubscription = useCallback(
    (projectId: string) => {
      if (unsubsRef.current[projectId]) return;
      unsubsRef.current[projectId] = engine.subscribe(projectId, (event) => {
        upsertProject(event.job);
        if (event.type !== 'job_updated') {
          unsubsRef.current[projectId]?.();
          delete unsubsRef.current[projectId];
        }
      });
    },
    [upsertProject]
  );

  useEffect(() => {
    let mounted = true;
    (async () => {
      const [caps, packs, existingProjects] = await Promise.all([
        engine.getCapabilities(),
        modelManager.listPacks(),
        engine.listJobs(),
      ]);
      if (!mounted) return;
      setCapabilities(caps);
      setModelPacks(packs);
      setProjects(existingProjects);
      for (const project of existingProjects) {
        if (['pending', 'preparing', 'running', 'exporting'].includes(project.status)) {
          ensureSubscription(project.id);
        }
      }
      if (existingProjects.length > 0) {
        setSelectedProjectId((prev) => prev ?? existingProjects[0].id);
      }
    })();

    const unsubModels = modelManager.subscribe(() => {
      void refreshCapabilities();
    });

    return () => {
      mounted = false;
      unsubModels();
      for (const unsub of Object.values(unsubsRef.current)) unsub();
      unsubsRef.current = {};
    };
  }, [ensureSubscription, refreshCapabilities]);

  const handleCreateProject = useCallback(
    async (input: { displayName: string; inputUri: string; mode: string }) => {
      const project = await engine.startJob({
        inputUri: input.inputUri,
        displayName: input.displayName,
        mode: input.mode,
        outputDir: OUTPUT_BASE_DIR,
        options: { outputFormat: 'wav', quality: 'balanced' },
      });
      upsertProject(project);
      setSelectedProjectId(project.id);
      ensureSubscription(project.id);
      setTab('progress');
      await refreshProjects();
    },
    [ensureSubscription, refreshProjects, upsertProject]
  );

  /**
   * Dev-client-only simulator hooks. Production bundles strip these because
   * Metro replaces `__DEV__` with false. They call the same callbacks as the
   * UI so device validation can run without macOS GUI automation access.
   */
  const handleDevAction = useCallback(
    async (url: string) => {
      if (!__DEV__ || !url.startsWith('com.motf.mobile://dev/')) return;
      const action = url.slice('com.motf.mobile://dev'.length).split('?')[0];
      console.log('MOTF dev action received', action);
      try {
        if (action === '/download') {
          await modelManager.downloadPack(DEV_MODEL_PACK_ID);
        } else if (action === '/verify') {
          await modelManager.verifyPack(DEV_MODEL_PACK_ID);
        } else if (action === '/sample') {
          const sampleRate = 44100;
          const frames = sampleRate * 2;
          const left = new Float32Array(frames);
          const right = new Float32Array(frames);
          for (let i = 0; i < frames; i += 1) {
            const t = i / sampleRate;
            left[i] = 0.22 * Math.sin(2 * Math.PI * 440 * t) + 0.08 * Math.sin(2 * Math.PI * 1320 * t);
            right[i] = 0.2 * Math.sin(2 * Math.PI * 440 * t) + 0.1 * Math.sin(2 * Math.PI * 880 * t);
          }
          const sampleUri = `${OUTPUT_BASE_DIR}dev-sample.wav`;
          await FileSystem.makeDirectoryAsync(OUTPUT_BASE_DIR, { intermediates: true });
          await writeWav16(sampleUri, left, right, sampleRate);
          await handleCreateProject({
            displayName: 'Dev sample',
            inputUri: sampleUri,
            mode: 'vocal_instrumental',
          });
        }
      } catch (error) {
        console.warn('MOTF dev action failed', action, error);
      } finally {
        console.log('MOTF dev action finished', action);
      }
    },
    [handleCreateProject]
  );

  useEffect(() => {
    if (!__DEV__) return;
    const subscription = Linking.addEventListener('url', ({ url }) => {
      void handleDevAction(url);
    });
    void Linking.getInitialURL().then((url) => {
      if (url) void handleDevAction(url);
    });
    return () => subscription.remove();
  }, [handleDevAction]);

  const handleCancel = useCallback(async (projectId: string) => {
    await engine.cancelJob(projectId);
    const updated = await engine.getJob(projectId);
    if (updated) upsertProject(updated);
  }, [upsertProject]);

  const handleDownloadPack = useCallback(async (packId: string) => {
    await modelManager.downloadPack(packId);
  }, []);

  const handleVerifyPack = useCallback(async (packId: string) => {
    await modelManager.verifyPack(packId);
  }, []);

  const handleDeletePack = useCallback(async (packId: string) => {
    await modelManager.deletePack(packId);
  }, []);

  const selectedProject = projects.find((project) => project.id === selectedProjectId) ?? null;

  return (
    <SafeAreaView style={styles.container}>
      <StatusBar style="light" />
      <View style={styles.header}>
        <Text style={styles.kicker}>MOTF MOBILE</Text>
        <Text style={styles.title}>On-device Separation</Text>
        <Text style={styles.subtitle}>
          Vocal / Instrumental stems. Verified model packs run locally; no audio uploads.
        </Text>
      </View>

      <View style={styles.tabs}>
        {TABS.map((t) => {
          const active = tab === t.id;
          return (
            <Pressable key={t.id} onPress={() => setTab(t.id)} style={[styles.tab, active && styles.tabActive]}>
              <Text style={[styles.tabText, active && styles.tabTextActive]}>{t.label}</Text>
            </Pressable>
          );
        })}
      </View>

      <View style={styles.body}>
        {tab === 'projects' ? (
          <ProjectsScreen
            projects={projects}
            capabilities={capabilities}
            onCreateProject={handleCreateProject}
            onSelectProject={(id) => {
              setSelectedProjectId(id);
            }}
            selectedProjectId={selectedProjectId}
            onGoToSettings={() => setTab('settings')}
          />
        ) : null}
        {tab === 'progress' ? <ProgressScreen project={selectedProject} onCancel={handleCancel} /> : null}
        {tab === 'player' ? <PlayerScreen project={selectedProject} /> : null}
        {tab === 'settings' ? (
          <SettingsScreen
            capabilities={capabilities}
            modelPacks={modelPacks}
            onDownloadPack={handleDownloadPack}
            onVerifyPack={handleVerifyPack}
            onDeletePack={handleDeletePack}
          />
        ) : null}
      </View>

      <Pressable style={styles.footer} onPress={() => Linking.openURL('https://cuesessions.com/?ref=motf')}>
        <Text style={styles.footerText}>
          Powered by <Text style={styles.footerBrand}>Cue</Text> · cuesessions.com
        </Text>
      </Pressable>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#000000' },
  header: { paddingHorizontal: 16, paddingTop: 16, paddingBottom: 8, gap: 4 },
  kicker: { color: '#C8FF00', fontSize: 12, fontWeight: '700', letterSpacing: 1.2 },
  title: { color: '#ffffff', fontSize: 28, fontWeight: '800' },
  subtitle: { color: '#9ca3af', fontSize: 13, lineHeight: 18 },
  tabs: { flexDirection: 'row', gap: 8, paddingHorizontal: 16, paddingVertical: 12 },
  tab: { flex: 1, paddingVertical: 10, borderRadius: 10, backgroundColor: '#0A0A0A', borderWidth: 1, borderColor: '#222222', alignItems: 'center' },
  tabActive: { backgroundColor: '#1A1A1A', borderColor: '#C8FF00' },
  tabText: { color: '#9ca3af', fontSize: 12, fontWeight: '700' },
  tabTextActive: { color: '#ffffff' },
  body: { flex: 1 },
  footer: { paddingHorizontal: 16, paddingVertical: 12, alignItems: 'center', borderTopWidth: 1, borderTopColor: '#222222' },
  footerText: { color: '#6b7280', fontSize: 11 },
  footerBrand: { color: '#C266FE', fontWeight: '800' },
});
