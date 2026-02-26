import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CIContext, CompareAllResult, CompareResult } from '../types.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

interface ReportSnapshot {
  name: string;
  status: string;
  diffRatio: number;
  baselinePath: string | null;
  currentPath: string;
  diffPath: string | null;
}

/**
 * Generate a self-contained HTML report in snapshotDir/report/.
 *
 * @param result      Output from compareAll()
 * @param snapshotDir Absolute path to the snapshot directory
 * @param ciContext   Optional CI metadata to embed the Approve button
 * @param baseUrl     If set, image paths are rewritten to absolute URLs (for Azure-hosted reports)
 */
export async function generateReport(
  result: CompareAllResult,
  snapshotDir: string,
  ciContext?: CIContext,
  baseUrl?: string
): Promise<string> {
  const reportDir = path.join(snapshotDir, 'report');
  await fs.mkdir(reportDir, { recursive: true });

  // Copy images into report dir so the HTML can reference them with relative paths
  // (or use baseUrl for CI-hosted reports)
  const imagesDir = path.join(reportDir, 'images');
  await fs.mkdir(imagesDir, { recursive: true });

  const snapshots: ReportSnapshot[] = await Promise.all(
    result.results.map(async (r: CompareResult) => {
      const copyImage = async (src: string | null, prefix: string): Promise<string | null> => {
        if (!src) return null;
        const dest = path.join(imagesDir, `${prefix}-${r.name}.png`);
        await fs.copyFile(src, dest).catch(() => null);
        const relative = `images/${prefix}-${r.name}.png`;
        return baseUrl ? `${baseUrl}/images/${prefix}-${r.name}.png` : relative;
      };

      return {
        name: r.name,
        status: r.status,
        diffRatio: r.diffRatio,
        baselinePath: await copyImage(r.baselinePath, 'baseline'),
        currentPath: (await copyImage(r.currentPath, 'current')) ?? '',
        diffPath: await copyImage(r.diffPath, 'diff'),
      };
    })
  );

  const templatePath = path.join(__dirname, 'template.html');
  let html = await fs.readFile(templatePath, 'utf-8');

  // Inject snapshot data
  html = html.replace('__SNAPSHOTS_JSON__', JSON.stringify(snapshots));

  // Inject CI context if provided
  if (ciContext) {
    const ciScript = `<script>window.VISUAL_REG_CI = ${JSON.stringify(ciContext)};</script>`;
    html = html.replace('</head>', `${ciScript}\n</head>`);
  }

  const outPath = path.join(reportDir, 'index.html');
  await fs.writeFile(outPath, html, 'utf-8');

  return outPath;
}
