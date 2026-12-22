import { ref } from 'vue'
import type { PDFDocument } from 'pdf-lib'
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'

export interface FileCompressionResult {
  file: File
  originalSize: number
  compressedSize: number
  isCompressed: boolean
}

export const COMPRESSIBLE_IMAGE_MIMES = ['image/jpeg', 'image/png', 'image/webp'] as const
export const COMPRESSIBLE_PDF_MIME = 'application/pdf'

export const IMAGE_COMPRESSION_OPTIONS = {
  maxSizeMB: 1,
  maxWidthOrHeight: 1920,
  useWebWorker: true,
} as const

/** Batas aman agar kompresi PDF tidak menghabiskan memori browser (OOM). */
export const MAX_PDF_SIZE_FOR_COMPRESSION = 20 * 1024 * 1024
export const PDF_COMPRESSION_TIMEOUT_MS = 120_000
export const PDF_TEXT_DETECTION_TIMEOUT_MS = 15_000
/**
 * PDF dengan banyak halaman (mis. hasil scan ratusan halaman) tidak dirender
 * ulang per halaman karena bisa memakan waktu bermenit-menit dan memori besar.
 * Untuk kasus itu cukup optimasi lossless (object stream) yang cepat.
 */
export const PDF_RASTER_MAX_PAGES = 25

const PDF_WASM_URL = '/pdfjs-wasm/'
const PDF_TEXT_CHUNK_SIZE = 256 * 1024
const PDF_TEXT_CHUNK_OVERLAP = 256

function isImageMime(mime: string): boolean {
  return (COMPRESSIBLE_IMAGE_MIMES as readonly string[]).includes(mime)
}

function clampProgress(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.min(100, Math.max(0, Math.round(value)))
}

function errorMessage(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message) return err.message
  if (typeof err === 'string' && err) return err
  return fallback
}

/**
 * Memberi batas waktu pada promise. Library PDF tidak benar-benar
 * membatalkan pekerjaannya, jadi hasil yang datang terlambat diabaikan
 * lewat pengecekan `isCurrent()` di pemanggil.
 */
function withTimeout<T>(promise: Promise<T>, timeoutMs: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), timeoutMs)
  })

  return Promise.race([promise, timeout]).finally(() => {
    if (timer) clearTimeout(timer)
  })
}

function* pdfTextChunks(buffer: ArrayBuffer): Generator<string> {
  const bytes = new Uint8Array(buffer)
  const decoder = new TextDecoder('latin1')

  for (let offset = 0; offset < bytes.length; offset += PDF_TEXT_CHUNK_SIZE) {
    const start = Math.max(0, offset - PDF_TEXT_CHUNK_OVERLAP)
    const end = Math.min(bytes.length, offset + PDF_TEXT_CHUNK_SIZE)
    yield decoder.decode(bytes.subarray(start, end))
  }
}

function pdfContainsAny(buffer: ArrayBuffer, patterns: RegExp[]): boolean {
  for (const text of pdfTextChunks(buffer)) {
    if (patterns.some(pattern => pattern.test(text))) return true
  }
  return false
}

/**
 * Deteksi tanda tangan digital dari kamus signature PDF. PDF yang sudah
 * ditandatangani tidak boleh ditulis ulang karena setiap perubahan byte
 * membatalkan signature tersebut.
 */
