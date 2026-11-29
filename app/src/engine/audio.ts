/** Audio decode, WAV export, and file helpers for on-device separation. */
import * as FileSystem from 'expo-file-system';
import { decodeAudioData } from 'react-native-audio-api';

import { bytesToBase64 } from './binary';
import { istftStereo, stftStereo, type StereoWaveform } from './fft';
import type { ModelRuntimeParams } from './modelCatalog';

export interface DecodedStereo {
  left: Float32Array;
  right: Float32Array;
  sampleRate: number;
  durationSeconds: number;
}

function resample(input: Float32Array, fromRate: number, toRate: number): Float32Array {
  if (fromRate === toRate) return input;
  const outputLength = Math.max(1, Math.round((input.length * toRate) / fromRate));
  const output = new Float32Array(outputLength);
  const ratio = fromRate / toRate;
  for (let i = 0; i < outputLength; i += 1) {
    const sourcePosition = i * ratio;
    const index = Math.floor(sourcePosition);
    const fraction = sourcePosition - index;
    const a = input[Math.min(index, input.length - 1)] ?? 0;
    const b = input[Math.min(index + 1, input.length - 1)] ?? 0;
    output[i] = a + (b - a) * fraction;
  }
  return output;
}

/** Decode any local audio URI to stereo Float32 at the model sample rate. */
export async function decodeToStereo(
  uri: string,
  targetSampleRate = 44100
): Promise<DecodedStereo> {
  const buffer = await decodeAudioData(uri, targetSampleRate);
  if (!buffer || buffer.length === 0) {
    throw new Error('The selected audio file could not be decoded.');
  }

  const channelCount = buffer.numberOfChannels;
  if (channelCount < 1) throw new Error('Decoded audio has no channels.');

  const rawLeft = new Float32Array(buffer.getChannelData(0));
  const rawRight =
    channelCount >= 2 ? new Float32Array(buffer.getChannelData(1)) : rawLeft;

  const sourceRate = buffer.sampleRate || targetSampleRate;
  const left = resample(rawLeft, sourceRate, targetSampleRate);
  const right = resample(rawRight, sourceRate, targetSampleRate);

  return {
    left,
    right,
    sampleRate: targetSampleRate,
    durationSeconds: left.length / targetSampleRate,
  };
}

/** Convert a decoded stereo chunk to the ONNX UVR spectrogram layout. */
export function chunkToSpectrogram(
  chunk: StereoWaveform,
  params: ModelRuntimeParams
): Float32Array {
  const spectrogram = stftStereo(
    chunk.left,
    chunk.right,
    params.nFft,
    params.hopLength,
    params.dimF
  );
  if (spectrogram.frames !== params.dimT) {
    throw new Error(
      `Unexpected STFT frame count ${spectrogram.frames}; expected ${params.dimT}.`
    );
  }

  // UVR zeroes the first three frequency bins before inference.
  const plane = params.dimF * params.dimT;
  for (let bin = 0; bin < 3; bin += 1) {
    for (let frame = 0; frame < params.dimT; frame += 1) {
      const offset = bin * params.dimT + frame;
      spectrogram.data[offset] = 0;
      spectrogram.data[offset + plane] = 0;
      spectrogram.data[offset + 2 * plane] = 0;
      spectrogram.data[offset + 3 * plane] = 0;
    }
  }
  return spectrogram.data;
}

/** Reconstruct a stereo waveform from UVR model output. */
export function spectrogramToChunk(
  data: Float32Array,
  params: ModelRuntimeParams,
  targetLength: number
): StereoWaveform {
  return istftStereo(
    data,
    params.dimT,
    params.nFft,
    params.hopLength,
    params.dimF,
    targetLength
  );
}

/** Encode stereo Float32 PCM as 16-bit WAV bytes. */
export function encodeWav16(
  left: Float32Array,
  right: Float32Array,
  sampleRate: number
): Uint8Array {
  const channels = 2;
  const frames = Math.max(left.length, right.length);
  const dataBytes = frames * channels * 2;
  const bytes = new Uint8Array(44 + dataBytes);
  const view = new DataView(bytes.buffer);

  const writeText = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i += 1) bytes[offset + i] = text.charCodeAt(i);
  };

  writeText(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeText(8, 'WAVE');
  writeText(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * channels * 2, true);
  view.setUint16(32, channels * 2, true);
  view.setUint16(34, 16, true);
  writeText(36, 'data');
  view.setUint32(40, dataBytes, true);

  let offset = 44;
  for (let i = 0; i < frames; i += 1) {
    for (const channel of [left, right]) {
      const sample = Math.max(-1, Math.min(1, channel[i] ?? 0));
      view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
      offset += 2;
    }
  }
  return bytes;
}

export async function writeWav16(
  uri: string,
  left: Float32Array,
  right: Float32Array,
  sampleRate: number
): Promise<number> {
  const bytes = encodeWav16(left, right, sampleRate);
  await FileSystem.writeAsStringAsync(uri, bytesToBase64(bytes), {
    encoding: FileSystem.EncodingType.Base64,
  });
  return bytes.length;
}

export function fileUriToPath(uri: string): string {
  if (!uri.startsWith('file://')) return uri;
  return decodeURIComponent(uri.slice('file://'.length));
}

export function safeFileName(name: string): string {
  const cleaned = name
    .replace(/\.[^./\\]+$/, '')
    .replace(/[^a-zA-Z0-9-_]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  return cleaned || 'stem';
}

/** Copy a picked file into app-managed storage so the URI remains readable. */
export async function persistInputFile(
  inputUri: string,
  directory: string,
  fileName: string
): Promise<string> {
  await FileSystem.makeDirectoryAsync(directory, { intermediates: true });
  const destination = `${directory}${fileName}`;
  try {
    await FileSystem.copyAsync({ from: inputUri, to: destination });
    return destination;
  } catch {
    // Some document providers only expose a cache copy. Use it directly.
    return inputUri;
  }
}
