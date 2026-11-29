/**
 * Model pack manager.
 *
 * The default manager downloads real ONNX weights into app-managed storage,
 * verifies SHA-256 before marking a pack installed, and keeps weights out of
 * git. A mock manager remains available only for explicit UI development.
 */
import * as Crypto from 'expo-crypto';
import * as FileSystem from 'expo-file-system';

import { base64ToBytes } from './binary';
import {
  cloneModelPack,
  DEFAULT_MODEL_PACKS,
  type ModelPack,
  type ModelPackStatus,
} from './modelCatalog';

export type { ModelPack, ModelPackStatus } from './modelCatalog';

export type ModelManagerEvent =
  | { type: 'pack_updated'; pack: ModelPack }
  | { type: 'packs_changed'; packs: ModelPack[] };

export interface ModelManager {
  listPacks(): Promise<ModelPack[]>;
  getPack(packId: string): Promise<ModelPack | null>;
  getPackForMode(mode: string): Promise<ModelPack | null>;
  downloadPack(packId: string): Promise<ModelPack>;
  verifyPack(packId: string): Promise<ModelPack>;
  deletePack(packId: string): Promise<ModelPack>;
  subscribe(listener: (event: ModelManagerEvent) => void): () => void;
}

const MODELS_DIR = `${FileSystem.documentDirectory}motf-models/`;
const STATE_FILE = `${MODELS_DIR}installed.json`;
const HASH_CHUNK_BYTES = 4 * 1024 * 1024;

function nowIso(): string {
  return new Date().toISOString();
}

function sha256FromChecksum(checksum: string): string {
  return checksum.startsWith('sha256:') ? checksum.slice(7) : checksum;
}

function modelPath(pack: ModelPack): string {
  return `${MODELS_DIR}${pack.fileName}`;
}

function isInstalledState(pack: ModelPack): boolean {
  return pack.status === 'installed' && Boolean(pack.localUri);
}

/**
 * Reads a file in chunks and computes SHA-256 with Expo Crypto. This avoids
 * holding a ~89 MB base64 string for the 64 MB model in memory at once.
 */
async function sha256File(uri: string): Promise<string> {
  const info = await FileSystem.getInfoAsync(uri);
  if (!info.exists) throw new Error(`Model file not found: ${uri}`);

  const bytes = new Uint8Array(info.size);
  let offset = 0;
  while (offset < info.size) {
    const length = Math.min(HASH_CHUNK_BYTES, info.size - offset);
    const encoded = await FileSystem.readAsStringAsync(uri, {
      encoding: FileSystem.EncodingType.Base64,
      position: offset,
      length,
    });
    bytes.set(base64ToBytes(encoded), offset);
    offset += length;
  }

  const digest = await Crypto.digest(Crypto.CryptoDigestAlgorithm.SHA256, bytes);
  const digestBytes = new Uint8Array(digest);
  let hex = '';
  for (const byte of digestBytes) hex += byte.toString(16).padStart(2, '0');
  return hex;
}

export class FileSystemModelManager implements ModelManager {
  private packs: Map<string, ModelPack>;
  private listeners = new Set<(event: ModelManagerEvent) => void>();
  private loadPromise: Promise<void> | null = null;

  constructor(initialPacks: ModelPack[] = DEFAULT_MODEL_PACKS) {
    this.packs = new Map(initialPacks.map((p) => [p.id, cloneModelPack(p)]));
  }

  private ensureLoaded(): Promise<void> {
    if (!this.loadPromise) this.loadPromise = this.loadState();
    return this.loadPromise;
  }

  private async loadState(): Promise<void> {
    try {
      await FileSystem.makeDirectoryAsync(MODELS_DIR, { intermediates: true });
      const raw = await FileSystem.readAsStringAsync(STATE_FILE, {
        encoding: FileSystem.EncodingType.UTF8,
      });
      const saved = JSON.parse(raw) as ModelPack[];
      for (const stored of saved) {
        const current = this.packs.get(stored.id);
        if (!current || !isInstalledState(stored)) continue;
        const info = await FileSystem.getInfoAsync(modelPath(current));
        if (info.exists && info.size === current.sizeBytes) {
          current.status = 'installed';
          current.progress = 1;
          current.installedAt = stored.installedAt ?? nowIso();
          current.localUri = modelPath(current);
          current.message = 'Installed and verified. Ready for offline separation.';
          this.packs.set(current.id, current);
        }
      }
    } catch {
      // Missing/corrupt state means packs need to be verified again.
    }
  }

