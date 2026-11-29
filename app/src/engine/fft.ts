/**
 * FFT helpers for the UVR MDX pipeline.
 *
 * `fft.js` only supports power-of-two transforms, while UVR uses a 6144-point
 * STFT. This module wraps it with a Bluestein (chirp-z) convolution so both
 * forward and inverse transforms work for arbitrary sizes.
 */
import FFT from 'fft.js';

type Chirp = { re: Float64Array; im: Float64Array };

function makeChirp(size: number, sign: 1 | -1): Chirp {
  const re = new Float64Array(size);
  const im = new Float64Array(size);
  const scale = (sign * Math.PI) / size;
  for (let i = 0; i < size; i += 1) {
    const angle = scale * i * i;
    re[i] = Math.cos(angle);
    im[i] = Math.sin(angle);
  }
  return { re, im };
}

function complexMultiply(
  out: number[],
  outOffset: number,
  ar: number,
  ai: number,
  br: number,
  bi: number
): void {
  out[outOffset] = ar * br - ai * bi;
  out[outOffset + 1] = ar * bi + ai * br;
}

/**
 * Complex DFT for arbitrary `size` using Bluestein's algorithm and a
 * power-of-two convolution FFT.
 */
export class BluesteinFFT {
  readonly size: number;
  private readonly convSize: number;
  private readonly fft: FFT;
  private readonly forwardPre: Chirp;
  private readonly forwardPost: Chirp;
  private readonly inversePre: Chirp;
  private readonly inversePost: Chirp;
  private readonly forwardKernel: number[];
  private readonly inverseKernel: number[];
  private readonly work: number[];
  private readonly freq: number[];
  private readonly conv: number[];

  constructor(size: number) {
    if (!Number.isInteger(size) || size < 2) {
      throw new Error(`Invalid FFT size: ${size}`);
    }
    this.size = size;

    let convSize = 1;
    while (convSize < 2 * size - 1) convSize <<= 1;
    this.convSize = convSize;
    this.fft = new FFT(convSize);

    this.forwardPre = makeChirp(size, -1);
    this.forwardPost = makeChirp(size, -1);
    this.inversePre = makeChirp(size, 1);
    this.inversePost = makeChirp(size, 1);

    this.forwardKernel = this.buildKernel(1);
    this.inverseKernel = this.buildKernel(-1);
    this.work = this.fft.createComplexArray();
    this.freq = this.fft.createComplexArray();
    this.conv = this.fft.createComplexArray();
  }

  private buildKernel(sign: 1 | -1): number[] {
    const kernel = this.fft.createComplexArray();
    kernel[0] = 1;
    for (let m = 1; m < this.size; m += 1) {
      const angle = ((sign * Math.PI) / this.size) * m * m;
      const re = Math.cos(angle);
      const im = Math.sin(angle);
      kernel[2 * m] = re;
      kernel[2 * m + 1] = im;
      kernel[2 * (this.convSize - m)] = re;
      kernel[2 * (this.convSize - m) + 1] = im;
    }
    const spectrum = this.fft.createComplexArray();
    this.fft.transform(spectrum, kernel);
    return spectrum;
  }

  /** Forward DFT, unnormalized. `data`/`out` are interleaved [re, im, ...]. */
  transform(out: number[], data: ArrayLike<number>): void {
    this.convolve(out, data, this.forwardPre, this.forwardPost, this.forwardKernel, false);
  }

  /** Inverse DFT, normalized by `size`. `data`/`out` are interleaved. */
  inverseTransform(out: number[], data: ArrayLike<number>): void {
    this.convolve(out, data, this.inversePre, this.inversePost, this.inverseKernel, true);
  }

  private convolve(
    out: number[],
    data: ArrayLike<number>,
    pre: Chirp,
    post: Chirp,
    kernel: number[],
    isInverse: boolean
  ): void {
    this.work.fill(0);
    for (let i = 0; i < this.size; i += 1) {
      complexMultiply(
        this.work,
        2 * i,
        data[2 * i],
        data[2 * i + 1],
        pre.re[i],
        pre.im[i]
      );
    }

    this.fft.transform(this.freq, this.work);
    for (let i = 0; i < this.conv.length; i += 2) {
      complexMultiply(
        this.conv,
        i,
        this.freq[i],
        this.freq[i + 1],
        kernel[i],
        kernel[i + 1]
      );
    }

    this.fft.inverseTransform(this.work, this.conv);
    const scale = isInverse ? 1 / this.size : 1;
    for (let k = 0; k < this.size; k += 1) {
      const re = this.work[2 * k] * scale;
      const im = this.work[2 * k + 1] * scale;
      complexMultiply(out, 2 * k, re, im, post.re[k], post.im[k]);
    }
  }
}

export function hannWindow(length: number, periodic = true): Float64Array {
  const window = new Float64Array(length);
  const divisor = periodic ? length : length - 1;
  for (let i = 0; i < length; i += 1) {
    window[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / divisor);
  }
  return window;
}

function reflectIndex(index: number, length: number): number {
  if (length <= 1) return 0;
  const period = 2 * (length - 1);
  let wrapped = index % period;
  if (wrapped < 0) wrapped += period;
  return wrapped < length ? wrapped : period - wrapped;
}

