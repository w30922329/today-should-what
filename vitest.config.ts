import { defineConfig } from 'vitest/config'
import vue from '@vitejs/plugin-vue'
import { fileURLToPath } from 'node:url'

const r = (p: string) => fileURLToPath(new URL(p, import.meta.url))

export default defineConfig({
  plugins: [vue()],
  resolve: {
    alias: {
      '@app/shared': r('./packages/shared/src/index.ts'),
      '@app/domain': r('./packages/domain/src/index.ts'),
      '@app/data': r('./packages/data/src/index.ts'),
      '@': r('./apps/web/src'),
      // Vite 内置清单缺 node:sqlite，交给运行时的 shim
      'node:sqlite': r('./apps/api/test/sqlite-shim.ts'),
    },
  },
  test: {
    include: ['packages/*/test/**/*.test.ts', 'apps/*/test/**/*.test.ts'],
    environment: 'node',
    reporters: 'default',
    server: {
      deps: {
        // node: 内置模块必须交给运行时，不能进 Vite 的打包图
        external: ['node:sqlite'],
      },
    },
  },
})