export function pdfHasDigitalSignature(buffer: ArrayBuffer): boolean {
  let hasByteRange = false
  let hasSignatureType = false

  for (const text of pdfTextChunks(buffer)) {
    if (!hasByteRange && /\/ByteRange\s*\[/.test(text)) hasByteRange = true
    if (!hasSignatureType && /\/Type\s*\/Sig\b/.test(text)) hasSignatureType = true
    if (hasByteRange && hasSignatureType) return true
  }

  return false
}

/**
 * Deteksi text layer memakai PDF.js. Pemanggil biasanya mengirim jumlah
 * halaman PDF agar seluruh halaman diperiksa; parameter `maxPages` hanya
 * batas pengaman. Jika deteksi gagal, pemanggil memakai `lossless`.
 */
export async function pdfHasTextLayer(
  buffer: ArrayBuffer,
  maxPages = PDF_RASTER_MAX_PAGES,
): Promise<boolean> {
  const pdfjs = await import('pdfjs-dist')
  pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl

  const loadingTask = pdfjs.getDocument({
    // PDF.js memindahkan ArrayBuffer ke worker. Kirim salinan agar buffer
    // asli tetap bisa dipakai library kompresor setelah deteksi selesai.
    data: new Uint8Array(buffer.slice(0)),
    wasmUrl: PDF_WASM_URL,
  })

  try {
    const pdfDocument = await loadingTask.promise
    const limit = Math.min(pdfDocument.numPages, maxPages)
    for (let pageNumber = 1; pageNumber <= limit; pageNumber++) {
      const page = await pdfDocument.getPage(pageNumber)
      const content = await page.getTextContent()
      if (content.items.some(item => 'str' in item && item.str.trim().length > 0)) {
        return true
      }
    }
    return false
  } finally {
    await loadingTask.destroy()
  }
}

/**
 * Form field, anotasi, dan bookmark tidak bisa dipulihkan oleh preset
 * `balanced` karena preset itu mengganti seluruh halaman dengan gambar.
 */
function pdfHasInteractiveContent(pdf: PDFDocument, buffer: ArrayBuffer): boolean {
  try {
    if (pdf.getForm().getFields().length > 0) return true
  } catch {
    return true
  }

  return pdfContainsAny(buffer, [
    // `/Annots []` adalah array kosong yang ditulis pdf-lib; abaikan.
    /\/Annots\s*\[\s*[^\]\s]/,
    /\/Annots\s+\d+\s+\d+\s+R/,
    /\/Outlines\s+\d+\s+\d+\s+R/,
  ])
}

export function choosePdfPreset(
  pageCount: number,
  hasTextLayer: boolean,
  hasInteractiveContent: boolean,
): 'lossless' | 'balanced' {
  if (pageCount <= 0 || pageCount > PDF_RASTER_MAX_PAGES) return 'lossless'
  return hasTextLayer || hasInteractiveContent ? 'lossless' : 'balanced'
}

/**
 * Kompresi file otomatis di sisi browser:
 * - Gambar (JPEG/PNG/WEBP): browser-image-compression di Web Worker.
 * - PDF: PDF yang punya text layer, form, anotasi, bookmark, atau banyak
 *   halaman memakai preset `lossless`. Preset `balanced` (rasterisasi halaman)
 *   hanya dipakai untuk PDF yang benar-benar berisi gambar/scan.
 * - PDF bertanda tangan digital tidak disentuh agar signature tetap valid.
 * - Tipe lain, file terlalu besar, PDF terproteksi/rusak, gagal, atau hasil
 *   tidak lebih kecil: kembalikan file asli tanpa melempar error.
 */
export function useFileCompressor() {
  const isCompressing = ref(false)
  const progress = ref(0)
  const error = ref<string | null>(null)
  let activePdfJob = 0

  function fallbackResult(file: File): FileCompressionResult {
    const size = file?.size ?? 0
    return {
      file,
      originalSize: size,
      compressedSize: size,
      isCompressed: false,
    }
  }

  async function compressFile(file: File): Promise<FileCompressionResult> {
    error.value = null
    progress.value = 0

    if (typeof window === 'undefined' || !file) {
      return fallbackResult(file)
    }

    const originalSize = file.size
    if (originalSize === 0) {
      return fallbackResult(file)
    }

    if (isImageMime(file.type)) {
      isCompressing.value = true
      try {
        const { default: imageCompression } = await import('browser-image-compression')
        const compressed = await imageCompression(file, {
          ...IMAGE_COMPRESSION_OPTIONS,
          onProgress: (value: number) => {
            progress.value = clampProgress(value)
          },
        })
        progress.value = 100

        if (!compressed || compressed.size >= originalSize) {
          return fallbackResult(file)
        }

        return {
          file: compressed,
          originalSize,
          compressedSize: compressed.size,
          isCompressed: true,
        }
      } catch (err) {
        error.value = errorMessage(err, 'Gagal mengompresi gambar')
        return fallbackResult(file)
      } finally {
        isCompressing.value = false
      }
    }

    if (file.type === COMPRESSIBLE_PDF_MIME) {
      if (originalSize > MAX_PDF_SIZE_FOR_COMPRESSION) {
        error.value = `PDF melebihi ${Math.round(MAX_PDF_SIZE_FOR_COMPRESSION / 1024 / 1024)} MB sehingga tidak dikompresi.`
        return fallbackResult(file)
      }

      const jobId = ++activePdfJob
      let jobActive = true
      const isCurrent = () => jobActive && jobId === activePdfJob
      const finishJob = () => {
        jobActive = false
        if (jobId === activePdfJob) isCompressing.value = false
      }

      isCompressing.value = true
      try {
        const { compress } = await import('@quicktoolsone/pdf-compress')
        const buffer = await file.arrayBuffer()

        if (pdfHasDigitalSignature(buffer)) {
          error.value = 'PDF bertanda tangan digital tidak dikompresi agar signature tetap valid.'
          return fallbackResult(file)
        }

        const { PDFDocument } = await import('pdf-lib')
        let pdf: PDFDocument
        try {
          pdf = await PDFDocument.load(buffer, { updateMetadata: false })
        } catch {
          error.value = 'PDF terproteksi atau rusak sehingga tidak dikompresi.'
          return fallbackResult(file)
        }

        if (pdf.isEncrypted) {
          error.value = 'PDF terproteksi password sehingga tidak dikompresi.'
          return fallbackResult(file)
        }

        const pageCount = pdf.getPageCount()
        let hasTextLayer = true
        let hasInteractiveContent = true

        if (pageCount <= PDF_RASTER_MAX_PAGES) {
          try {
            hasTextLayer = await withTimeout(
              pdfHasTextLayer(buffer, pageCount),
              PDF_TEXT_DETECTION_TIMEOUT_MS,
              'Deteksi text layer PDF melebihi batas waktu.',
            )
          } catch {
            // Jika deteksi gagal, pilih jalur aman: jangan rasterisasi.
            hasTextLayer = true
          }
          hasInteractiveContent = pdfHasInteractiveContent(pdf, buffer)
        }

        const preset = choosePdfPreset(pageCount, hasTextLayer, hasInteractiveContent)
        const result = await withTimeout(
          compress(buffer, {
            preset,
            onProgress: (event) => {
              if (isCurrent()) progress.value = clampProgress(event.progress)
            },
          }),
          PDF_COMPRESSION_TIMEOUT_MS,
          'Kompresi PDF melebihi batas waktu.',
        )

        if (!isCurrent()) return fallbackResult(file)
        progress.value = 100

        const compressedSize = result.pdf?.byteLength ?? result.stats?.compressedSize ?? 0
        if (!result.pdf || !compressedSize || compressedSize >= originalSize) {
          return fallbackResult(file)
        }

        // Pastikan hasil masih PDF yang bisa dibaca dan jumlah halamannya sama.
        try {
          const verified = await PDFDocument.load(result.pdf, { updateMetadata: false })
          if (verified.isEncrypted || verified.getPageCount() !== pageCount) {
            error.value = 'Hasil kompresi PDF tidak valid sehingga file asli dipakai.'
            return fallbackResult(file)
          }
        } catch {
          error.value = 'Hasil kompresi PDF tidak valid sehingga file asli dipakai.'
          return fallbackResult(file)
        }

        const compressedFile = new File([result.pdf], file.name, {
          type: COMPRESSIBLE_PDF_MIME,
          lastModified: file.lastModified,
        })

        return {
          file: compressedFile,
          originalSize,
          compressedSize,
          isCompressed: true,
        }
      } catch (err) {
        error.value = errorMessage(err, 'Gagal mengompresi PDF')
        return fallbackResult(file)
      } finally {
        finishJob()
      }
    }

    return fallbackResult(file)
  }

  return {
    isCompressing,
    progress,
    error,
    compressFile,
  }
}
