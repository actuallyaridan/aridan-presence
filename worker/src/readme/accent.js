// The album accent from aridan.net (src/js/albumAccent.js), worked out here
// instead of in a browser. There is no canvas in a Worker, so the cover is
// asked for as a small PNG and decoded by hand; the colour maths after that
// is the site's, line for line, so the README and the site agree.

const MIN_LEVEL = 40;
const MIN_CHROMA = 16;

const HUE_BUCKETS = 24;
const HUE_STEP = 360 / HUE_BUCKETS;

const LIGHT_BG = [214, 214, 214];
const DARK_BG = [39, 39, 39];

// What the site shows with no cover to take a colour from.
export const DEFAULT_ACCENT = {
  light: { color: "#666666", text: "#5c5c5c" },
  dark: { color: "#666666", text: "#8f8f8f" },
};

/* ---------- PNG ---------- */

// Enough of PNG for Apple's covers: 8 bits per channel, not interlaced, any
// colour type. Anything else returns null and the card stays grey.
export async function decodePng(buffer) {
  const bytes = new Uint8Array(buffer);
  const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
  for (let i = 0; i < 8; i++) {
    if (bytes[i] !== SIGNATURE[i]) return null;
  }

  let width = 0;
  let height = 0;
  let depth = 0;
  let colourType = 0;
  let interlaced = false;
  let palette = null;
  let paletteAlpha = null;
  const idat = [];

  let pos = 8;
  while (pos + 8 <= bytes.length) {
    const length = u32(bytes, pos);
    const type = String.fromCharCode(...bytes.subarray(pos + 4, pos + 8));
    const data = bytes.subarray(pos + 8, pos + 8 + length);

    if (type === "IHDR") {
      width = u32(data, 0);
      height = u32(data, 4);
      depth = data[8];
      colourType = data[9];
      interlaced = data[12] !== 0;
    } else if (type === "PLTE") {
      palette = data;
    } else if (type === "tRNS") {
      paletteAlpha = data;
    } else if (type === "IDAT") {
      idat.push(data);
    } else if (type === "IEND") {
      break;
    }

    pos += 12 + length;
  }

  const CHANNELS = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
  const channels = CHANNELS[colourType];
  if (!channels || depth !== 8 || interlaced || !width || !height) return null;
  if (width * height > 512 * 512) return null;
  if (colourType === 3 && !palette) return null;

  const raw = await inflate(idat);
  const stride = width * channels;
  if (raw.length < height * (stride + 1)) return null;

  const rgba = new Uint8Array(width * height * 4);
  let previous = new Uint8Array(stride);
  let current = new Uint8Array(stride);

  for (let y = 0; y < height; y++) {
    const start = y * (stride + 1);
    const filter = raw[start];
    current.set(raw.subarray(start + 1, start + 1 + stride));
    unfilter(filter, current, previous, channels);

    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      const i = x * channels;

      if (colourType === 2 || colourType === 6) {
        rgba[o] = current[i];
        rgba[o + 1] = current[i + 1];
        rgba[o + 2] = current[i + 2];
        rgba[o + 3] = colourType === 6 ? current[i + 3] : 255;
      } else if (colourType === 3) {
        const p = current[i];
        rgba[o] = palette[p * 3];
        rgba[o + 1] = palette[p * 3 + 1];
        rgba[o + 2] = palette[p * 3 + 2];
        rgba[o + 3] = paletteAlpha && p < paletteAlpha.length ? paletteAlpha[p] : 255;
      } else {
        rgba[o] = rgba[o + 1] = rgba[o + 2] = current[i];
        rgba[o + 3] = colourType === 4 ? current[i + 1] : 255;
      }
    }

    [previous, current] = [current, previous];
  }

  return { width, height, pixels: rgba };
}

function unfilter(filter, line, above, bpp) {
  for (let i = 0; i < line.length; i++) {
    const left = i >= bpp ? line[i - bpp] : 0;
    const up = above[i];
    const upLeft = i >= bpp ? above[i - bpp] : 0;

    let add = 0;
    if (filter === 1) add = left;
    else if (filter === 2) add = up;
    else if (filter === 3) add = (left + up) >> 1;
    else if (filter === 4) add = paeth(left, up, upLeft);

    line[i] = (line[i] + add) & 0xff;
  }
}

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

