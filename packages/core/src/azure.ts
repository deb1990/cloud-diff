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
 * Returns the list of blob names that were downloaded.
 */
export async function downloadBaselines(
  containerName: string,
  localBaselineDir: string
): Promise<string[]> {
  const containerClient = getContainerClient(containerName);

  await fs.mkdir(localBaselineDir, { recursive: true });

  const downloaded: string[] = [];
  const prefix = 'baselines/';

  for await (const blob of containerClient.listBlobsFlat({ prefix })) {
    const blobName = blob.name; // e.g. "baselines/homepage.png"
    const filename = blobName.slice(prefix.length); // "homepage.png"
    if (!filename) continue;

    const localPath = path.join(localBaselineDir, filename);
    await fs.mkdir(path.dirname(localPath), { recursive: true });

    const blobClient = containerClient.getBlobClient(blobName);
    await blobClient.downloadToFile(localPath);
    downloaded.push(filename);
  }

  return downloaded;
}

/**
 * Upload images from a local directory to the baselines/ prefix in Azure.
 * Optionally filter to specific names.
 */
export async function uploadBaselines(
  containerName: string,
  localCurrentDir: string,
  names?: string[]
): Promise<void> {
  const containerClient = getContainerClient(containerName);

  // Ensure container exists
  await containerClient.createIfNotExists();

  const files = await fs.readdir(localCurrentDir);
  const pngFiles = files.filter((f) => f.endsWith('.png'));
  const toUpload = names
    ? pngFiles.filter((f: string) => names.includes(f.replace('.png', '')))
    : pngFiles;

  await Promise.all(
    toUpload.map(async (filename: string) => {
      const localPath = path.join(localCurrentDir, filename);
      const blobName = `baselines/${filename}`;
      const blockBlobClient = containerClient.getBlockBlobClient(blobName);
      await blockBlobClient.uploadFile(localPath, {
        blobHTTPHeaders: { blobContentType: 'image/png' },
      });
    })
  );
}

/**
 * Upload the entire report directory to Azure under reports/{sha}/.
 * Returns the public URL of the report index.html.
 */
export async function uploadReport(
  containerName: string,
  reportDir: string,
  sha: string
): Promise<string> {
  const containerClient = getContainerClient(containerName);
  await containerClient.createIfNotExists({
    access: 'blob', // public read for report files
  });

  const prefix = `reports/${sha}`;

  await uploadDirectory(containerClient, reportDir, prefix);

  // Return the URL for index.html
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
