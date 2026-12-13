import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'
import { createReadStream, existsSync, statSync } from 'node:fs'
import { extname, join, normalize } from 'node:path'

/**
 * Dev-only access to the owner's local hardware captures. The captures directory is
 * intentionally gitignored; this endpoint lets the offline librarian/arp viewer use the
 * validated backup without copying user data into the repository or production bundle.
 */
function localCaptures(): Plugin {
  const root = process.cwd()
  return {
    name: 'microx-local-captures',
    configureServer(server) {
      server.middlewares.use('/captures', (req, res, next) => {
        const url = (req.url ?? '/').split('?')[0]!
        const path = normalize(join(root, 'captures', url))
        if (!path.startsWith(join(root, 'captures')) || !existsSync(path) || !statSync(path).isFile()) return next()
        res.setHeader('content-type', extname(path) === '.syx' ? 'application/octet-stream' : 'application/octet-stream')
        createReadStream(path).pipe(res)
      })
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), localCaptures()],
  server: {
    // reachable on the LAN so a phone can open the dev build — note plain http on a
    // LAN IP is an insecure context, so Web MIDI stays hidden there unless the browser
    // treats the origin as secure (chrome flag) or the app is served over HTTPS
    host: true,
  },
  build: {
    // the main chunk is dominated by generated/spec.json (~1.5 MB of Korg MIDI
    // layout tables) which is required synchronously on first paint
    chunkSizeWarningLimit: 2200,
  },
})
