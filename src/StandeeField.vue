<script setup lang="ts">
import { computed, ref } from 'vue'
import { prepareImage } from './imageCompression'
import type { connection } from './connection'
import Icon from './Icon.vue'

const props = defineProps<{
  api: ReturnType<typeof connection>
  value?: string
  portrait?: string
  mixed?: boolean
}>()
const emit = defineEmits<{ change: [value: string]; busy: [value: boolean] }>()
const file = ref<HTMLInputElement>(), uploading = ref(false), error = ref('')
const custom = computed(() => props.value && props.value !== 'token' ? props.value : '')
async function upload() {
  const input = file.value!
  const source = input.files?.[0]
  input.value = ''
  if (!source || uploading.value) return
  error.value = ''
  uploading.value = true
  emit('busy', true)
  try {
    const ready = await prepareImage(source, false, true, () => {})
    const result = await props.api.upload(ready.file)
    if (file.value) emit('change', result.url)
  } catch (e) {
    error.value = e instanceof Error ? e.message : '立绘上传失败'
  } finally {
    uploading.value = false
    emit('busy', false)
  }
}
</script>

<template>
  <div class="art-field">
    <div class="row">
      <label>沙盘造型
        <select :value="mixed ? 'mixed' : value || ''" :disabled="uploading"
          @change="emit('change', ($event.target as HTMLSelectElement).value)">
          <option v-if="mixed" disabled value="mixed">多个值</option>
          <option value="">圆形徽章</option>
          <option value="token">棋图立牌</option>
          <option v-if="portrait" :value="portrait">导入立绘</option>
          <option v-if="custom && custom !== portrait" :value="custom">独立立绘</option>
        </select>
      </label>
      <input hidden type="file" ref="file" accept="image/png,image/webp,image/jpeg" @change="upload" />
      <button type="button" title="上传独立立绘" aria-label="上传独立立绘" :disabled="uploading" @click="file?.click()">
        <Icon name="upload" :size="16" />
      </button>
      <slot />
    </div>
    <small v-if="uploading" role="status">立绘上传中…</small>
    <small v-else-if="error" role="alert" class="danger">{{ error }}</small>
    <div v-else-if="custom && !mixed" class="sample">
      <img :src="custom" alt="沙盘立绘" />
      <small>随{{ $slots.default ? '模板' : '可见棋子' }}共享</small>
    </div>
  </div>
</template>

<style scoped>
.art-field { min-width: 0; }
.row { gap: 4px; }
label { flex: 1; min-width: 0; display: flex; align-items: center; justify-content: space-between; gap: 4px; }
select { width: min(58%, 126px); }
.sample { display: flex; align-items: center; gap: 9px; margin-top: 6px; }
img { object-fit: contain; width: 52px; height: 68px; background: #0e1514; border-radius: 4px; }
small { overflow-wrap: anywhere; }
</style>
