// Процедурный «AI-арт» без моделей и ключей: детерминированная генеративная
// композиция по хэшу промпта. Это не нейросеть — это честный алгоритмический
// генератор (правила + хэш), который работает офлайн и даёт стабильный результат.

function hash32(text: string, seed = 0x811c9dc5): number {
  let hash = seed;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const PALETTES: [string, string, string, string][] = [
  ['#050a18', '#0d1a33', '#4c8dff', '#ffc987'],
  ['#0a0616', '#1b1233', '#a97bff', '#6de0b5'],
  ['#04120f', '#0a2a24', '#6de0b5', '#9fe8ff'],
  ['#140a04', '#2b1608', '#ffb084', '#ffe0a3'],
];

export interface ArtResult {
  /** data-URI с SVG — вставляется в <img src> без сети и без ключей. */
  image: string;
  provider: string;
  seed: number;
  trace: string[];
}

export function generateArt(prompt: string): ArtResult {
  const clean = prompt.trim();
  const seed = hash32(clean || 'quasar');
  const random = mulberry32(seed);
  const palette = PALETTES[hash32(clean, 0x1234567) % PALETTES.length];
  const [bg, bg2, accent, accent2] = palette;
  const trace = ['procedural', `seed:${seed}`, `palette:${PALETTES.indexOf(palette)}`];

  const width = 640;
  const height = 640;
  const rings: string[] = [];
  const orbitCore = 120 + random() * 90;

  // Концентрические орбиты — визуальный язык QUASAR.
  for (let index = 0; index < 7; index += 1) {
    const radius = orbitCore + index * (18 + random() * 26);
    const opacity = (0.5 - index * 0.055).toFixed(3);
    rings.push(
      `<circle cx="${width / 2}" cy="${height / 2}" r="${radius.toFixed(1)}" fill="none" stroke="${index % 2 ? accent2 : accent}" stroke-opacity="${opacity}" stroke-width="${index === 0 ? 2 : 1}"/>`,
    );
  }

  const stars: string[] = [];
  for (let index = 0; index < 90; index += 1) {
    const x = random() * width;
    const y = random() * height;
    const r = 0.4 + random() * 1.5;
    const opacity = (0.2 + random() * 0.7).toFixed(2);
    stars.push(`<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${r.toFixed(2)}" fill="${accent2}" fill-opacity="${opacity}"/>`);
  }

  const nodes: string[] = [];
  const nodeCount = 3 + Math.floor(random() * 4);
  for (let index = 0; index < nodeCount; index += 1) {
    const angle = random() * Math.PI * 2;
    const radius = orbitCore * (0.5 + random() * 0.9);
    const x = width / 2 + Math.cos(angle) * radius;
    const y = height / 2 + Math.sin(angle) * radius;
    const r = 3 + random() * 6;
    nodes.push(`<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${r.toFixed(1)}" fill="${accent}"/>`);
    nodes.push(`<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${(r * 2.4).toFixed(1)}" fill="${accent}" fill-opacity="0.12"/>`);
  }

  const bars: string[] = [];
  for (let index = 0; index < 14; index += 1) {
    const barHeight = 8 + random() * 54;
    const x = 40 + index * ((width - 80) / 14);
    bars.push(
      `<rect x="${x.toFixed(1)}" y="${(height - 44 - barHeight).toFixed(1)}" width="${(6 + random() * 5).toFixed(1)}" height="${barHeight.toFixed(1)}" rx="2" fill="${accent}" fill-opacity="${(0.18 + random() * 0.4).toFixed(2)}"/>`,
    );
  }

  // Подпись — экранируем, чтобы промпт не ломал SVG.
  const caption = clean.slice(0, 42).replace(/[<>&"']/g, (char) => `&#${char.charCodeAt(0)};`);

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">
  <defs>
    <radialGradient id="bg" cx="50%" cy="45%" r="72%">
      <stop offset="0%" stop-color="${bg2}"/><stop offset="100%" stop-color="${bg}"/>
    </radialGradient>
    <radialGradient id="core" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="${accent2}" stop-opacity="0.95"/>
      <stop offset="55%" stop-color="${accent}" stop-opacity="0.35"/>
      <stop offset="100%" stop-color="${bg}" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="${width}" height="${height}" fill="url(#bg)"/>
  ${stars.join('')}
  <circle cx="${width / 2}" cy="${height / 2}" r="${(orbitCore * 0.75).toFixed(1)}" fill="url(#core)"/>
  ${rings.join('')}
  ${nodes.join('')}
  ${bars.join('')}
  <text x="40" y="${height - 18}" fill="${accent2}" fill-opacity="0.75" font-family="monospace" font-size="13">${caption}</text>
</svg>`;

  return {
    image: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`,
    provider: 'local-procedural',
    seed,
    trace,
  };
}
