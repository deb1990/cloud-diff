import fs from 'node:fs/promises';
import path from 'node:path';
import type { Page } from 'playwright';
import { loadConfig } from './config.js';
import type { Manifest, SnapshotMeta, VisualRegConfig } from './types.js';

const MANIFEST_FILE = 'manifest.json';

async function readManifest(snapshotDir: string): Promise<Manifest> {
  const file = path.join(snapshotDir, MANIFEST_FILE);
  try {
    const raw = await fs.readFile(file, 'utf-8');
    return JSON.parse(raw) as Manifest;
  } catch {
    return { snapshots: [] };
  }
}

async function writeManifest(snapshotDir: string, manifest: Manifest): Promise<void> {
  const file = path.join(snapshotDir, MANIFEST_FILE);
  await fs.writeFile(file, JSON.stringify(manifest, null, 2), 'utf-8');
}

export interface SnapshotOptions {
  /** Override per-call snapshot directory (resolved relative to process.cwd()) */
  snapshotDir?: string;
  /** Override per-call diff threshold */
  threshold?: number;
  /** Playwright screenshot options forwarded to page.screenshot() */
  screenshotOptions?: Parameters<Page['screenshot']>[0];
}

/**
 * Capture a full-page screenshot and save it to the local snapshot directory.
 * Call this inside your Playwright tests.
 *
 * @example
 * import { snapshot } from 'visual-reg';
 * await snapshot(page, 'homepage');
 */
export async function snapshot(
  page: Page,
  name: string,
  options: SnapshotOptions = {}
): Promise<void> {
  const config: VisualRegConfig = await loadConfig();
  const snapshotDir = path.resolve(options.snapshotDir ?? config.snapshotDir);
  const currentDir = path.join(snapshotDir, 'current');

  await fs.mkdir(currentDir, { recursive: true });

  const filename = `${name}.png`;
  const filePath = path.join(currentDir, filename);

  await page.screenshot({
    fullPage: true,
    ...options.screenshotOptions,
    path: filePath,
    type: 'png',
  });

  const viewport = page.viewportSize() ?? undefined;
  const meta: SnapshotMeta = {
    name,
    path: path.join('current', filename),
    timestamp: new Date().toISOString(),
    viewport: viewport ?? undefined,
  };

  const manifest = await readManifest(snapshotDir);

  // Replace existing entry if name already present (re-run scenario)
  const existingIdx = manifest.snapshots.findIndex((s) => s.name === name);
  if (existingIdx >= 0) {
    manifest.snapshots[existingIdx] = meta;
  } else {
    manifest.snapshots.push(meta);
  }

  await writeManifest(snapshotDir, manifest);
}
