// Re-export kebijakan upload dari backend agar batas ukuran & tipe file
// di frontend dan backend selalu sinkron (satu sumber kebenaran).
export {
  ALLOWED_DOCUMENT_MIMES,
  ALLOWED_DOCUMENT_MIME_PATTERN,
  ALLOWED_IMAGE_MIMES,
  ALLOWED_IMAGE_MIME_PATTERN,
  ALLOWED_PDF_MIME,
  UPLOAD_LIMITS,
  UPLOAD_LIMITS_MB,
  isAllowedDocumentMime,
  isAllowedImageMime,
} from '../../backend/src/shared/upload-policy'
