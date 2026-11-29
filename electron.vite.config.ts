import { resolve } from 'node:path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'

const alias = { '@shared': resolve(__dirname, 'src/shared') }

export default defineConfig({
  main: {
    resolve: { alias },
    // `npm run app` stamps each build so the installed app can tell a newer one from itself.
    define: {
      __BUILD_ID__: JSON.stringify(process.env.TERMINALVAS_BUILD_ID ?? 'dev'),
      __SOURCE_DIR__: JSON.stringify(__dirname),
      __RELEASE__: JSON.stringify(process.env.TERMINALVAS_RELEASE === '1')
    },
    build: {
      rolldownOptions: {
        // boot is the installed app's entry point; it decides which build of index to run.
        input: { index: resolve(__dirname, 'src/main/index.ts'), boot: resolve(__dirname, 'src/main/boot.ts') }
      }
    }
  },
  preload: { resolve: { alias } },
  renderer: {
    resolve: { alias },
    plugins: [react()],
    build: {
      rolldownOptions: {
        // The board, and the island that hangs from the camera notch.
        input: { index: resolve(__dirname, 'src/renderer/index.html'), notch: resolve(__dirname, 'src/renderer/notch.html') }
      }
    }
  }
})
