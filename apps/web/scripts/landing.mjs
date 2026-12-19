// The landing page is designed as one self-contained file. This puts it where Next can serve it.
import { copyFileSync, mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const at = path => fileURLToPath(new URL(path, import.meta.url))
mkdirSync(at('../public'), { recursive: true })
copyFileSync(at('../../../design/landing/index.html'), at('../public/landing.html'))
