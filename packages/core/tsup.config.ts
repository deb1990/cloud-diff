import { defineConfig } from 'tsup';

const htmlLoader = {
  esbuildOptions(options: Record<string, unknown>) {
    options.loader = { ...(options.loader as object), '.html': 'text' };
  },
};

export default defineConfig([
  {
    entry: { index: 'src/index.ts' },
    format: ['esm'],
    dts: true,
    sourcemap: true,
    clean: true,
    ...htmlLoader,
  },
  {
    entry: { cli: 'src/cli.ts' },
    format: ['esm'],
    sourcemap: true,
    banner: { js: '#!/usr/bin/env node' },
    ...htmlLoader,
  },
]);
