export { snapshot } from './snapshot.js';
export { compareAll } from './compare.js';
export { generateReport } from './report/generate.js';
export { downloadBaselines, uploadBaselines, uploadReport } from './azure.js';
export { loadConfig, defineConfig, sanitizeContainerName, resolveContainerName, resolveProject } from './config.js';
export { generateApproveToken, verifyApproveToken } from './token.js';
export type {
  VisualRegConfig,
  SnapshotMeta,
  Manifest,
  CompareResult,
  CompareAllResult,
  SnapshotStatus,
  CIContext,
} from './types.js';
