import * as THREE from "three";
import { createRandom } from "../../utils/random";

/**
 * Procedural, seamlessly tiling textures, painted once at start-up.
 * Each surface gets a colour map and a matching normal map so the
 * terrain catches light like real grass, soil and stone.
 */

type Tile = (x: number, y: number) => number;

/** Periodic value noise in [0, 1]: x, y in [0, 1) tile perfectly. */
function tileNoise(seed: number, period: number): Tile {
  const random = createRandom(seed);
  const lattice = new Float32Array(period * period);
  for (let i = 0; i < lattice.length; i++) lattice[i] = random();
  const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
  return (x, y) => {
    const fx = x * period, fy = y * period;
    const ix = Math.floor(fx), iy = Math.floor(fy);
    const tx = fade(fx - ix), ty = fade(fy - iy);
    const x0 = ((ix % period) + period) % period, y0 = ((iy % period) + period) % period;
    const x1 = (x0 + 1) % period, y1 = (y0 + 1) % period;
    const a = lattice[y0 * period + x0], b = lattice[y0 * period + x1];
    const c = lattice[y1 * period + x0], d = lattice[y1 * period + x1];
    return (a + (b - a) * tx) * (1 - ty) + (c + (d - c) * tx) * ty;
  };
}

function tileFbm(seed: number, basePeriod: number, octaves: number, gain = 0.5): Tile {
  const layers = Array.from({ length: octaves }, (_, o) => tileNoise(seed + o * 101, basePeriod << o));
  return (x, y) => {
    let sum = 0, amp = 1, norm = 0;
    for (const layer of layers) {
      sum += layer(x, y) * amp;
      norm += amp;
      amp *= gain;
    }
    return sum / norm;
  };
}

interface Painted {
  color: THREE.Texture;
  normal: THREE.Texture;
}

/** Paints colour + height per pixel, then derives a normal map from the height. */
function paint(size: number, fn: (u: number, v: number, rgb: number[]) => number, normalStrength: number, overlay?: (ctx: CanvasRenderingContext2D, heights: Float32Array) => void): Painted {
  const colorCanvas = document.createElement("canvas");
  colorCanvas.width = colorCanvas.height = size;
  const ctx = colorCanvas.getContext("2d", { willReadFrequently: true })!;
  const image = ctx.createImageData(size, size);
  const heights = new Float32Array(size * size);
  const rgb = [0, 0, 0];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const h = fn(x / size, y / size, rgb);
      const o = (y * size + x) * 4;
      image.data[o] = rgb[0];
      image.data[o + 1] = rgb[1];
      image.data[o + 2] = rgb[2];
      image.data[o + 3] = 255;
      heights[y * size + x] = h;
    }
  }
  ctx.putImageData(image, 0, 0);
  overlay?.(ctx, heights);
  return { color: finishTexture(colorCanvas, true), normal: normalFromHeights(heights, size, normalStrength) };
}

function normalFromHeights(heights: Float32Array, size: number, strength: number): THREE.Texture {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  const image = ctx.createImageData(size, size);
  const at = (x: number, y: number) => heights[((y + size) % size) * size + ((x + size) % size)];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (at(x + 1, y) - at(x - 1, y)) * strength;
      const dy = (at(x, y + 1) - at(x, y - 1)) * strength;
      const len = Math.hypot(dx, dy, 1);
      const o = (y * size + x) * 4;
      image.data[o] = (-dx / len * 0.5 + 0.5) * 255;
      image.data[o + 1] = (-dy / len * 0.5 + 0.5) * 255;
      image.data[o + 2] = (1 / len * 0.5 + 0.5) * 255;
      image.data[o + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);
  return finishTexture(canvas, false);
}

function finishTexture(canvas: HTMLCanvasElement, srgb: boolean): THREE.Texture {
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  texture.anisotropy = 8;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  return texture;
}

/** Draws with wrap-around so strokes near an edge continue on the other side. */
function wrapped(size: number, x: number, y: number, margin: number, draw: (x: number, y: number) => void) {
  for (const ox of [-size, 0, size]) {
    for (const oy of [-size, 0, size]) {
      const px = x + ox, py = y + oy;
      if (px < -margin || py < -margin || px > size + margin || py > size + margin) continue;
      draw(px, py);
    }
  }
}

