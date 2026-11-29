/**
 * On-device vocal / instrumental separation engine.
 *
 * Uses ONNX Runtime Mobile with UVR MDX-Net chunking. Model weights are
 * downloaded and SHA-256 verified by the model manager before inference.
 */
import * as FileSystem from 'expo-file-system';
import { InferenceSession, Tensor } from 'onnxruntime-react-native';
import { Platform } from 'react-native';

import type {
  CancelResult,
  DeleteJobOptions,
  EngineCapabilities,
  EngineError,
  Job,
  JobEvent,
  PrepareResult,
  SeparationEngine,
  SeparationOptions,
  SeparationRequest,
  StemArtifact,
} from '../../../engine/contract';
import {
  chunkToSpectrogram,
  decodeToStereo,
  fileUriToPath,
  persistInputFile,
  safeFileName,
  spectrogramToChunk,
  writeWav16,
} from './audio';
import { DEFAULT_MODEL_PACKS, type ModelPack } from './modelCatalog';
import type { ModelManager } from './modelManager';

const ENGINE_VERSION = '1.0.0-onnx-uvr';
const MODE = 'vocal_instrumental';
const APP_DIR =
  FileSystem.documentDirectory ??
  FileSystem.cacheDirectory ??
  'file:///motf/';
const INPUT_DIR = `${APP_DIR}motf-inputs/`;
const OUTPUT_DIR = `${APP_DIR}motf-output/`;
const STATE_FILE = `${APP_DIR}motf-projects.json`;

const STEMS = [
  { name: 'vocals', label: 'Vocals', fileName: 'vocals.wav' },
  { name: 'instrumental', label: 'Instrumental', fileName: 'instrumental.wav' },
] as const;

class CancelledError extends Error {
  constructor() {
    super('Project cancelled.');
    this.name = 'CancelledError';
  }
}

function nowIso(): string {
  return new Date().toISOString();
}

function toEngineError(error: unknown, code = 'INFERENCE_FAILED'): EngineError {
  return {
    code,
    message: error instanceof Error ? error.message : String(error),
    recoverable: true,
  };
}

