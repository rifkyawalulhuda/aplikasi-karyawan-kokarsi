import { cpSync, existsSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * Menyalin PDF.js worker yang dipakai @quicktoolsone/pdf-compress ke
 * `public/pdf.js/pdf.worker.min.mjs`.
 *
 * Library tersebut menetapkan `GlobalWorkerOptions.workerSrc` ke path statis
 * `/pdf.js/pdf.worker.min.mjs`, sehingga file harus tersedia di folder public
 * agar kompresi PDF berjalan di dev maupun build produksi tanpa bergantung CDN.
 * Versi worker diambil dari paket yang sama (pdfjs-dist internal 4.10.38).
 */
const projectRoot = join(dirname(fileURLToPath(import.meta.url)), '..')
const sourceFile = join(
  projectRoot,
  'node_modules',
  '@quicktoolsone',
  'pdf-compress',
  'dist',
  'pdf.js',
  'pdf.worker.min.mjs'
)
const targetFile = join(projectRoot, 'public', 'pdf.js', 'pdf.worker.min.mjs')

if (!existsSync(sourceFile)) {
  console.error(`[sync-pdf-compress-worker] file worker tidak ditemukan: ${sourceFile}`)
  console.error('[sync-pdf-compress-worker] pasang dependensi dengan benar sebelum build.')
  process.exit(1)
}

mkdirSync(dirname(targetFile), { recursive: true })
cpSync(sourceFile, targetFile, { force: true })
console.log('[sync-pdf-compress-worker] pdf.worker.min.mjs disalin ke public/pdf.js/')
