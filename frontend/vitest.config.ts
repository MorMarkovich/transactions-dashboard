import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  test: {
    globals: true,
    environment: 'jsdom',
    // Node 26 exposes an undefined localStorage without a storage file.
    // Let jsdom provide the isolated browser storage in every worker.
    execArgv: process.allowedNodeEnvironmentFlags.has('--no-experimental-webstorage')
      ? ['--no-experimental-webstorage'] : [],
    setupFiles: './src/test/setup.ts',
  },
})