async function inflate(chunks) {
  const stream = new Blob(chunks).stream().pipeThrough(new DecompressionStream("deflate"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function u32(bytes, at) {
  return ((bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]) >>> 0;
}

/* ---------- The site's colour maths ---------- */

// dominant() from albumAccent.js, taking RGBA pixels instead of a canvas.
export function dominant(pixels) {
  const buckets = [];
  for (let i = 0; i < HUE_BUCKETS; i++) {
    buckets.push({ w: 0, x: 0, y: 0, s: 0, l: 0 });
  }

  let mono = 0;
  let monoCount = 0;

  for (let i = 0; i < pixels.length; i += 4) {
    const r = pixels[i];
    const g = pixels[i + 1];
    const b = pixels[i + 2];
    if (pixels[i + 3] < 128) continue;

    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);

    mono += (max + min) / 510;
    monoCount++;

    if (max < MIN_LEVEL) continue;
    if (max - min < MIN_CHROMA) continue;

    const hsl = rgbToHsl(r, g, b);
    const midtone = Math.exp(-((hsl.l - 0.5) ** 2) / 0.1);
    const w = ((max - min) / 255) * midtone;
    const rad = hsl.h * Math.PI / 180;

    const bucket = buckets[Math.floor(hsl.h / HUE_STEP) % HUE_BUCKETS];
    bucket.w += w;
    bucket.x += w * Math.cos(rad);
    bucket.y += w * Math.sin(rad);
    bucket.s += w * hsl.s;
    bucket.l += w * hsl.l;
  }

  const at = (i) => buckets[(i + HUE_BUCKETS) % HUE_BUCKETS];

  let peak = -1;
  let peakWeight = 0;
  for (let i = 0; i < HUE_BUCKETS; i++) {
    const weight = at(i - 1).w + 2 * at(i).w + at(i + 1).w;
    if (weight > peakWeight) { peakWeight = weight; peak = i; }
  }

  if (peak < 0) return monoCount ? { h: 0, s: 0, l: mono / monoCount } : null;

  const mass = { w: 0, x: 0, y: 0, s: 0, l: 0 };
  for (const bucket of [at(peak - 1), at(peak), at(peak + 1)]) {
    mass.w += bucket.w;
    mass.x += bucket.x;
    mass.y += bucket.y;
    mass.s += bucket.s;
    mass.l += bucket.l;
  }

  return {
    h: ((Math.atan2(mass.y, mass.x) * 180 / Math.PI) + 360) % 360,
    s: mass.s / mass.w,
    l: mass.l / mass.w,
  };
}

// The two of accentVars()'s outputs the cards use: --accent-color for fills
// and --accent-text for words, each fitted to the theme's background.
export function accentFor(colour, dark) {
  let s;
  if (colour.s < 0.12) {
    s = Math.min(colour.s, 0.08);
  } else {
    s = clamp(colour.s, 0.45, 0.92);
  }

  const pageBg = dark ? DARK_BG : LIGHT_BG;
  const away = dark ? 1 : -1;
  const bandL = dark ? clamp(colour.l, 0.50, 0.66) : clamp(colour.l, 0.38, 0.55);

  const l = fitContrast(colour.h, s, bandL, pageBg, 3, away);
  const textL = fitContrast(colour.h, s, l, pageBg, 4.62, away);

  return {
    color: hsl(colour.h, s, l),
    text: hsl(colour.h, s, textL),
    h: Math.round(colour.h),
    s: Math.round(s * 100),
    l: Math.round(l * 100),
  };
}

function fitContrast(h, s, startL, ref, target, direction) {
  let l = startL;
  for (let i = 0; i <= 100; i++) {
    if (contrast(hslToRgb(h, s, l), ref) >= target) return l;
    l += direction * 0.01;
    if (l < 0 || l > 1) break;
  }
  return clamp(l, 0, 1);
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function hsl(h, s, l) {
  return `hsl(${Math.round(h)}, ${Math.round(s * 100)}%, ${Math.round(l * 100)}%)`;
}

function hslToRgb(h, s, l) {
  h = ((h % 360) + 360) % 360 / 360;
  if (s === 0) return [l * 255, l * 255, l * 255];

  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const channel = (t) => {
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  return [channel(h + 1 / 3) * 255, channel(h) * 255, channel(h - 1 / 3) * 255];
}

function rgbToHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;

  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return { h: 0, s: 0, l };

  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h;
  if (max === r) h = ((g - b) / d) % 6;
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;

  h *= 60;
  if (h < 0) h += 360;
  return { h, s, l };
}

function luminance(rgb) {
  const linear = rgb.map((v) => {
    const c = v / 255;
    if (c <= 0.03928) return c / 12.92;
    return ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}

function contrast(a, b) {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}
