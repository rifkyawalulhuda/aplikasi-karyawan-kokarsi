<script setup lang="ts">
import type { FileCompressionResult } from '~/composables/useFileCompressor'

const props = withDefaults(defineProps<{
  uploadUrl?: string
}>(), {
  uploadUrl: '/api/upload',
})

const emit = defineEmits<{
  uploaded: [response: unknown]
}>()

const toast = useToast()
const { isCompressing, progress, error, compressFile } = useFileCompressor()

const inputRef = ref<HTMLInputElement | null>(null)
const result = ref<FileCompressionResult | null>(null)
const uploading = ref(false)
const uploadError = ref('')
const uploaded = ref(false)

const ACCEPT = 'image/jpeg,image/png,image/webp,application/pdf'

const savedPercent = computed(() => {
  if (!result.value?.isCompressed || result.value.originalSize <= 0) return 0
  return Math.max(0, Math.round((1 - result.value.compressedSize / result.value.originalSize) * 100))
})

const sizeSummary = computed(() => {
  const current = result.value
  if (!current) return ''
  if (!current.isCompressed) {
    return `${formatSize(current.originalSize)} (tidak dikompresi)`
  }
  return `${formatSize(current.originalSize)} → ${formatSize(current.compressedSize)} (Hemat ${savedPercent.value}%)`
})

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

function pickFile() {
  inputRef.value?.click()
}

async function onFileChange(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return

  result.value = null
  uploadError.value = ''
  uploaded.value = false
  result.value = await compressFile(file)
  input.value = ''
}

async function uploadFile() {
  if (!result.value || uploading.value || isCompressing.value) return

  uploading.value = true
  uploadError.value = ''
  try {
    const formData = new FormData()
    formData.append('file', result.value.file)

    // Native fetch: $fetch/ofetch tidak aman untuk multipart FormData di proyek ini.
    const response = await fetch(props.uploadUrl, {
      method: 'POST',
      body: formData,
      credentials: 'include',
    })
    const data = await response.json().catch(() => ({}))
    if (!response.ok) {
      throw new Error((data as { message?: string })?.message ?? `Upload gagal (${response.status})`)
    }

    uploaded.value = true
    emit('uploaded', data)
    toast.add({
      title: 'Upload berhasil',
      description: `File "${result.value.file.name}" berhasil diunggah.`,
      color: 'success',
    })
  } catch (err) {
    uploadError.value = err instanceof Error ? err.message : 'Gagal mengunggah file'
    toast.add({
      title: 'Gagal upload',
      description: uploadError.value,
      color: 'error',
    })
  } finally {
    uploading.value = false
  }
}
</script>

<template>
  <div class="rounded-xl border border-default bg-elevated/20 p-4">
    <input
      ref="inputRef"
      type="file"
      class="hidden"
      :accept="ACCEPT"
      @change="onFileChange"
    >

    <div
      role="button"
      tabindex="0"
      class="flex items-center gap-3 rounded-xl border border-dashed p-3 text-left transition-colors"
      :class="isCompressing
        ? 'cursor-wait border-primary/40 bg-primary/5'
        : 'border-default hover:border-primary/40 hover:bg-elevated/40'"
      :aria-label="isCompressing ? 'Sedang mengompresi file' : 'Pilih file gambar atau PDF'"
      @click="isCompressing ? undefined : pickFile()"
      @keydown.enter.prevent="isCompressing ? undefined : pickFile()"
      @keydown.space.prevent="isCompressing ? undefined : pickFile()"
    >
      <span class="flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
        <UIcon
          :name="isCompressing ? 'i-lucide-loader-circle' : 'i-lucide-upload-cloud'"
          class="size-5"
          :class="isCompressing ? 'animate-spin' : ''"
          aria-hidden="true"
        />
      </span>
      <span class="min-w-0 flex-1">
        <span class="block text-sm font-medium text-highlighted">
          {{ isCompressing ? 'Mengompresi file...' : 'Pilih gambar atau dokumen PDF' }}
        </span>
        <span class="mt-0.5 block text-xs text-muted">
          JPG, PNG, WEBP, atau PDF. File dikompresi otomatis sebelum diunggah.
        </span>
      </span>
      <UButton
        v-if="!isCompressing"
        label="Pilih File"
        size="sm"
        color="neutral"
        variant="outline"
        @click.stop="pickFile"
      />
    </div>

    <div v-if="isCompressing" class="mt-3">
      <div class="mb-1 flex items-center justify-between text-xs text-muted">
        <span>Memproses file...</span>
        <span>{{ progress }}%</span>
      </div>
      <div class="h-2 overflow-hidden rounded-full bg-elevated">
        <div
          class="h-full rounded-full bg-primary transition-all duration-200"
          :style="{ width: `${progress}%` }"
        />
      </div>
    </div>

    <p
      v-if="error"
      class="mt-2 flex items-center gap-1.5 text-xs text-warning-600 dark:text-warning-400"
    >
      <UIcon name="i-lucide-triangle-alert" class="size-3.5 shrink-0" aria-hidden="true" />
      <span>{{ error }} File asli tetap dapat diunggah.</span>
    </p>

    <div
      v-if="result && !isCompressing"
      class="mt-3 flex items-center gap-3 rounded-xl border border-default bg-default p-3"
    >
      <span class="flex size-10 shrink-0 items-center justify-center rounded-lg bg-success/10 text-success">
        <UIcon
          :name="result.file.type === 'application/pdf' ? 'i-lucide-file-text' : 'i-lucide-image'"
          class="size-5"
          aria-hidden="true"
        />
      </span>
      <div class="min-w-0 flex-1">
        <p class="truncate text-sm font-medium text-highlighted">
          {{ result.file.name }}
        </p>
        <p class="mt-0.5 text-xs text-muted">
          {{ sizeSummary }}
        </p>
      </div>
      <UBadge
        v-if="result.isCompressed"
        :label="`-${savedPercent}%`"
        color="success"
        variant="subtle"
        size="sm"
      />
    </div>

    <p
      v-if="uploaded"
      class="mt-3 flex items-center gap-1.5 text-xs text-success-600 dark:text-success-400"
    >
      <UIcon name="i-lucide-circle-check" class="size-3.5 shrink-0" aria-hidden="true" />
      <span>File berhasil diunggah.</span>
    </p>

    <p
      v-if="uploadError"
      class="mt-2 flex items-center gap-1.5 text-xs text-error-600 dark:text-error-400"
    >
      <UIcon name="i-lucide-circle-alert" class="size-3.5 shrink-0" aria-hidden="true" />
      <span>{{ uploadError }}</span>
    </p>

    <div class="mt-3 flex justify-end">
      <UButton
        label="Upload"
        icon="i-lucide-upload"
        color="primary"
        :loading="uploading"
        :disabled="!result || isCompressing || uploading"
        @click="uploadFile"
      />
    </div>
  </div>
</template>