const mix = (a: number, b: number, t: number) => a + (b - a) * t;

export function createGrassTexture(): Painted {
  const large = tileFbm(11, 3, 4);
  const fine = tileFbm(12, 48, 3);
  const random = createRandom(13);
  const size = 512;
  return paint(size, (u, v, rgb) => {
    const n = large(u, v), f = fine(u, v);
    const k = n * 0.75 + f * 0.25;
    const light = 0.78 + f * 0.4;
    rgb[0] = mix(58, 112, k) * light;
    rgb[1] = mix(80, 126, k) * light;
    rgb[2] = mix(34, 56, k) * light;
    return f * 0.6 + n * 0.4;
  }, 1.6, (ctx) => {
    // Individual blades and a few dry stems.
    for (let i = 0; i < 16000; i++) {
      const x = random() * size, y = random() * size;
      const len = 3 + random() * 7;
      const angle = -Math.PI / 2 + (random() - 0.5) * 1.1;
      const dry = random() < 0.12;
      const s = 0.75 + random() * 0.5;
      ctx.strokeStyle = dry ? `rgba(${150 * s},${140 * s},${88 * s},0.8)` : `rgba(${70 * s},${105 * s},${40 * s},0.75)`;
      ctx.lineWidth = 0.6 + random() * 0.8;
      wrapped(size, x, y, 12, (px, py) => {
        ctx.beginPath();
        ctx.moveTo(px, py);
        ctx.lineTo(px + Math.cos(angle) * len, py + Math.sin(angle) * len);
        ctx.stroke();
      });
    }
  });
}

export function createDirtTexture(): Painted {
  const large = tileFbm(21, 4, 4);
  const fine = tileFbm(22, 64, 3);
  const pebbleNoise = tileNoise(23, 96);
  const random = createRandom(24);
  const size = 512;
  return paint(size, (u, v, rgb) => {
    const n = large(u, v), f = fine(u, v);
    const p = pebbleNoise(u, v);
    const pebble = Math.max(0, p - 0.72) * 3.6;
    const light = 0.82 + f * 0.32 + pebble * 0.25;
    rgb[0] = mix(112, 150, n) * light;
    rgb[1] = mix(88, 118, n) * light;
    rgb[2] = mix(62, 84, n) * light;
    return f * 0.5 + pebble + n * 0.3;
  }, 2.4, (ctx) => {
    for (let i = 0; i < 1400; i++) {
      const x = random() * size, y = random() * size;
      const r = 0.8 + random() * random() * 4;
      const g = 88 + random() * 55;
      ctx.fillStyle = `rgba(${g * 1.05},${g},${g * 0.88},0.85)`;
      wrapped(size, x, y, 6, (px, py) => {
        ctx.beginPath();
        ctx.ellipse(px, py, r, r * (0.6 + random() * 0.4), random() * Math.PI, 0, Math.PI * 2);
        ctx.fill();
      });
    }
  });
}

export function createRockTexture(): Painted {
  const large = tileFbm(31, 2, 5, 0.55);
  const strata = tileFbm(32, 3, 4);
  const fine = tileFbm(33, 64, 3);
  const crackNoise = tileFbm(34, 6, 4);
  const crackMask = tileFbm(36, 5, 3);
  const lichen = tileFbm(35, 8, 3);
  const size = 512;
  return paint(size, (u, v, rgb) => {
    const n = large(u, v);
    const layers = Math.sin((v + strata(u, v) * 0.45) * Math.PI * 2 * 7) * 0.5 + 0.5;
    const f = fine(u, v);
    // Short, broken cracks rather than long contour-like lines.
    const c = Math.abs(crackNoise(u, v) - 0.5);
    const crack = c < 0.009 ? (1 - c / 0.009) * Math.max(0, crackMask(u, v) - 0.48) * 4 : 0;
    const moss = Math.max(0, lichen(u, v) - 0.62) * 2;
    const light = (0.62 + n * 0.3 + layers * 0.1 + f * 0.2) * (1 - Math.min(1, crack) * 0.35);
    rgb[0] = mix(mix(82, 112, n), 86, moss) * light;
    rgb[1] = mix(mix(78, 104, n), 98, moss) * light;
    rgb[2] = mix(mix(72, 96, n), 60, moss) * light;
    return n * 0.6 + layers * 0.3 + f * 0.3 - Math.min(1, crack) * 0.4;
  }, 3.2);
}