  private async saveState(): Promise<void> {
    await FileSystem.makeDirectoryAsync(MODELS_DIR, { intermediates: true });
    await FileSystem.writeAsStringAsync(
      STATE_FILE,
      JSON.stringify(Array.from(this.packs.values())),
      { encoding: FileSystem.EncodingType.UTF8 }
    );
  }

  async listPacks(): Promise<ModelPack[]> {
    await this.ensureLoaded();
    return Array.from(this.packs.values()).map(cloneModelPack);
  }

  async getPack(packId: string): Promise<ModelPack | null> {
    await this.ensureLoaded();
    const pack = this.packs.get(packId);
    return pack ? cloneModelPack(pack) : null;
  }

  async getPackForMode(mode: string): Promise<ModelPack | null> {
    await this.ensureLoaded();
    const pack = Array.from(this.packs.values()).find((p) => p.mode === mode);
    return pack ? cloneModelPack(pack) : null;
  }

  async downloadPack(packId: string): Promise<ModelPack> {
    await this.ensureLoaded();
    const original = this.requirePack(packId);
    if (original.status === 'downloading' || original.status === 'verifying') {
      return cloneModelPack(original);
    }

    await FileSystem.makeDirectoryAsync(MODELS_DIR, { intermediates: true });
    const finalUri = modelPath(original);
    const tempUri = `${finalUri}.download`;
    try {
      await FileSystem.deleteAsync(tempUri, { idempotent: true });
    } catch {
      // Ignore cleanup errors; the download will overwrite or fail explicitly.
    }

    const pack = cloneModelPack(original);
    pack.status = 'downloading';
    pack.progress = 0;
    pack.localUri = undefined;
    pack.installedAt = undefined;
    pack.message = 'Downloading model pack...';
    this.packs.set(packId, pack);
    this.emitPack(pack);

    try {
      const task = FileSystem.createDownloadResumable(
        pack.downloadUrl,
        tempUri,
        { md5: true },
        ({ totalBytesWritten, totalBytesExpectedToWrite }) => {
          const current = this.packs.get(packId);
          if (!current || current.status !== 'downloading') return;
          current.progress =
            totalBytesExpectedToWrite > 0
              ? Math.min(1, totalBytesWritten / totalBytesExpectedToWrite)
              : 0;
          current.message = `Downloading model pack ${Math.round(current.progress * 100)}%`;
          this.emitPack(current);
        }
      );
      const result = await task.downloadAsync();
      if (!result) throw new Error('Model download did not return a file.');
      if (result.status && result.status < 200) {
        throw new Error(`Model download failed with HTTP ${result.status}.`);
      }

      return await this.installDownloadedFile(packId, tempUri, finalUri);
    } catch (error) {
      await FileSystem.deleteAsync(tempUri, { idempotent: true }).catch(() => undefined);
      const failed = this.requirePack(packId);
      failed.status = 'error';
      failed.progress = 0;
      failed.message = error instanceof Error ? error.message : String(error);
      this.packs.set(packId, failed);
      await this.saveState().catch(() => undefined);
      this.emitPack(failed);
      return cloneModelPack(failed);
    }
  }

  async verifyPack(packId: string): Promise<ModelPack> {
    await this.ensureLoaded();
    const pack = cloneModelPack(this.requirePack(packId));
    const uri = modelPath(pack);
    pack.status = 'verifying';
    pack.progress = 0;
    pack.message = 'Verifying SHA-256 checksum...';
    this.packs.set(packId, pack);
    this.emitPack(pack);

    try {
      const installed = await this.installDownloadedFile(packId, uri, uri);
      return installed;
    } catch (error) {
      const failed = this.requirePack(packId);
      failed.status = 'error';
      failed.progress = 0;
      failed.message = error instanceof Error ? error.message : String(error);
      this.packs.set(packId, failed);
      await this.saveState().catch(() => undefined);
      this.emitPack(failed);
      return cloneModelPack(failed);
    }
  }

  async deletePack(packId: string): Promise<ModelPack> {
    await this.ensureLoaded();
    const pack = cloneModelPack(this.requirePack(packId));
    await FileSystem.deleteAsync(modelPath(pack), { idempotent: true }).catch(() => undefined);
    await FileSystem.deleteAsync(`${modelPath(pack)}.download`, { idempotent: true }).catch(
      () => undefined
    );
    pack.status = 'not_installed';
    pack.progress = 0;
    pack.localUri = undefined;
    pack.installedAt = undefined;
    pack.message = 'Model pack removed. Download required before separation.';
    this.packs.set(packId, pack);
    await this.saveState();
    this.emitPack(pack);
    return cloneModelPack(pack);
  }

