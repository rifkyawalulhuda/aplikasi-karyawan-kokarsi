import { BadRequestException } from '@nestjs/common'
import { ALLOWED_DOCUMENT_MIMES, ALLOWED_IMAGE_MIMES } from './upload-policy'

type DetectedMime = 'image/jpeg' | 'image/png' | 'image/webp' | 'application/pdf' | undefined

const JPEG_SIGNATURE = [0xff, 0xd8, 0xff]
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
const RIFF_SIGNATURE = [0x52, 0x49, 0x46, 0x46] // "RIFF"
const WEBP_SIGNATURE = [0x57, 0x45, 0x42, 0x50] // "WEBP" pada offset 8
const PDF_SIGNATURE = [0x25, 0x50, 0x44, 0x46, 0x2d] // "%PDF-"

function matchesAt(buffer: Buffer, bytes: number[], offset = 0): boolean {
  if (buffer.length < offset + bytes.length) return false
  return bytes.every((byte, index) => buffer[offset + index] === byte)
}

/**
 * Deteksi MIME dari magic bytes untuk format yang dipakai aplikasi
 * (jpg, png, webp, pdf). Tidak mem-parsing struktur berkas, sehingga
 * tidak ada permukaan parser (pengganti `file-type` yang kini ESM-only).
 */
export function detectMimeFromBuffer(buffer: Buffer): DetectedMime {
  if (matchesAt(buffer, JPEG_SIGNATURE)) return 'image/jpeg'
  if (matchesAt(buffer, PNG_SIGNATURE)) return 'image/png'
  if (matchesAt(buffer, RIFF_SIGNATURE) && matchesAt(buffer, WEBP_SIGNATURE, 8)) return 'image/webp'
  if (matchesAt(buffer, PDF_SIGNATURE)) return 'application/pdf'
  return undefined
}

/**
 * Verifikasi magic bytes file gambar (jpg, png, webp).
 * Mencegah bypass validasi dengan memalsukan Content-Type header.
 */
export async function validateImageBuffer(buffer: Buffer): Promise<void> {
  const mime = detectMimeFromBuffer(buffer)
  if (!mime || !(ALLOWED_IMAGE_MIMES as readonly string[]).includes(mime)) {
    throw new BadRequestException('File bukan gambar yang valid (jpg, png, webp)')
  }
}

/**
 * Verifikasi magic bytes file PDF.
 */
export async function validatePdfBuffer(buffer: Buffer): Promise<void> {
  const mime = detectMimeFromBuffer(buffer)
  if (!mime || mime !== 'application/pdf') {
    throw new BadRequestException('File bukan PDF yang valid')
  }
}

/**
 * Verifikasi magic bytes file PDF atau gambar (jpg, png, webp).
 * Dipakai untuk upload yang menerima dokumen PDF maupun gambar.
 */
export async function validateDocumentBuffer(buffer: Buffer): Promise<void> {
  const mime = detectMimeFromBuffer(buffer)
  if (!mime || !(ALLOWED_DOCUMENT_MIMES as readonly string[]).includes(mime)) {
    throw new BadRequestException('File harus berupa PDF atau gambar yang valid (jpg, png, webp)')
  }
}

export { ALLOWED_IMAGE_MIMES }