export function createSnowTexture(): Painted {
  const large = tileFbm(41, 4, 4);
  const fine = tileFbm(42, 64, 2);
  return paint(256, (u, v, rgb) => {
    const n = large(u, v), f = fine(u, v);
    const light = 0.9 + n * 0.1 + f * 0.04;
    rgb[0] = 232 * light;
    rgb[1] = 238 * light;
    rgb[2] = 247 * light;
    return n * 0.7 + f * 0.3;
  }, 1.2);
}

/** Low-frequency greyscale noise for breaking up tiling at large scales. */
export function createMacroNoise(): THREE.Texture {
  const fbmTile = tileFbm(51, 4, 5);
  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  const image = ctx.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const v = fbmTile(x / size, y / size) * 255;
      const o = (y * size + x) * 4;
      image.data[o] = image.data[o + 1] = image.data[o + 2] = v;
      image.data[o + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);
  return finishTexture(canvas, false);
}

/**
 * Dirt-track texture for the road ribbon: u runs across the road, v along it.
 * Two compacted wheel ruts, loose gravel in the middle, ragged grassy edges
 * that fade out so the ribbon blends into the terrain.
 */
export function createRoadTexture(): Painted {
  const w = 256, h = 512;
  const large = tileFbm(61, 4, 4);
  const fine = tileFbm(62, 64, 3);
  const edgeNoise = tileFbm(63, 8, 3);
  const random = createRandom(64);
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d")!;
  const image = ctx.createImageData(w, h);
  const heights = new Float32Array(h * h);
  const heightW = h; // square height grid for the normal map
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const u = x / w, v = y / h;
      const n = large(u, v * 0.5), f = fine(u, v * 0.5);
      // Wheel ruts at 28% and 72% across.
      const rut = Math.max(Math.exp(-(((u - 0.28) / 0.07) ** 2)), Math.exp(-(((u - 0.72) / 0.07) ** 2)));
      const edge = Math.min(u, 1 - u) + (edgeNoise(u, v * 0.5) - 0.5) * 0.12;
      const alpha = Math.min(1, Math.max(0, (edge - 0.02) / 0.1));
      const light = (0.85 + f * 0.3) * (1 - rut * 0.16);
      const o = (y * w + x) * 4;
      image.data[o] = mix(118, 152, n) * light;
      image.data[o + 1] = mix(93, 122, n) * light;
      image.data[o + 2] = mix(66, 86, n) * light;
      image.data[o + 3] = alpha * 255;
      const height = f * 0.4 + n * 0.3 - rut * 0.6;
      heights[y * heightW + Math.floor(u * heightW)] = height;
      heights[y * heightW + Math.min(heightW - 1, Math.floor(u * heightW) + 1)] = height;
    }
  }
  ctx.putImageData(image, 0, 0);
  // Gravel and stones, mostly between and outside the ruts.
  ctx.globalCompositeOperation = "source-atop";
  for (let i = 0; i < 2600; i++) {
    const x = random() * w, y = random() * h;
    const u = x / w;
    const inRut = Math.abs(u - 0.28) < 0.06 || Math.abs(u - 0.72) < 0.06;
    if (inRut && random() < 0.8) continue;
    const r = 0.6 + random() * random() * 3.2;
    const g = 90 + random() * 55;
    ctx.fillStyle = `rgba(${g * 1.04},${g},${g * 0.88},0.75)`;
    for (const oy of [-h, 0, h]) {
      ctx.beginPath();
      ctx.ellipse(x, y + oy, r, r * 0.75, random() * Math.PI, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  const color = new THREE.CanvasTexture(canvas);
  color.wrapS = THREE.ClampToEdgeWrapping;
  color.wrapT = THREE.RepeatWrapping;
  color.colorSpace = THREE.SRGBColorSpace;
  color.anisotropy = 8;
  const normal = normalFromHeights(heights, heightW, 3);
  normal.wrapS = THREE.ClampToEdgeWrapping;
  return { color, normal };
}
