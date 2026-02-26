import fs from 'node:fs/promises';
import path from 'node:path';
import { PNG } from 'pngjs';
import pixelmatch from 'pixelmatch';
import type { CompareAllResult, CompareResult, Manifest, SnapshotStatus, VisualRegConfig } from './types.js';

async function readPng(filePath: string): Promise<PNG> {
  const buffer = await fs.readFile(filePath);
  return new Promise((resolve, reject) => {
    const png = new PNG();
    png.parse(buffer, (err, data) => {
      if (err) reject(err);
      else resolve(data);
    });
  });
}

async function writePng(filePath: string, png: PNG): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const buffer = PNG.sync.write(png);
  await fs.writeFile(filePath, buffer);
}

/**
 * Pad or crop two PNGs to the same dimensions (take the larger of each axis).
 * Missing pixels are filled with transparent white.
 */
function normalizeSize(a: PNG, b: PNG): [PNG, PNG] {
  const width = Math.max(a.width, b.width);
  const height = Math.max(a.height, b.height);

  function pad(src: PNG): PNG {
    if (src.width === width && src.height === height) return src;
    const out = new PNG({ width, height, fill: true });
    out.data.fill(255); // white fill
    PNG.bitblt(src, out, 0, 0, src.width, src.height, 0, 0);
    return out;
  }

  return [pad(a), pad(b)];
}

async function compareImages(
  baselinePath: string,
  currentPath: string,
  diffPath: string,
  threshold: number
): Promise<number> {
  const [baseline, current] = await Promise.all([readPng(baselinePath), readPng(currentPath)]);
  const [paddedBaseline, paddedCurrent] = normalizeSize(baseline, current);

  const { width, height } = paddedBaseline;
  const diff = new PNG({ width, height });

  const numDiffPixels = pixelmatch(
    paddedBaseline.data,
    paddedCurrent.data,
    diff.data,
    width,
    height,
    { threshold }
  );

  await writePng(diffPath, diff);

  return numDiffPixels / (width * height);
}

/**
 * Compare all captured snapshots against downloaded baselines.
 * Generates diff images and returns a structured result.
 */
export async function compareAll(
  snapshotDir: string,
  config: VisualRegConfig
): Promise<CompareAllResult> {
  const manifestPath = path.join(snapshotDir, 'manifest.json');
  const raw = await fs.readFile(manifestPath, 'utf-8').catch(() => '{"snapshots":[]}');
  const manifest: Manifest = JSON.parse(raw);

  const baselineDir = path.join(snapshotDir, 'baseline');
  const currentDir = path.join(snapshotDir, 'current');
  const diffDir = path.join(snapshotDir, 'diff');

  await fs.mkdir(diffDir, { recursive: true });

  const results: CompareResult[] = await Promise.all(
    manifest.snapshots.map(async (snap): Promise<CompareResult> => {
      const currentPath = path.join(currentDir, `${snap.name}.png`);
      const baselinePath = path.join(baselineDir, `${snap.name}.png`);
      const diffPath = path.join(diffDir, `${snap.name}.png`);

      // Check if baseline exists
      const baselineExists = await fs
        .access(baselinePath)
        .then(() => true)
        .catch(() => false);

      if (!baselineExists) {
        return {
          name: snap.name,
          status: 'new' as SnapshotStatus,
          diffRatio: 1,
          currentPath,
          baselinePath: null,
          diffPath: null,
        };
      }

      const diffRatio = await compareImages(baselinePath, currentPath, diffPath, config.threshold);
      const status: SnapshotStatus = diffRatio > config.threshold ? 'changed' : 'passed';

      return {
        name: snap.name,
        status,
        diffRatio,
        currentPath,
        baselinePath,
        diffPath, // always include — diff image is always written when baseline exists
      };
    })
  );

  const passed = results.filter((r) => r.status === 'passed').length;
  const changed = results.filter((r) => r.status === 'changed').length;
  const newSnapshots = results.filter((r) => r.status === 'new').length;

  return {
    results,
    passed,
    changed,
    newSnapshots,
    failed: changed > 0 || newSnapshots > 0,
  };
}
