// Generates product photos and brand logos with Nano Banana on fal.ai (plan A).
//
// Each model gets ONE image (9:16) showing the same shoe three times, stacked:
// side view, three-quarter view, sole. The script finds the three shoes and cuts
// them into three 3:2 product photos, so all views show the same shoe.
//
// Usage:
//   node scripts/generate-images.ts --models knotwork-loop-low      # one test model
//   node scripts/generate-images.ts --models all --max 30            # all models
//   node scripts/generate-images.ts --logos                          # 5 brand logos
//   node scripts/generate-images.ts --recrop knotwork-loop-low       # re-cut an existing shot, no API call
// Flags: --force (regenerate even if output exists), --dry-run (print prompts and cost only)
//
// Reads FAL_KEY from .env and never prints it. Every paid call is logged to data/fal-log.jsonl.

import { existsSync, mkdirSync, appendFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { BRANDS, MODELS, type ModelData } from '../server/catalog-data.ts';

const ROOT = path.resolve(import.meta.dirname, '..');
const MEDIA = path.join(ROOT, 'public', 'media');
const RAW_DIR = path.join(MEDIA, 'raw');
const PRODUCT_DIR = path.join(MEDIA, 'products');
const BRAND_DIR = path.join(MEDIA, 'brands');
const LOG = path.join(ROOT, 'data', 'fal-log.jsonl');
const ENDPOINT = 'fal-ai/nano-banana';
const PRICE_PER_IMAGE = 0.0398;
export const VIEWS = ['side', 'three-quarter', 'sole'] as const;

const STUDIO_STYLE =
  'Professional e-commerce studio product photograph. Seamless very light warm-grey paper backdrop (#EEECE8), ' +
  'soft diffused lighting from above, subtle soft contact shadow under each shoe, sharp focus, true-to-life colours, photorealistic. ' +
  'Nothing else in the frame: no props, no stands, no objects. Original design: absolutely no logos, no brand marks, no stripes or swooshes resembling any existing brand, no text, no labels.';

function modelPrompt(m: ModelData) {
  return (
    `${STUDIO_STYLE} The image shows the SAME single shoe (a left shoe) three times, stacked vertically in three separate rows ` +
    `with plenty of empty backdrop between the rows; the shoes never overlap or touch. ` +
    `Top row: exact side profile of the outer side, toe pointing right. ` +
    `Middle row: a clear three-quarter front view, camera at 45 degrees between the front and the outer side, slightly above, ` +
    `so the toe box, the laces from the front and the outer side are all visible; toe pointing toward the bottom-right. ` +
    `Bottom row: the outsole seen from directly below, lying flat, toe pointing right, showing the full tread pattern. ` +
    `Each shoe is centred in its row and fills about 80% of the image width. The shoe: ${m.look}.`
  );
}

function logoPrompt(b: (typeof BRANDS)[number]) {
  return (
    `Flat vector logo for a fictional sneaker brand called "${b.name}". Design: ${b.logoPrompt}. ` +
    'Solid near-black (#141414) on a plain pure white background, centred, generous margins, crisp clean edges, ' +
    'no gradients, no shadows, no mockup, no other text. Must not resemble any existing brand logo. ' +
    `Spell the brand name exactly: ${b.name.toUpperCase()}.`
  );
}

// --- fal.ai -----------------------------------------------------------------

async function generate(prompt: string, aspectRatio: string, tag: string): Promise<Buffer> {
  const key = process.env.FAL_KEY;
  if (!key) throw new Error('FAL_KEY is not set. Enter it in Staff panel → Settings.');
  const res = await fetch(`https://fal.run/${ENDPOINT}`, {
    method: 'POST',
    headers: { Authorization: `Key ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt, num_images: 1, aspect_ratio: aspectRatio, output_format: 'png' }),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`fal.ai ${res.status}: ${text.slice(0, 300)}`);
  const data = JSON.parse(text) as { images?: { url: string; width?: number; height?: number }[] };
  const url = data.images?.[0]?.url;
  if (!url) throw new Error(`fal.ai returned no image: ${text.slice(0, 300)}`);
  appendFileSync(LOG, JSON.stringify({ at: new Date().toISOString(), endpoint: ENDPOINT, tag, aspectRatio, cost: PRICE_PER_IMAGE }) + '\n');
  const img = await fetch(url);
  if (!img.ok) throw new Error(`Could not download generated image (${img.status})`);
  return Buffer.from(await img.arrayBuffer());
}

// --- Cropping ----------------------------------------------------------------

type Band = { start: number; end: number; mass: number };

/**
 * Reads the shot and works out, for every row, the local backdrop colour (from the left and right margins).
 * Content = pixels that differ clearly from their own row's backdrop, so shaded panels and gradients are not content.
 * Seams = rows where the backdrop colour jumps (the model sometimes draws three separate panels).
 */
async function analyse(input: Buffer) {
  const { data, info } = await sharp(input).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width, height, channels } = info;
  const at = (x: number, y: number, c: number) => data[(y * width + x) * channels + c];
  const rowBg = Array.from({ length: height }, (_, y) => {
    const sum = [0, 0, 0];
    let n = 0;
    for (const x0 of [2, width - 15]) for (let x = x0; x < x0 + 12; x++) { for (let c = 0; c < 3; c++) sum[c] += at(x, y, c); n++; }
    return sum.map((v) => v / n);
  });
  const isContent = (x: number, y: number) =>
    Math.abs(at(x, y, 0) - rowBg[y][0]) + Math.abs(at(x, y, 1) - rowBg[y][1]) + Math.abs(at(x, y, 2) - rowBg[y][2]) > 50;
  const seams: number[] = [];
  for (let y = 3; y < height; y++) {
    const d = [0, 1, 2].reduce((a, c) => a + Math.abs(rowBg[y][c] - rowBg[y - 3][c]), 0);
    if (d > 12 && (!seams.length || y - seams[seams.length - 1] > 6)) seams.push(y);
  }
  return { width, height, isContent, seams };
}

function runs(counts: number[], minCount: number, mergeGap: number, minLen: number): Band[] {
  const out: Band[] = [];
  let start = -1;
  for (let i = 0; i <= counts.length; i++) {
    const on = i < counts.length && counts[i] >= minCount;
    if (on && start < 0) start = i;
    if (!on && start >= 0) { out.push({ start, end: i - 1, mass: 0 }); start = -1; }
  }
  const merged: Band[] = [];
  for (const r of out) {
    const last = merged[merged.length - 1];
    if (last && r.start - last.end <= mergeGap) last.end = r.end;
    else merged.push({ ...r });
  }
  for (const b of merged) for (let y = b.start; y <= b.end; y++) b.mass += counts[y];
  return merged.filter((r) => r.end - r.start >= minLen);
}

/** Product photos are 3:2 (1080x720): a shoe is about twice as wide as tall, so little or no padding is needed. */
export async function cropTriptych(input: Buffer, slug: string, outDir = PRODUCT_DIR, outWidth = 1080) {
  const { width, height, isContent, seams } = await analyse(input);
  const rowCounts = Array.from({ length: height }, (_, y) => {
    let n = 0;
    for (let x = 0; x < width; x += 2) if (isContent(x, y)) n++;
    return n;
  });
  let bands = runs(rowCounts, Math.max(3, width * 0.004), Math.round(height * 0.012), Math.round(height * 0.04));
  // Keep the three biggest objects (the shoes); smaller ones are stray props.
  bands = bands.sort((a, b) => b.mass - a.mass).slice(0, 3).sort((a, b) => a.start - b.start);
  let method = 'detected';
  if (bands.length !== 3) {
    method = 'equal-thirds';
    const t = Math.floor(height / 3);
    bands = [0, 1, 2].map((i) => ({ start: i * t + 10, end: (i + 1) * t - 10, mass: 0 }));
  }

  mkdirSync(outDir, { recursive: true });
  for (let i = 0; i < 3; i++) {
    const { start, end } = bands[i];
    // Vertical limits: never cross into a neighbouring shoe or past a panel seam.
    const prevEnd = i > 0 ? bands[i - 1].end : -1;
    const nextStart = i < 2 ? bands[i + 1].start : height;
    const seamAbove = Math.max(-1, ...seams.filter((s) => s <= start - 2));
    const seamBelow = Math.min(height, ...seams.filter((s) => s >= end + 2));
    const top = Math.max(prevEnd + 4, seamAbove + 14, 0);
    const bottom = Math.min(nextStart - 4, seamBelow - 14, height - 1);

    let left = width, right = 0;
    for (let y = start; y <= end; y += 2) {
      for (let x = 0; x < width; x++) if (isContent(x, y)) { if (x < left) left = x; if (x > right) right = x; }
    }
    if (right <= left) { left = 0; right = width - 1; }
    const w = right - left + 1, h = end - start + 1;
    // Target frame: 3:2 with ~12% margin around the shoe.
    let outW = Math.round(w * 1.12), outH = Math.round(outW / 1.5);
    if (outH < h * 1.12) { outH = Math.round(h * 1.12); outW = Math.round(outH * 1.5); }

    const cx = (left + right) / 2, cy = (start + end) / 2;
    const cropW = Math.min(width, outW);
    const cropH = Math.max(h, Math.min(outH, bottom - top + 1));
    const x0 = Math.max(0, Math.min(width - cropW, Math.round(cx - cropW / 2)));
    const y0 = Math.max(Math.min(top, start), Math.min(Math.max(bottom, end) - cropH + 1, Math.round(cy - cropH / 2)));
    const crop = await sharp(input).removeAlpha()
      .extract({ left: x0, top: Math.max(0, y0), width: cropW, height: Math.min(cropH, height - Math.max(0, y0)) })
      .png().toBuffer();

    // Pad to a square by repeating the edge rows/columns (now clean backdrop), then soften only the padding
    // so it blends into the shot: blur the padded image and lay the sharp crop back on top.
    const meta = await sharp(crop).metadata();
    const cw = meta.width!, ch = meta.height!;
    const padH = Math.max(0, outW - cw), padV = Math.max(0, outH - ch);
    const pad = { left: padH >> 1, right: padH - (padH >> 1), top: padV >> 1, bottom: padV - (padV >> 1) };
    const extended = await sharp(crop).extend({ ...pad, extendWith: 'copy' }).png().toBuffer();
    const img = await sharp(extended)
      .blur(18)
      .composite([{ input: crop, left: pad.left, top: pad.top }])
      .png()
      .toBuffer();
    await sharp(img)
      .resize(outWidth, Math.round(outWidth / 1.5), { kernel: 'lanczos3', fit: 'cover' })
      .webp({ quality: 90 })
      .toFile(path.join(outDir, `${slug}-${VIEWS[i]}.webp`));
  }
  return { method, bands: bands.map(({ start, end }) => ({ start, end })), seams, source: { width, height } };
}

// --- CLI -----------------------------------------------------------------------

async function main() {
  const args = process.argv.slice(2);
  const flag = (name: string) => args.includes(`--${name}`);
  const value = (name: string) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : undefined; };
  const dryRun = flag('dry-run');
  const force = flag('force');
  const max = Number(value('max') ?? 1);

  const envPath = path.join(ROOT, '.env');
  if (existsSync(envPath)) process.loadEnvFile(envPath);
  for (const d of [RAW_DIR, PRODUCT_DIR, BRAND_DIR, path.dirname(LOG)]) mkdirSync(d, { recursive: true });

  const recrop = value('recrop');
  if (recrop) {
    const slugs = recrop === 'all' ? MODELS.map((m) => m.slug).filter((s) => existsSync(path.join(RAW_DIR, `${s}.png`))) : recrop.split(',');
    for (const slug of slugs) {
      const r = await cropTriptych(await sharp(path.join(RAW_DIR, `${slug}.png`)).toBuffer(), slug);
      console.log(`${slug}: ${r.method}, seams ${r.seams.length}, bands ${r.bands.map((b) => `${b.start}-${b.end}`).join(' ')}`);
    }
    return;
  }

  type Job = { tag: string; prompt: string; aspect: string; run: (img: Buffer) => Promise<void>; done: boolean };
  const jobs: Job[] = [];

  const modelArg = value('models');
  if (modelArg) {
    const list = modelArg === 'all' ? MODELS : MODELS.filter((m) => modelArg.split(',').includes(m.slug));
    if (!list.length) throw new Error(`No models match "${modelArg}"`);
    for (const m of list) {
      jobs.push({
        tag: m.slug, prompt: modelPrompt(m), aspect: '9:16',
        done: existsSync(path.join(PRODUCT_DIR, `${m.slug}-sole.webp`)),
        run: async (img) => {
          writeFileSync(path.join(RAW_DIR, `${m.slug}.png`), img);
          const r = await cropTriptych(img, m.slug);
          console.log(`  cropped (${r.method}) from ${r.source.width}x${r.source.height}`);
        },
      });
    }
  }
  if (flag('logos')) {
    for (const b of BRANDS) {
      jobs.push({
        tag: `logo:${b.slug}`, prompt: logoPrompt(b), aspect: '1:1',
        done: existsSync(path.join(BRAND_DIR, `${b.slug}.png`)),
        run: async (img) => {
          writeFileSync(path.join(RAW_DIR, `logo-${b.slug}.png`), img);
          await sharp(img).trim({ threshold: 20 }).extend({ top: 40, bottom: 40, left: 40, right: 40, background: '#ffffff' })
            .png().toFile(path.join(BRAND_DIR, `${b.slug}.png`));
        },
      });
    }
  }

  const todo = jobs.filter((j) => force || !j.done);
  const planned = todo.slice(0, max);
  console.log(`${todo.length} image(s) to generate; this run: ${planned.length} (cap --max ${max}), ` +
    `est. $${(planned.length * PRICE_PER_IMAGE).toFixed(2)}`);
  if (todo.length > planned.length) console.log(`Skipped by cap: ${todo.slice(max).map((j) => j.tag).join(', ')}`);
  if (dryRun) { planned.forEach((j) => console.log(`\n[${j.tag}] ${j.prompt}`)); return; }

  let ok = 0;
  for (const j of planned) {
    console.log(`→ ${j.tag}`);
    try {
      await j.run(await generate(j.prompt, j.aspect, j.tag));
      ok++;
    } catch (err) {
      console.error(`  FAILED: ${(err as Error).message}`);
      if (/40[13]/.test((err as Error).message)) break; // auth or balance problem: stop spending attempts
    }
  }
  console.log(`Done: ${ok}/${planned.length} generated, est. spend $${(ok * PRICE_PER_IMAGE).toFixed(2)}`);
}

if (import.meta.main) await main();
