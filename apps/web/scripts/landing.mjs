// The landing page is one file and its images. This puts them where Next can serve them.
import { copyFileSync, cpSync, mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const at = path => fileURLToPath(new URL(path, import.meta.url))
mkdirSync(at('../public'), { recursive: true })
copyFileSync(at('../../../design/landing/index.html'), at('../public/landing.html'))
cpSync(at('../../../design/landing/assets'), at('../public/assets'), { recursive: true })
