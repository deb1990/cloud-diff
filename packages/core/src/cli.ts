import { config as loadDotenv } from 'dotenv';
import { Command } from 'commander';
import path from 'node:path';

// Load .env from the project root (where the CLI is invoked) before anything else
loadDotenv({ path: path.resolve(process.cwd(), '.env') });
import { loadConfig, resolveContainerName, resolveProject } from './config.js';
import { compareAll } from './compare.js';
import { downloadBaselines, uploadBaselines, uploadReport } from './azure.js';
import { generateReport } from './report/generate.js';
import { generateApproveToken } from './token.js';
import type { CIContext } from './types.js';

const program = new Command();

program
  .name('visual-reg')
  .description('Visual regression testing CLI')
  .version('0.1.0');

/* ──────────────────────────────────────────
   compare
   Downloads baselines, runs comparison, generates report.
────────────────────────────────────────── */
program
  .command('compare')
  .description('Download baselines from Azure, compare with current screenshots, generate report')
  .option('--snapshot-dir <dir>', 'Override snapshot directory')
  .option('--no-fail-on-diff', 'Do not exit with code 1 when diffs are found')
  .option('--local', 'Skip Azure download — compare against baselines already on disk')
  .action(async (opts) => {
    const config = await loadConfig();
    if (opts.snapshotDir) config.snapshotDir = opts.snapshotDir;

    const snapshotDir = path.resolve(config.snapshotDir);
    const baselineDir = path.join(snapshotDir, 'baseline');

    if (opts.local) {
      console.log('[visual-reg] --local mode: skipping Azure download, using on-disk baselines.');
    } else {
      const containerName = resolveContainerName(config);
      const project = resolveProject(config);
      console.log(`[visual-reg] Downloading baselines from ${containerName}/${project}/baselines/`);
      await downloadBaselines(containerName, project, baselineDir);
    }

    console.log('[visual-reg] Comparing screenshots…');
    const result = await compareAll(snapshotDir, config);

    console.log(
      `[visual-reg] Results: ${result.passed} passed, ${result.changed} changed, ${result.newSnapshots} new`
    );

    console.log('[visual-reg] Generating report…');
    const reportPath = await generateReport(result, snapshotDir);
    console.log(`[visual-reg] Report: ${reportPath}`);

    if (opts.failOnDiff && result.failed) {
      console.error('[visual-reg] Visual differences detected. Review the report and approve or update baselines.');
      process.exit(1);
    }
  });

/* ──────────────────────────────────────────
   update-baseline
   Uploads current screenshots as new baselines.
────────────────────────────────────────── */
program
  .command('update-baseline')
  .description('Upload current screenshots to Azure as new baselines')
  .option('--snapshot-dir <dir>', 'Override snapshot directory')
  .option('--names <names>', 'Comma-separated snapshot names to upload (default: all)')
  .action(async (opts) => {
    const config = await loadConfig();
    if (opts.snapshotDir) config.snapshotDir = opts.snapshotDir;

    const snapshotDir = path.resolve(config.snapshotDir);
    const containerName = resolveContainerName(config);
    const project = resolveProject(config);
    const currentDir = path.join(snapshotDir, 'current');

    const names = opts.names
      ? (opts.names as string).split(',').map((n: string) => n.trim())
      : undefined;

    console.log(`[visual-reg] Uploading baselines to ${containerName}/${project}/baselines/`);
    await uploadBaselines(containerName, project, currentDir, names);
    console.log('[visual-reg] Baselines updated.');
  });

/* ──────────────────────────────────────────
   upload-report
   Uploads the generated report to Azure Blob Storage.
   Optionally embeds CI context for the Approve button.
────────────────────────────────────────── */
program
  .command('upload-report')
  .description('Upload the generated HTML report to Azure Blob Storage')
  .option('--snapshot-dir <dir>', 'Override snapshot directory')
  .option('--url-output <file>', 'Write the report URL to this file')
  .option('--check-run-id <id>', 'GitHub Check Run ID (for Approve button)')
  .action(async (opts) => {
    const config = await loadConfig();
    if (opts.snapshotDir) config.snapshotDir = opts.snapshotDir;

    const snapshotDir = path.resolve(config.snapshotDir);
    const containerName = resolveContainerName(config);

    const sha = process.env.GITHUB_SHA ?? 'local';
    const repoOwner = process.env.GITHUB_REPOSITORY_OWNER ?? '';
    const repoName = process.env.GITHUB_REPOSITORY?.split('/')[1] ?? '';

    // Build CI context if the Approve endpoint is configured and a check run ID was passed
    let ciContext: CIContext | undefined;
    if (config.githubApp?.approveEndpoint && opts.checkRunId) {
      const secret = process.env.APPROVE_SECRET;
      if (!secret) {
        console.error('[visual-reg] APPROVE_SECRET env var is required for the Approve button.');
        process.exit(1);
      }
      ciContext = {
        checkRunId: opts.checkRunId,
        repoOwner,
        repoName,
        sha,
        approveEndpoint: config.githubApp.approveEndpoint,
        approveToken: generateApproveToken(opts.checkRunId, sha, secret),
      };
    }

    console.log(`[visual-reg] Uploading report to container: ${containerName}`);

    // Re-generate report with absolute image URLs pointing to Azure
    const reportBaseUrl = `https://${getAccountName()}.blob.core.windows.net/${containerName}/reports/${sha}/report`;

    const manifestPath = path.join(snapshotDir, 'manifest.json');
    // Load existing compare results by re-comparing (images already on disk)
    const result = await compareAll(snapshotDir, config);
    await generateReport(result, snapshotDir, ciContext, reportBaseUrl);

    const project = resolveProject(config);
    const reportUrl = await uploadReport(containerName, project, path.join(snapshotDir, 'report'), sha);
    console.log(`[visual-reg] Report URL: ${reportUrl}`);

    if (opts.urlOutput) {
      const { default: fs } = await import('node:fs/promises');
      await fs.writeFile(opts.urlOutput, reportUrl, 'utf-8');
    }
  });

function getAccountName(): string {
  const connStr = process.env.AZURE_STORAGE_CONNECTION_STRING ?? '';
  const match = connStr.match(/AccountName=([^;]+)/);
  return match?.[1] ?? 'storageaccount';
}

program.parse(process.argv);
