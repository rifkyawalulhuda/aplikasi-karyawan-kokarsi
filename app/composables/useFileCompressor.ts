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
/**
 * PDF dengan banyak halaman (mis. hasil scan ratusan halaman) tidak dirender
 * ulang per halaman karena bisa memakan waktu bermenit-menit dan memori besar.
 * Untuk kasus itu cukup optimasi lossless (object stream) yang cepat.
 */
export const PDF_RASTER_MAX_PAGES = 25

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
 * Kompresi file otomatis di sisi browser:
 * - Gambar (JPEG/PNG/WEBP): browser-image-compression di Web Worker.
 * - PDF: @quicktoolsone/pdf-compress preset `balanced`; PDF lebih dari 25
 *   halaman memakai `lossless` agar tidak memakan waktu/memori berlebihan.
 * - Tipe lain, file terlalu besar, gagal, atau hasil tidak lebih kecil:
 *   kembalikan file asli tanpa melempar error agar upload tetap berjalan.
 */
export function useFileCompressor() {
  const isCompressing = ref(false)
  const progress = ref(0)
  const error = ref<string | null>(null)

  function fallbackResult(file: File): FileCompressionResult {
    return {
      file,
      originalSize: file.size,
      compressedSize: file.size,
      isCompressed: false,
    }
  }

  async function compressFile(file: File): Promise<FileCompressionResult> {
    const originalSize = file.size
    error.value = null
    progress.value = 0

    if (typeof window === 'undefined' || !file || originalSize === 0) {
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

      isCompressing.value = true
      try {
        const { compress } = await import('@quicktoolsone/pdf-compress')
        const buffer = await file.arrayBuffer()
        const { PDFDocument } = await import('pdf-lib')
        const pdf = await PDFDocument.load(buffer, {
          updateMetadata: false,
          ignoreEncryption: true,
        })
        const pageCount = pdf.getPageCount()
        const preset = pageCount > PDF_RASTER_MAX_PAGES ? 'lossless' : 'balanced'
        const result = await compress(buffer, {
          preset,
          timeout: PDF_COMPRESSION_TIMEOUT_MS,
          onProgress: (event) => {
            progress.value = clampProgress(event.progress)
          },
        })
        progress.value = 100

        const compressedSize = result.pdf?.byteLength ?? result.stats?.compressedSize ?? 0
        if (!result.pdf || !compressedSize || compressedSize >= originalSize) {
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
        isCompressing.value = false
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