export interface StereoSpectrogram {
  /** Interleaved model layout: [L.re, R.re, L.im, R.im, freq, frame]. */
  data: Float32Array;
  frames: number;
}

/**
 * Center-padded STFT matching UVR/torch layout for stereo audio.
 *
 * Output shape is `[4, dimF, frames]`, where channel pairs are ordered as
 * left-real, right-real, left-imag, right-imag (matching the ONNX graph).
 */
export function stftStereo(
  left: Float32Array,
  right: Float32Array,
  nFft: number,
  hopLength: number,
  dimF: number
): StereoSpectrogram {
  if (left.length !== right.length) throw new Error('Stereo channels must have equal length.');
  // torch.stft(..., center=True) pads n_fft/2 on each side, so the frame
  // count is 1 + floor(length / hop).
  const frames = 1 + Math.floor(left.length / hopLength);
  const data = new Float32Array(4 * dimF * frames);
  const fft = new BluesteinFFT(nFft);
  const frameInput = new Array(2 * nFft).fill(0);
  const frameSpectrum = new Array(2 * nFft).fill(0);
  const window = hannWindow(nFft, true);
  const pad = Math.floor(nFft / 2);

  for (let frame = 0; frame < frames; frame += 1) {
    const start = frame * hopLength - pad;
    for (let i = 0; i < nFft; i += 1) {
      const sourceIndex = reflectIndex(start + i, left.length);
      const weighted = window[i];
      frameInput[2 * i] = left[sourceIndex] * weighted;
      frameInput[2 * i + 1] = right[sourceIndex] * weighted;
    }
    fft.transform(frameSpectrum, frameInput);

    // Unpack two real FFTs from one complex FFT. `frameInput` holds
    // left + i*right, so FFT(left) and FFT(right) are recovered from Z[k]
    // and conj(Z[-k]).
    for (let bin = 0; bin < dimF; bin += 1) {
      const k = 2 * bin;
      const mirror = 2 * (nFft - bin) % (2 * nFft);
      const zRe = frameSpectrum[k];
      const zIm = frameSpectrum[k + 1];
      const mirrorRe = frameSpectrum[mirror];
      const mirrorIm = frameSpectrum[mirror + 1];

      const leftRe = (zRe + mirrorRe) / 2;
      const leftIm = (zIm - mirrorIm) / 2;
      const rightRe = (zIm + mirrorIm) / 2;
      const rightIm = (mirrorRe - zRe) / 2;

      const plane = dimF * frames;
      const offset = bin * frames + frame;
      data[offset] = leftRe;
      data[offset + plane] = rightRe;
      data[offset + 2 * plane] = leftIm;
      data[offset + 3 * plane] = rightIm;
    }
  }

  return { data, frames };
}

export interface StereoWaveform {
  left: Float32Array;
  right: Float32Array;
}

/** Inverse STFT matching UVR/torch center overlap-add reconstruction. */
export function istftStereo(
  spectrogram: Float32Array,
  frames: number,
  nFft: number,
  hopLength: number,
  dimF: number,
  targetLength?: number
): StereoWaveform {
  const outputLength = targetLength ?? hopLength * Math.max(0, frames - 1);
  const left = new Float32Array(outputLength);
  const right = new Float32Array(outputLength);
  const windowSum = new Float64Array(outputLength);
  const fft = new BluesteinFFT(nFft);
  const fullSpectrum = new Array(2 * nFft).fill(0);
  const frameWave = new Array(2 * nFft).fill(0);
  const window = hannWindow(nFft, true);
  const pad = Math.floor(nFft / 2);
  const bins = Math.min(dimF, nFft / 2 + 1);

  for (let frame = 0; frame < frames; frame += 1) {
    fullSpectrum.fill(0);
    for (let bin = 0; bin < bins; bin += 1) {
      const plane = dimF * frames;
      const offset = bin * frames + frame;
      const lRe = spectrogram[offset];
      const rRe = spectrogram[offset + plane];
      const lIm = spectrogram[offset + 2 * plane];
      const rIm = spectrogram[offset + 3 * plane];

      // Pack FFT(left) + i*FFT(right) into one complex spectrum. The mirror
      // bin uses conj(A[k]) + i*conj(B[k]), not conj(Z[k]).
      const zRe = lRe - rIm;
      const zIm = lIm + rRe;
      fullSpectrum[2 * bin] = zRe;
      fullSpectrum[2 * bin + 1] = zIm;
      if (bin > 0 && bin < nFft / 2) {
        fullSpectrum[2 * (nFft - bin)] = lRe + rIm;
        fullSpectrum[2 * (nFft - bin) + 1] = rRe - lIm;
      }
    }

    fft.inverseTransform(frameWave, fullSpectrum);
    const start = frame * hopLength - pad;
    for (let i = 0; i < nFft; i += 1) {
      const outputIndex = start + i;
      if (outputIndex < 0 || outputIndex >= outputLength) continue;
      const weighted = window[i];
      left[outputIndex] += frameWave[2 * i] * weighted;
      right[outputIndex] += frameWave[2 * i + 1] * weighted;
      windowSum[outputIndex] += weighted * weighted;
    }
  }

  for (let i = 0; i < outputLength; i += 1) {
    const denominator = windowSum[i] > 1e-8 ? windowSum[i] : 1;
    left[i] /= denominator;
    right[i] /= denominator;
  }

  return { left, right };
}
