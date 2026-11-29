import type {
  CancelResult,
  DeleteJobOptions,
  EngineCapabilities,
  Job,
  JobEvent,
  PrepareResult,
  SeparationEngine,
  SeparationOptions,
  SeparationRequest,
} from '../../../engine/contract';
import { MockSeparationEngine } from './mockEngine';
import { OnnxSeparationEngine } from './onnxSeparationEngine';
import {
  mockModelManager,
  modelManager as realModelManager,
  type ModelManager,
} from './modelManager';
// Legacy local Expo module adapter. It still returns stub responses and is
// only selected with an explicit EXPO_PUBLIC_MOTF_ENGINE=native opt-in.
import { MotfEngineModule } from '../../modules/motf-engine';

export type EngineImpl = 'onnx' | 'mock' | 'native' | 'unimplemented';

const IMPLS: EngineImpl[] = ['onnx', 'mock', 'native', 'unimplemented'];

/**
 * Engine bridge.
 *
 * The default is the real on-device ONNX engine. `mock` is an explicit,
 * dev-only fallback for UI work; `native` is the legacy local Expo module
 * adapter and remains a stub.
 */
const envImpl =
  typeof process !== 'undefined'
    ? (process.env?.EXPO_PUBLIC_MOTF_ENGINE as EngineImpl | undefined)
    : undefined;
export const ENGINE_IMPL: EngineImpl =
  envImpl && IMPLS.includes(envImpl) ? envImpl : 'onnx';
export const USE_MOCK_ENGINE = ENGINE_IMPL === 'mock';
export const ENGINE_LABEL =
  ENGINE_IMPL === 'onnx'
    ? 'OnnxSeparationEngine (on-device UVR MDX-Net)'
    : ENGINE_IMPL === 'mock'
      ? 'MockSeparationEngine (DEV-ONLY)'
      : ENGINE_IMPL === 'native'
        ? 'NativeMotfEngine (legacy stub)'
        : 'UnimplementedEngine';

/** Model manager matching the active engine (mock only for the dev fallback). */
export const modelManager: ModelManager =
  ENGINE_IMPL === 'mock' ? mockModelManager : realModelManager;

export class UnimplementedEngine implements SeparationEngine {
  async getCapabilities(): Promise<EngineCapabilities> {
    return {
      engineVersion: '0.0.0-unimplemented',
      platform: 'ios',
      offline: true,
      runtimes: [],
      accelerators: [],
      modes: [],
    };
  }

  async prepare(_mode: string, _options?: SeparationOptions): Promise<PrepareResult> {
    return {
      ok: false,
      error: {
        code: 'NOT_IMPLEMENTED',
        message: 'Engine implementation is not available.',
        recoverable: false,
      },
    };
  }

  async startJob(_request: SeparationRequest): Promise<Job> {
    throw new Error('Engine implementation is not available.');
  }

  async getJob(_jobId: string): Promise<Job | null> {
    return null;
  }

  async listJobs(): Promise<Job[]> {
    return [];
  }

  async cancelJob(jobId: string): Promise<CancelResult> {
    return {
      ok: false,
      jobId,
      status: 'failed',
      error: {
        code: 'NOT_IMPLEMENTED',
        message: 'Engine implementation is not available.',
        recoverable: false,
      },
    };
  }

  async deleteJob(_jobId: string, _options?: DeleteJobOptions): Promise<void> {
    return;
  }

  subscribe(_jobId: string, _onEvent: (event: JobEvent) => void): () => void {
    return () => {};
  }
}

/** Legacy local Expo module adapter. Kept for compatibility, not the default. */
export class NativeMotfEngine implements SeparationEngine {
  async getCapabilities(): Promise<EngineCapabilities> {
    return MotfEngineModule.getCapabilities();
  }

  async prepare(mode: string, options?: SeparationOptions): Promise<PrepareResult> {
    return MotfEngineModule.prepare(mode, options);
  }

  async startJob(request: SeparationRequest): Promise<Job> {
    return MotfEngineModule.startJob(request);
  }

  async getJob(jobId: string): Promise<Job | null> {
    return MotfEngineModule.getJob(jobId);
  }

  async listJobs(): Promise<Job[]> {
    return MotfEngineModule.listJobs();
  }

  async cancelJob(jobId: string): Promise<CancelResult> {
    return MotfEngineModule.cancelJob(jobId);
  }

  async deleteJob(jobId: string, options?: DeleteJobOptions): Promise<void> {
    return MotfEngineModule.deleteJob(jobId, options);
  }

  subscribe(jobId: string, onEvent: (event: JobEvent) => void): () => void {
    return MotfEngineModule.subscribe(jobId, onEvent);
  }
}

export function createEngine(impl: EngineImpl = ENGINE_IMPL): SeparationEngine {
  if (impl === 'mock') return new MockSeparationEngine(mockModelManager);
  if (impl === 'native') return new NativeMotfEngine();
  if (impl === 'unimplemented') return new UnimplementedEngine();
  return new OnnxSeparationEngine(realModelManager);
}

export const engine: SeparationEngine = createEngine(ENGINE_IMPL);

// Explicit handles useful for tests/dev tooling.
export const nativeEngine: SeparationEngine = new NativeMotfEngine();
export const mockEngine: SeparationEngine = new MockSeparationEngine(mockModelManager);
export const onnxEngine: SeparationEngine = new OnnxSeparationEngine(realModelManager);
