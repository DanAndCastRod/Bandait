import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url))

/**
 * Genera dist/sw.js (PWA sin conexion) desde sw/hub-sw.template.js con la lista de archivos del
 * build, sin dependencias. Se guarda todo lo que el Hub necesita para abrir sin red (JS, CSS,
 * workers, worklets, modelos de basic-pitch, iconos, manifiesto) y nada de los source maps. La
 * version es el hash de esa lista: cambia con cada build que cambie algun archivo.
 */
function hubServiceWorker(): Plugin {
  return {
    name: 'bandait-hub-sw',
    apply: 'build',
    generateBundle(_options, bundle) {
      const built = Object.keys(bundle).filter((name) => !name.endsWith('.map') && name !== 'index.html')
      const publicFiles = readdirSync(here('./public')).filter((name) => !name.startsWith('.'))
      const files = [...new Set([...built, ...publicFiles])].sort()
      const version = createHash('sha256').update(files.join('\n')).digest('hex').slice(0, 12)
      const source = readFileSync(here('./sw/hub-sw.template.js'), 'utf8')
        .replace("const VERSION = '__VERSION__'", `const VERSION = ${JSON.stringify(version)}`)
        .replace('const PRECACHE = __PRECACHE__', `const PRECACHE = ${JSON.stringify(files)}`)
      if (source.includes('__PRECACHE__') && !source.includes('const PRECACHE = [')) {
        this.error('sw/hub-sw.template.js: no se encontro "const PRECACHE = __PRECACHE__"')
      }
      this.emitFile({ type: 'asset', fileName: 'sw.js', source })
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  base: './',
  plugins: [react(), hubServiceWorker()],
  server: {
    // 5173 coincide con playwright.config.ts (proyecto leader-web). strictPort evita que Vite
    // salte a otro puerto en silencio y las pruebas golpeen otro servidor.
    port: 5173,
    strictPort: true,
    host: true,
  },
  build: {
    outDir: 'dist',
    sourcemap: true,
  },
})
