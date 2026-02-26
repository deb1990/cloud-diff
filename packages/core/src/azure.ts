import fs from 'node:fs/promises';
import type { Dirent } from 'node:fs';
import path from 'node:path';
import { BlobServiceClient, ContainerClient } from '@azure/storage-blob';

function getContainerClient(containerName: string): ContainerClient {
  const connectionString = process.env.AZURE_STORAGE_CONNECTION_STRING;
  if (!connectionString) {
    throw new Error(
      'AZURE_STORAGE_CONNECTION_STRING environment variable is not set.'
    );
  }
  const blobServiceClient = BlobServiceClient.fromConnectionString(connectionString);
  return blobServiceClient.getContainerClient(containerName);
}

/**
 * Download all baseline images from Azure to a local directory.
 * Blobs are namespaced under {project}/baselines/ within the container.
 */
export async function downloadBaselines(
  containerName: string,
  project: string,
  localBaselineDir: string
): Promise<string[]> {
  const containerClient = getContainerClient(containerName);

  await fs.mkdir(localBaselineDir, { recursive: true });

  const downloaded: string[] = [];
  const prefix = `${project}/baselines/`;

  for await (const blob of containerClient.listBlobsFlat({ prefix })) {
    const filename = blob.name.slice(prefix.length); // "homepage.png"
    if (!filename) continue;

    const localPath = path.join(localBaselineDir, filename);
    await fs.mkdir(path.dirname(localPath), { recursive: true });

    const blobClient = containerClient.getBlobClient(blob.name);
    await blobClient.downloadToFile(localPath);
    downloaded.push(filename);
  }

  return downloaded;
}

/**
 * Upload images from a local directory to {project}/baselines/ in Azure.
 * Throws if the {project}/baselines/ folder already exists in Azure —
 * prevents accidentally overwriting another project's screenshots.
 * Optionally filter to specific snapshot names.
 */
export async function uploadBaselines(
  containerName: string,
  project: string,
  localCurrentDir: string,
  names?: string[]
): Promise<void> {
  const containerClient = getContainerClient(containerName);

  await containerClient.createIfNotExists();

  // Fail if this project folder already exists in Azure
  const prefix = `${project}/baselines/`;
  const existing = await containerClient.listBlobsFlat({ prefix }).next();
  if (!existing.done) {
    throw new Error(
      `Project folder "${project}/baselines/" already exists in Azure container "${containerName}".\n` +
      `To avoid overwriting another project's screenshots, update-baseline only works for new projects.\n` +
      `If you intended to update existing baselines, use the Approve flow in the diff report.`
    );
  }

  const files = await fs.readdir(localCurrentDir);
  const pngFiles = files.filter((f) => f.endsWith('.png'));
  const toUpload = names
    ? pngFiles.filter((f: string) => names.includes(f.replace('.png', '')))
    : pngFiles;

  await Promise.all(
    toUpload.map(async (filename: string) => {
      const localPath = path.join(localCurrentDir, filename);
      const blobName = `${project}/baselines/${filename}`;
      const blockBlobClient = containerClient.getBlockBlobClient(blobName);
      await blockBlobClient.uploadFile(localPath, {
        blobHTTPHeaders: { blobContentType: 'image/png' },
      });
      console.log(`[visual-reg] Uploaded: ${blobName}`);
    })
  );
}

/**
 * Upload the report directory to Azure under {project}/reports/{sha}/.
 * Returns the public URL of the report index.html.
 */
export async function uploadReport(
  containerName: string,
  project: string,
  reportDir: string,
  sha: string
): Promise<string> {
  const containerClient = getContainerClient(containerName);
  await containerClient.createIfNotExists({
    access: 'blob', // public read for report files
  });

  const prefix = `${project}/reports/${sha}`;

  await uploadDirectory(containerClient, reportDir, prefix);

  const accountUrl = containerClient.url.split(`/${containerName}`)[0];
  return `${accountUrl}/${containerName}/${prefix}/index.html`;
}

async function uploadDirectory(
  containerClient: ContainerClient,
  localDir: string,
  blobPrefix: string
): Promise<void> {
  const entries = await fs.readdir(localDir, { withFileTypes: true });

  await Promise.all(
    entries.map(async (entry: Dirent) => {
      const localPath = path.join(localDir, entry.name);
      const blobName = `${blobPrefix}/${entry.name}`;

      if (entry.isDirectory()) {
        await uploadDirectory(containerClient, localPath, blobName);
      } else {
        const contentType = inferContentType(entry.name);
        const blockBlobClient = containerClient.getBlockBlobClient(blobName);
        await blockBlobClient.uploadFile(localPath, {
          blobHTTPHeaders: { blobContentType: contentType },
        });
      }
    })
  );
}

function inferContentType(filename: string): string {
  if (filename.endsWith('.html')) return 'text/html';
  if (filename.endsWith('.png')) return 'image/png';
  if (filename.endsWith('.js')) return 'application/javascript';
  if (filename.endsWith('.css')) return 'text/css';
  if (filename.endsWith('.json')) return 'application/json';
  return 'application/octet-stream';
}
