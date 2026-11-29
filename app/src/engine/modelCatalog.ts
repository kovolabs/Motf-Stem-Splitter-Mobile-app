/**
 * Verified mobile model catalog.
 *
 * Model weights are never committed. The app downloads the approved artifact
 * on demand into app-managed storage and verifies its SHA-256 before use.
 */
export type ModelPackStatus =
  | 'not_installed'
  | 'downloading'
  | 'verifying'
  | 'installed'
  | 'error';

export interface ModelRuntimeParams {
  sampleRate: number;
  channels: number;
  inputName: string;
  outputName: string;
  nFft: number;
  hopLength: number;
  dimF: number;
  dimT: number;
  chunkSize: number;
  trim: number;
  overlap: number;
  compensate: number;
  primaryStem: 'instrumental' | 'vocals';
  opset: number;
}

export interface ModelPack {
  id: string;
  mode: string;
  label: string;
  version: string;
  sizeBytes: number;
  checksum: string;
  md5: string;
  license: string;
  licenseUrl: string;
  sourceUrl: string;
  downloadUrl: string;
  fileName: string;
  attribution: string;
  approval: string;
  status: ModelPackStatus;
  progress: number;
  message?: string;
  installedAt?: string;
  localUri?: string;
  params: ModelRuntimeParams;
}

const MODEL_ID = 'uvr-mdx-net-inst-hq-3';
const FILE_NAME = 'UVR-MDX-NET-Inst_HQ_3.onnx';
const SOURCE_URL =
  'https://github.com/TRvlvr/model_repo/releases/download/all_public_uvr_models/UVR-MDX-NET-Inst_HQ_3.onnx';

/**
 * UVR MDX-Net Inst HQ 3.
 *
 * Graph evidence (parsed from the downloaded ONNX artifact):
 * - input: `input`, float32, `[batch_size, 4, 3072, 256]`
 * - output: `output`, float32, `[batch_size, 4, 3072, 256]`
 * - opset 13; operators: Conv, BatchNormalization, Relu, MatMul, Add,
 *   ConvTranspose, Mul, Transpose
 *
 * Runtime evidence:
 * - artifact SHA-256 and size verified locally on 2026-11-29
 * - license text from the UVR model mirror; MIT with attribution required
 * - UVR chunking config identified by model_data_new.json key
 *   `55657dd70583b0fedfba5f67df11d711`
 */
const UVR_INST_HQ_3: ModelPack = {
  id: MODEL_ID,
  mode: 'vocal_instrumental',
  label: 'UVR MDX-Net Inst HQ 3 (Vocals / Instrumental)',
  version: '1.0.0',
  sizeBytes: 66759214,
  checksum: 'sha256:317554b07fe1ea5279a77f2b1520a41ea4b93432560c4ffd08792c30fddf9adc',
  md5: '81452e3891782d67b1ce7fd05d6ac757',
  license: 'MIT (attribution required)',
  licenseUrl:
    'https://huggingface.co/notabilia/uvr5-models/raw/main/UVR-MDX-NET-Inst_HQ_3.LICENSE',
  sourceUrl: SOURCE_URL,
  downloadUrl: SOURCE_URL,
  fileName: FILE_NAME,
  attribution:
    'Ultimate Vocal Remover (Anjok07, KimberleyJSN, UVR community); KUIELab-MDX-Net (Woosung Choi et al., arXiv:2111.12203).',
  approval: 'approved_for_local_validation; store distribution pending device validation',
  status: 'not_installed',
  progress: 0,
  message: 'Download and verify the model pack to enable offline vocal / instrumental separation.',
  params: {
    sampleRate: 44100,
    channels: 2,
    inputName: 'input',
    outputName: 'output',
    nFft: 6144,
    hopLength: 1024,
    dimF: 3072,
    dimT: 256,
    chunkSize: 261120,
    trim: 3072,
    overlap: 0,
    compensate: 1.022,
    primaryStem: 'instrumental',
    opset: 13,
  },
};

export const DEFAULT_MODEL_PACKS: ModelPack[] = [UVR_INST_HQ_3];

export function cloneModelPack(pack: ModelPack): ModelPack {
  return { ...pack, params: { ...pack.params } };
}
