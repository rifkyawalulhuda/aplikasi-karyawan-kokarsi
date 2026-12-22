/**
 * Satu sumber batas ukuran & tipe file upload untuk backend dan frontend.
 * Frontend mengimpor ulang lewat `app/utils/upload-policy.ts` agar tidak ada
 * angka 10 MB / 20 MB yang ditulis ulang di tiap controller/form.
 */
export const MB = 1024 * 1024

export const UPLOAD_LIMITS = {
  /** Dokumen PDF/gambar: kontrak, dokumen karyawan, SP, vendor, legal, arsip, akte. */
  DOCUMENT: 10 * MB,
  /** Lampiran kartu Space (PDF/gambar). */
  SPACE_ATTACHMENT: 20 * MB,
  /** Gambar umum: gambar login, gambar dokumen Space. */
  IMAGE: 5 * MB,
  /** Foto/logo kecil: foto profil, foto karyawan, logo, foto struktur organisasi. */
  PHOTO: 2 * MB,
  /** Import spreadsheet. */
  IMPORT: 10 * MB,
} as const

export const UPLOAD_LIMITS_MB = {
  DOCUMENT: UPLOAD_LIMITS.DOCUMENT / MB,
  SPACE_ATTACHMENT: UPLOAD_LIMITS.SPACE_ATTACHMENT / MB,
} as const

export const ALLOWED_PDF_MIME = 'application/pdf'
export const ALLOWED_IMAGE_MIMES = ['image/jpeg', 'image/png', 'image/webp'] as const
export const ALLOWED_DOCUMENT_MIMES = [ALLOWED_PDF_MIME, ...ALLOWED_IMAGE_MIMES] as const

export const ALLOWED_IMAGE_MIME_PATTERN = /\/(jpg|jpeg|png|webp)$/
export const ALLOWED_DOCUMENT_MIME_PATTERN = /\/(jpg|jpeg|png|webp|pdf)$/

export function isAllowedDocumentMime(mime: string): boolean {
  return (ALLOWED_DOCUMENT_MIMES as readonly string[]).includes(mime)
}

export function isAllowedImageMime(mime: string): boolean {
  return (ALLOWED_IMAGE_MIMES as readonly string[]).includes(mime)
}
