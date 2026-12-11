import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    testTimeout: 60_000,
    hookTimeout: 60_000,
    // Les tests ouvrent de vraies bases SQLite : un fichier à la fois pour rester simple et fiable.
    fileParallelism: false
  }
})
