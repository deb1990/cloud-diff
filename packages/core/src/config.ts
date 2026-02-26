import { cosmiconfig } from 'cosmiconfig';
import { TypeScriptLoader } from 'cosmiconfig-typescript-loader';
import type { VisualRegConfig } from './types.js';

const MODULE_NAME = 'visual-reg';

const defaultConfig: VisualRegConfig = {
  snapshotDir: '.visual-reg',
  threshold: 0.01,
};

export function defineConfig(config: Partial<VisualRegConfig>): Partial<VisualRegConfig> {
  return config;
}

export async function loadConfig(cwd = process.cwd()): Promise<VisualRegConfig> {
  const explorer = cosmiconfig(MODULE_NAME, {
    searchPlaces: [
      `${MODULE_NAME}.config.ts`,
      `${MODULE_NAME}.config.js`,
      `${MODULE_NAME}.config.mjs`,
      `${MODULE_NAME}.config.json`,
      `.${MODULE_NAME}rc`,
      `.${MODULE_NAME}rc.json`,
    ],
    loaders: {
      '.ts': TypeScriptLoader(),
    },
  });

  const result = await explorer.search(cwd);
  const userConfig = (result?.config ?? {}) as Partial<VisualRegConfig>;

  return { ...defaultConfig, ...userConfig };
}

/**
 * Sanitize an org/repo string into a valid Azure Blob Storage container name.
 * Rules: lowercase, letters/numbers/hyphens only, 3–63 chars.
 */
export function sanitizeContainerName(name: string): string {
  const sanitized = name
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '');

  if (sanitized.length < 3) {
    throw new Error(
      `Container name "${name}" is too short after sanitization ("${sanitized}"). Minimum 3 characters.`
    );
  }

  return sanitized.slice(0, 63);
}

/**
 * Resolve the Azure container name from config or GITHUB_REPOSITORY env var.
 */
export function resolveContainerName(config: VisualRegConfig): string {
  if (config.azureContainer) {
    return sanitizeContainerName(config.azureContainer);
  }

  const githubRepo = process.env.GITHUB_REPOSITORY; // "owner/repo"
  if (githubRepo) {
    return sanitizeContainerName(githubRepo.replace('/', '-'));
  }

  throw new Error(
    'Cannot resolve Azure container name. Set "azureContainer" in visual-reg.config.json or run in GitHub Actions (GITHUB_REPOSITORY env var).'
  );
}

/**
 * Resolve the project prefix (orgname/reponame) used to namespace blobs within the container.
 * Must be explicitly set in config — no automatic fallback.
 */
export function resolveProject(config: VisualRegConfig): string {
  if (config.project) return config.project;

  throw new Error(
    '"project" is required in visual-reg.config.json (e.g. "project": "myorg/myrepo"). ' +
    'This is used as the folder name in Azure Blob Storage to separate projects.'
  );
}
