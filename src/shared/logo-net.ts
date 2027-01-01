// A small neural network that says whether two logos are the same one, also after
// changes that the grid of logo.ts does not forgive: other colours, other
// proportions, a word below. Plain arithmetic, no runtime. Pure.
//
// It does not know any service: it turns a logo into 64 numbers, close to those
// of the same logo. So a new service needs its logo, not a new training.
// model/ has the training, which writes model/logo-net.json.

import net from '../../model/logo-net.json' with { type: 'json' };

/** Side of the picture, as in logo.ts. */
const SIDE = 24;
const INPUT_NORM = 40;

const TEXTURE = 0.6;
const SAME_NAME = 0.9;

interface Layer {
  in: number;
  out: number;
  /** Of the square of cells that each output sees: 3 or 1. */
  side: number;
  stride: number;
  /** The layer whose input is added to the result. */
  add: number | null;
  weights: Float32Array;
  bias: readonly number[];
}

/** The weights are stored with 8 bits, and a scale for each output. */
function unpack(layer: { in: number; out: number; side?: number; stride?: number; add?: number | null; scale: number[]; bias: number[]; weights: string }): Layer {
  const bytes = Int8Array.from(atob(layer.weights), (c) => c.charCodeAt(0));
  const each = bytes.length / layer.out;
  const weights = Float32Array.from(bytes, (v, i) => v * layer.scale[Math.floor(i / each)]!);
  return { in: layer.in, out: layer.out, side: layer.side ?? 1, stride: layer.stride ?? 1, add: layer.add ?? null, weights, bias: layer.bias };
}

let layers: { convolutions: Layer[]; output: Layer } | undefined;

/** A convolution with a border of zeros, what has to be added, then a ReLU. */
function convolve(x: Float32Array, side: number, layer: Layer, added: Float32Array | null): Float32Array {
  const { stride, weights } = layer;
  const size = Math.ceil(side / stride);
  const around = (layer.side - 1) / 2;
  const out = new Float32Array(layer.out * size * size);
  let w = 0;
  for (let o = 0; o < layer.out; o++) {
    const to = o * size * size;
    out.fill(layer.bias[o]!, to, to + size * size);
    for (let i = 0; i < layer.in; i++) {
      for (let dy = -around; dy <= around; dy++) {
        for (let dx = -around; dx <= around; dx++) {
          const weight = weights[w++]!;
          // Only where the input is inside the picture.
          const first = dx < 0 ? 1 : 0;
          const last = Math.min(size - 1, Math.floor((side - 1 - dx) / stride));
          for (let y = 0; y < size; y++) {
            const row = y * stride + dy;
            if (row < 0 || row >= side) continue;
            const from = (i * side + row) * side + dx;
            const line = to + y * size;
            for (let c = first; c <= last; c++) out[line + c]! += weight * x[from + c * stride]!;
          }
        }
      }
    }
  }
  for (let i = 0; i < out.length; i++) out[i] = Math.max(0, out[i]! + (added ? added[i]! : 0));
  return out;
}

/** Averages each square of 2x2. */
function halve(x: Float32Array, side: number): Float32Array {
  const size = side / 2;
  const out = new Float32Array(x.length / 4);
  for (let i = 0; i < out.length; i++) {
    const column = i % size;
    const row = Math.floor(i / size) % size;
    const p = (Math.floor(i / (size * size)) * side + row * 2) * side + column * 2;
    out[i] = (x[p]! + x[p + 1]! + x[p + side]! + x[p + side + 1]!) / 4;
  }
  return out;
}

function normalize(x: Float32Array, norm: number): Float32Array {
  const length = Math.hypot(...x);
  return x.map((v) => (v * norm) / (length + 1e-6));
}

/** `print` comes from logoPrint(). */
export function embedLogo(print: Int8Array): Float32Array {
  layers ??= { convolutions: net.convolutions.map(unpack), output: unpack(net.output) };
  let side = SIDE;
  let x = normalize(Float32Array.from(print), INPUT_NORM);
  const inputs: Float32Array[] = [];
  for (const layer of layers.convolutions) {
    inputs.push(x);
    x = convolve(x, side, layer, layer.add === null ? null : inputs[layer.add]!);
    side = Math.ceil(side / layer.stride);
  }
  x = halve(x, side);
  const { output } = layers;
  const out = Float32Array.from(output.bias, (bias, o) => {
    let sum = bias;
    for (let i = 0; i < output.in; i++) sum += output.weights[o * output.in + i]! * x[i]!;
    return sum;
  });
  return normalize(out, 1);
}

/** Similarity of two results of embedLogo(), up to 1. */
export function embeddingSimilarity(a: Float32Array, b: Float32Array): number {
  return a.reduce((sum, v, i) => sum + v * b[i]!, 0);
}

/**
 * Whether a mark is the logo of a reference, maybe altered. Both come from embedLogo().
 * The threshold is chosen by the training: it only fits these weights. Some logos of
 * others are really alike, such as two letters G: a mark closer to one of them is theirs.
 */
export function sameLogo(mark: Float32Array, reference: Float32Array): boolean {
  const value = embeddingSimilarity(mark, reference);
  if (value < net.threshold || isTexture(reference)) return false;
  return !net.lookalikes.some(({ numbers }) => {
    const other = Float32Array.from(numbers);
    // Unless the reference is the logo of that other brand.
    return embeddingSimilarity(mark, other) >= value && embeddingSimilarity(reference, other) < SAME_NAME;
  });
}

/** A photo, a code to scan, noise: the network finds them all alike, so it cannot compare them. */
export function isTexture(embedding: Float32Array): boolean {
  return net.textures.some((t) => embeddingSimilarity(embedding, Float32Array.from(t)) >= TEXTURE);
}
