import type { FileCompressionResult } from './useFileCompressor'

/**
 * Pembungkus kompresi untuk alur upload.
 *
 * Hasil kompresi di-cache per objek File asli sehingga retry upload tidak
 * mengompresi ulang file yang sama (yang bisa menurunkan kualitas gambar/PDF
 * berulang kali). File asli tidak boleh diganti dengan hasil kompresi di state
 * form; kirim `result.file` ke FormData dan biarkan `selectedFile` tetap asli.
 */
export function useCompressedUpload() {
  const { compressFile, isCompressing, progress, error } = useFileCompressor()
  const cache = new WeakMap<File, Promise<FileCompressionResult>>()

  function prepareFile(file: File): Promise<FileCompressionResult> {
    const cached = cache.get(file)
    if (cached) return cached

    const promise = compressFile(file).catch((err) => {
      // Jangan cache kegagalan tak terduga agar percobaan berikutnya bisa jalan.
      cache.delete(file)
      throw err
    })
    cache.set(file, promise)
    return promise
  }

  return {
    prepareFile,
    isCompressing,
    progress,
    error,
  }
}