function extensionFrom(uri: string): string {
  const match = /\.[a-zA-Z0-9]{2,5}(?:[?#].*)?$/.exec(uri);
  return match ? match[0].replace(/[?#].*$/, '') : '.wav';
}

export class OnnxSeparationEngine implements SeparationEngine {
  private jobs = new Map<string, Job>();
  private listeners = new Map<string, Set<(event: JobEvent) => void>>();
  private sessions = new Map<string, InferenceSession>();
  private cancelled = new Set<string>();
  private loadPromise: Promise<void> | null = null;

  constructor(private readonly modelManager: ModelManager) {}

  private ensureLoaded(): Promise<void> {
    if (!this.loadPromise) this.loadPromise = this.loadState();
    return this.loadPromise;
  }

  private async loadState(): Promise<void> {
    try {
      await FileSystem.makeDirectoryAsync(INPUT_DIR, { intermediates: true });
      await FileSystem.makeDirectoryAsync(OUTPUT_DIR, { intermediates: true });
      const raw = await FileSystem.readAsStringAsync(STATE_FILE, {
        encoding: FileSystem.EncodingType.UTF8,
      });
      const saved = JSON.parse(raw) as Job[];
      for (const job of saved) {
        if (['pending', 'preparing', 'running', 'exporting'].includes(job.status)) {
          job.status = 'cancelled';
          job.message = 'Interrupted by app restart. Run the separation again.';
          job.updatedAt = nowIso();
        }
        this.jobs.set(job.id, job);
      }
    } catch {
      // Missing or corrupt state is safe to ignore.
    }
  }

  private async saveState(): Promise<void> {
    try {
      await FileSystem.writeAsStringAsync(
        STATE_FILE,
        JSON.stringify(Array.from(this.jobs.values())),
        { encoding: FileSystem.EncodingType.UTF8 }
      );
    } catch {
      // State persistence is best effort; separation can still complete.
    }
  }

  private emit(job: Job, type: JobEvent['type'] = 'job_updated'): void {
    const listeners = this.listeners.get(job.id);
    if (!listeners) return;
    for (const listener of listeners) listener({ type, job });
  }

  private async updateJob(
    jobId: string,
    patch: Partial<Job>,
    eventType: JobEvent['type'] = 'job_updated'
  ): Promise<Job> {
    const current = this.jobs.get(jobId);
    if (!current) throw new Error(`Unknown project: ${jobId}`);
    const next: Job = { ...current, ...patch, updatedAt: nowIso() };
    this.jobs.set(jobId, next);
    await this.saveState();
    this.emit(next, eventType);
    return next;
  }

  private assertActive(jobId: string): void {
    if (this.cancelled.has(jobId)) throw new CancelledError();
  }

  async getCapabilities(): Promise<EngineCapabilities> {
    await this.ensureLoaded();
    const pack = await this.modelManager.getPackForMode(MODE);
    const available = pack?.status === 'installed' && Boolean(pack.localUri);
    return {
      engineVersion: ENGINE_VERSION,
      platform: Platform.OS === 'android' ? 'android' : 'ios',
      offline: true,
      runtimes: ['onnxruntime-mobile'],
      accelerators: ['cpu'],
      maxInputMinutes: 10,
      modes: [
        {
          id: MODE,
          label: 'Vocals / Instrumental',
          description: 'Separate a song into vocals and instrumental with an on-device model.',
          expectedStems: ['vocals', 'instrumental'],
          available,
          unavailableReason: available
            ? undefined
            : 'Download and verify the vocal/instrumental model pack in Settings.',
          modelIds: DEFAULT_MODEL_PACKS.filter((p) => p.mode === MODE).map((p) => p.id),
          estimatedSpeed: 'slow',
        },
      ],
    };
  }

  async prepare(mode: string, options?: SeparationOptions): Promise<PrepareResult> {
    await this.ensureLoaded();
    if (mode !== MODE) {
      return {
        ok: false,
        error: {
          code: 'UNSUPPORTED_MODE',
          message: `Mode ${mode} is not implemented.`,
          recoverable: false,
        },
      };
    }
    const pack = await this.modelManager.getPackForMode(mode);
    if (!pack || pack.status !== 'installed' || !pack.localUri) {
      return {
        ok: false,
        error: {
          code: 'MODEL_NOT_FOUND',
          message: 'Download and verify the model pack before separation.',
          recoverable: true,
        },
      };
    }
    try {
      await this.getSession(pack);
      return {
        ok: true,
        modelId: pack.id,
        warnings: options?.outputFormat && options.outputFormat !== 'wav'
          ? ['Only WAV output is supported in this build.']
          : undefined,
      };
    } catch (error) {
      return { ok: false, error: toEngineError(error, 'MODEL_LOAD_FAILED') };
    }
  }

  async startJob(request: SeparationRequest): Promise<Job> {
    await this.ensureLoaded();
    if (request.mode !== MODE) {
      throw new Error(`Mode ${request.mode} is not implemented.`);
    }
    const pack = await this.modelManager.getPackForMode(request.mode);
    if (!pack || pack.status !== 'installed' || !pack.localUri) {
      throw new Error('Model pack is not installed. Download it in Settings first.');
    }

    const id =
      request.jobId ??
      `project-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    this.cancelled.delete(id);
    const displayName = request.displayName?.trim() || 'Untitled audio';
    const persistedInput = await persistInputFile(
      request.inputUri,
      INPUT_DIR,
      `${id}${extensionFrom(request.inputUri)}`
    );
    const outputDir = outputDirForJob(id);

    const job: Job = {
      id,
      inputUri: persistedInput,
      displayName,
      mode: request.mode,
      status: 'pending',
      progress: 0,
      stage: 'import',
      message: 'Queued for on-device separation.',
      createdAt: nowIso(),
      updatedAt: nowIso(),
      outputDir,
      stems: [],
      warnings:
        request.options?.outputFormat && request.options.outputFormat !== 'wav'
          ? ['Only WAV output is supported in this build.']
          : undefined,
    };
    this.jobs.set(id, job);
    await this.saveState();
    this.emit(job);

    void this.runJob(id, pack, request.options).catch((error) => {
      // runJob handles terminal state; this prevents unhandled rejections.
      if (!(error instanceof CancelledError)) console.warn(error);
    });
    return job;
  }

  async getJob(jobId: string): Promise<Job | null> {
    await this.ensureLoaded();
    return this.jobs.get(jobId) ?? null;
  }

  async listJobs(): Promise<Job[]> {
    await this.ensureLoaded();
    return Array.from(this.jobs.values()).sort((a, b) =>
      a.createdAt < b.createdAt ? 1 : -1
    );
  }

  async cancelJob(jobId: string): Promise<CancelResult> {
    await this.ensureLoaded();
    const job = this.jobs.get(jobId);
    if (!job) {
      return {
        ok: false,
        jobId,
        status: 'failed',
        error: { code: 'PROJECT_NOT_FOUND', message: 'Project not found.', recoverable: false },
      };
    }
    if (['completed', 'failed', 'cancelled'].includes(job.status)) {
      return { ok: false, jobId, status: job.status };
    }
    this.cancelled.add(jobId);
    const updated = await this.updateJob(jobId, {
      status: 'cancelled',
      message: 'Cancelled.',
    }, 'job_cancelled');
    return { ok: true, jobId, status: updated.status };
  }

  async deleteJob(jobId: string, options?: DeleteJobOptions): Promise<void> {
    await this.ensureLoaded();
    const job = this.jobs.get(jobId);
    if (!job) return;
    if (options?.deleteOutputFiles !== false) {
      for (const stem of job.stems) {
        await FileSystem.deleteAsync(stem.uri, { idempotent: true }).catch(() => undefined);
      }
    }
    this.jobs.delete(jobId);
    this.cancelled.add(jobId);
    await this.saveState();
  }

  subscribe(jobId: string, onEvent: (event: JobEvent) => void): () => void {
    let listeners = this.listeners.get(jobId);
    if (!listeners) {
      listeners = new Set();
      this.listeners.set(jobId, listeners);
    }
    listeners.add(onEvent);
    return () => {
      listeners?.delete(onEvent);
    };
  }

  private async getSession(pack: ModelPack): Promise<InferenceSession> {
    const existing = this.sessions.get(pack.id);
    if (existing) return existing;
    if (!pack.localUri) throw new Error('Model pack has no local URI.');

    const session = await InferenceSession.create(fileUriToPath(pack.localUri), {
      executionProviders: ['cpu'],
      graphOptimizationLevel: 'all',
      intraOpNumThreads: 2,
      interOpNumThreads: 1,
      freeDimensionOverrides: { batch_size: 1 },
    });
    this.sessions.set(pack.id, session);
    return session;
  }

  private async runJob(
    jobId: string,
    pack: ModelPack,
    options?: SeparationOptions
  ): Promise<void> {
    const params = { ...pack.params, sampleRate: options?.sampleRate ?? pack.params.sampleRate };
    try {
      this.assertActive(jobId);
      await this.updateJob(jobId, {
        status: 'preparing',
        progress: 0.03,
        stage: 'decode',
        message: 'Decoding audio on device...',
        startedAt: nowIso(),
      });

      const decoded = await decodeToStereo(
        (await this.getJob(jobId))?.inputUri ?? '',
        params.sampleRate
      );
      this.assertActive(jobId);
      await this.updateJob(jobId, {
        progress: 0.1,
        stage: 'model_load',
        message: 'Loading verified model...',
      });

      const session = await this.getSession(pack);
      this.assertActive(jobId);

      const { nFft, hopLength, dimT, trim, chunkSize, compensate } = params;
      const genSize = chunkSize - 2 * trim;
      if (genSize <= 0) throw new Error('Invalid model chunking parameters.');

      const pad =
        genSize + trim - (decoded.left.length % genSize);
      const mixtureLength = trim + decoded.left.length + pad;
      const mixtureLeft = new Float32Array(mixtureLength);
      const mixtureRight = new Float32Array(mixtureLength);
      mixtureLeft.set(decoded.left, trim);
      mixtureRight.set(decoded.right, trim);

      const result = new Float32Array(2 * mixtureLength);
      const divider = new Float32Array(mixtureLength);
      const totalChunks = Math.ceil(mixtureLength / genSize);

      await this.updateJob(jobId, {
        status: 'running',
        progress: 0.14,
        stage: 'inference',
        message: `Separating ${totalChunks} chunks on device...`,
      });

      for (let chunkIndex = 0; chunkIndex < totalChunks; chunkIndex += 1) {
        this.assertActive(jobId);
        const start = chunkIndex * genSize;
        const end = Math.min(start + chunkSize, mixtureLength);
        const actualLength = end - start;
        const leftChunk = new Float32Array(chunkSize);
        const rightChunk = new Float32Array(chunkSize);
        leftChunk.set(mixtureLeft.subarray(start, end));
        rightChunk.set(mixtureRight.subarray(start, end));

        const spectrogram = chunkToSpectrogram({ left: leftChunk, right: rightChunk }, params);
        const inputTensor = new Tensor('float32', spectrogram, [
          1,
          4,
          params.dimF,
          params.dimT,
        ]);
        let outputTensor: Tensor | undefined;
        try {
          const outputs = await session.run(
            { [params.inputName]: inputTensor },
            [params.outputName]
          );
          outputTensor = outputs[params.outputName] as Tensor | undefined;
          if (!outputTensor) throw new Error('Model returned no output tensor.');
          const outputData = outputTensor.data as Float32Array;
          if (outputData.length < 4 * params.dimF * params.dimT) {
            throw new Error('Model output tensor has an unexpected size.');
          }

          const predicted = spectrogramToChunk(outputData, params, chunkSize);
          const resultOffsetLeft = start;
          const resultOffsetRight = mixtureLength + start;
          for (let i = 0; i < actualLength; i += 1) {
            result[resultOffsetLeft + i] += predicted.left[i];
            result[resultOffsetRight + i] += predicted.right[i];
            divider[start + i] += 1;
          }
        } finally {
          inputTensor.dispose();
          outputTensor?.dispose();
        }

        const progress = 0.14 + (0.68 * (chunkIndex + 1)) / totalChunks;
        await this.updateJob(jobId, {
          progress,
          message: `Separating chunk ${chunkIndex + 1} of ${totalChunks}`,
        });
      }

      this.assertActive(jobId);
      const instrumentalLeft = new Float32Array(decoded.left.length);
      const instrumentalRight = new Float32Array(decoded.right.length);
      const vocalsLeft = new Float32Array(decoded.left.length);
      const vocalsRight = new Float32Array(decoded.right.length);
      for (let i = 0; i < decoded.left.length; i += 1) {
        const sourceIndex = trim + i;
        const divisorL = divider[sourceIndex] || 1;
        const divisorR = divider[sourceIndex] || 1;
        instrumentalLeft[i] = (result[sourceIndex] / divisorL) * compensate;
        instrumentalRight[i] =
          (result[mixtureLength + sourceIndex] / divisorR) * compensate;
        vocalsLeft[i] = decoded.left[i] - instrumentalLeft[i];
        vocalsRight[i] = decoded.right[i] - instrumentalRight[i];
      }

      await this.updateJob(jobId, {
        progress: 0.88,
        stage: 'postprocess',
        message: 'Rendering stem files...',
      });

      const waveforms: Record<string, { left: Float32Array; right: Float32Array }> = {
        vocals: { left: vocalsLeft, right: vocalsRight },
        instrumental: { left: instrumentalLeft, right: instrumentalRight },
      };
      await FileSystem.makeDirectoryAsync(outputDirForJob(jobId, options), {
        intermediates: true,
      });

      const stems: StemArtifact[] = [];
      const outputDir = outputDirForJob(jobId, options);
      for (const stem of STEMS) {
        this.assertActive(jobId);
        const wave = waveforms[stem.name];
        const uri = `${outputDir}${stem.fileName}`;
        const sizeBytes = await writeWav16(
          uri,
          wave.left,
          wave.right,
          params.sampleRate
        );
        stems.push({
          name: stem.name,
          label: stem.label,
          uri,
          mimeType: 'audio/wav',
          durationSeconds: decoded.durationSeconds,
          sampleRate: params.sampleRate,
          channels: 2,
          sizeBytes,
        });
        await this.updateJob(jobId, {
          progress: 0.9 + (stems.length / STEMS.length) * 0.08,
          stage: 'encode',
          message: `Writing ${stem.label}...`,
          stems: [...stems],
        });
      }

      await this.updateJob(jobId, {
        status: 'completed',
        progress: 1,
        stage: 'finalize',
        message: 'Separation complete. Stems are stored offline.',
        completedAt: nowIso(),
        stems,
      }, 'job_completed');
      this.cancelled.delete(jobId);
    } catch (error) {
      if (error instanceof CancelledError || this.cancelled.has(jobId)) {
        await this.updateJob(jobId, {
          status: 'cancelled',
          message: 'Cancelled.',
        }, 'job_cancelled').catch(() => undefined);
        return;
      }
      const engineError = toEngineError(error);
      await this.updateJob(jobId, {
        status: 'failed',
        message: engineError.message,
        error: engineError,
      }, 'job_failed').catch(() => undefined);
    }
  }
}

function outputDirForJob(jobId: string, _options?: SeparationOptions): string {
  return `${OUTPUT_DIR}${safeFileName(jobId)}/`;
}
