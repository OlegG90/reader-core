// Removes what the tests and `npm pack` leave: the package itself is source and has no build.
// Run with `npm run clean`. Deliberately keeps node_modules, apart from the caches inside it.
import { readdirSync, rmSync } from 'node:fs'

// Resolved from this file, so running it from another directory is safe.
const root = new URL('../', import.meta.url)
const archives = readdirSync(root).filter(name => /^reader-core-.*\.tgz$/.test(name))
for (const path of ['node_modules/.vite', 'node_modules/.vitest-cache', ...archives]) {
  rmSync(new URL(path, root), { recursive: true, force: true })
  console.log(`removed ${path}`)
}