  subscribe(listener: (event: ModelManagerEvent) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private async installDownloadedFile(
    packId: string,
    sourceUri: string,
    finalUri: string
  ): Promise<ModelPack> {
    const current = cloneModelPack(this.requirePack(packId));
    const info = await FileSystem.getInfoAsync(sourceUri);
    if (!info.exists) throw new Error('Downloaded model file is missing.');
    if (info.size !== current.sizeBytes) {
      throw new Error(`Unexpected model size ${info.size}; expected ${current.sizeBytes}.`);
    }

    current.status = 'verifying';
    current.progress = 0.5;
    current.message = 'Verifying SHA-256 checksum...';
    this.packs.set(packId, current);
    this.emitPack(current);

    const actual = await sha256File(sourceUri);
    const expected = sha256FromChecksum(current.checksum);
    if (actual !== expected) {
      throw new Error(`Checksum mismatch: expected ${expected}, got ${actual}.`);
    }

    if (sourceUri !== finalUri) {
      await FileSystem.deleteAsync(finalUri, { idempotent: true }).catch(() => undefined);
      await FileSystem.moveAsync({ from: sourceUri, to: finalUri });
    }

    const installed: ModelPack = {
      ...current,
      status: 'installed',
      progress: 1,
      localUri: finalUri,
      installedAt: nowIso(),
      message: 'Installed and verified. Ready for offline separation.',
    };
    this.packs.set(packId, installed);
    await this.saveState();
    this.emitPack(installed);
    return cloneModelPack(installed);
  }

  private requirePack(packId: string): ModelPack {
    const pack = this.packs.get(packId);
    if (!pack) throw new Error(`Unknown model pack: ${packId}`);
    return pack;
  }

  private emitPack(pack: ModelPack): void {
    const snapshot = cloneModelPack(pack);
    for (const listener of this.listeners) {
      listener({ type: 'pack_updated', pack: snapshot });
    }
  }
}

/**
 * Explicit dev-only fallback. Never selected by the app default.
 */
export class MockModelManager implements ModelManager {
  private packs: Map<string, ModelPack>;
  private listeners = new Set<(event: ModelManagerEvent) => void>();

  constructor(initialPacks: ModelPack[] = DEFAULT_MODEL_PACKS) {
    this.packs = new Map(initialPacks.map((p) => [p.id, cloneModelPack(p)]));
  }

  async listPacks(): Promise<ModelPack[]> {
    return Array.from(this.packs.values()).map(cloneModelPack);
  }

  async getPack(packId: string): Promise<ModelPack | null> {
    const pack = this.packs.get(packId);
    return pack ? cloneModelPack(pack) : null;
  }

  async getPackForMode(mode: string): Promise<ModelPack | null> {
    const pack = Array.from(this.packs.values()).find((p) => p.mode === mode);
    return pack ? cloneModelPack(pack) : null;
  }

  async downloadPack(packId: string): Promise<ModelPack> {
    return this.setStatus(packId, 'installed', 'Mock model installed (DEV-ONLY).');
  }

  async verifyPack(packId: string): Promise<ModelPack> {
    return this.setStatus(packId, 'installed', 'Mock checksum verified (DEV-ONLY).');
  }

  async deletePack(packId: string): Promise<ModelPack> {
    return this.setStatus(packId, 'not_installed', 'Mock model removed.');
  }

  subscribe(listener: (event: ModelManagerEvent) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private setStatus(packId: string, status: ModelPackStatus, message: string): ModelPack {
    const pack = this.requirePack(packId);
    pack.status = status;
    pack.progress = status === 'installed' ? 1 : 0;
    pack.message = message;
    pack.installedAt = status === 'installed' ? nowIso() : undefined;
    pack.localUri = status === 'installed' ? `file:///mock/models/${pack.fileName}` : undefined;
    this.packs.set(packId, pack);
    this.emitPack(pack);
    return cloneModelPack(pack);
  }

  private requirePack(packId: string): ModelPack {
    const pack = this.packs.get(packId);
    if (!pack) throw new Error(`Unknown model pack: ${packId}`);
    return pack;
  }

  private emitPack(pack: ModelPack): void {
    const snapshot = cloneModelPack(pack);
    for (const listener of this.listeners) listener({ type: 'pack_updated', pack: snapshot });
  }
}

/** Shared real model manager used by the app. */
export const modelManager: ModelManager = new FileSystemModelManager();

/** Explicit dev-only manager for mock engine tests. */
export const mockModelManager: ModelManager = new MockModelManager();
