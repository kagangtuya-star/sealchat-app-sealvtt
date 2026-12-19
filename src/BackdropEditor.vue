<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { backdropMaterials, defaultBackdrop, type Backdrop } from './model'
import { backdropUrl } from './assets'
import { prepareImage } from './imageCompression'
import type { connection } from './connection'
import Icon from './Icon.vue'

const props = defineProps<{ api: ReturnType<typeof connection>; saved?: Backdrop }>()
const emit = defineEmits<{ preview: [draft?: Backdrop]; done: [] }>()
const layers = [['far', '远景'], ['near', '近景']] as const
const draft = ref({ ...defaultBackdrop(), ...props.saved })
const file = ref<HTMLInputElement>()
const target = ref<'far' | 'near'>('far')
const busy = ref(false), error = ref('')
const conflict = computed(() => draft.value.version !== (props.saved?.version ?? 0))
const percent = (n: number) => Math.round(n * 100) + '%'
const custom = (key: string) => key && !Object.keys(backdropMaterials).includes(key)
watch(draft, bg => emit('preview', bg), { deep: true, immediate: true })
onBeforeUnmount(() => emit('preview'))
function reset() {
  error.value = ''
  draft.value = { ...defaultBackdrop(), ...props.saved }
}
async function upload() {
  const input = file.value!
  const source = input.files?.[0]
  input.value = ''
  if (!source || busy.value) return
  busy.value = true
  error.value = ''
  try {
    const ready = await prepareImage(source, false, true, () => {})
    if (Math.max(ready.width, ready.height) > 4096) throw Error('背景长边不能超过 4096 像素')
    if (!file.value) return
    const result = await props.api.upload(ready.file)
    if (file.value) draft.value[target.value] = result.url
  } catch (e) {
    error.value = e instanceof Error ? e.message : '背景上传失败'
  } finally {
    busy.value = false
  }
}
async function save() {
  if (busy.value || conflict.value) return
  busy.value = true
  const result = await props.api.update({ op: 'backdrop', backdrop: draft.value })
  busy.value = false
  if (result) emit('done')
}
</script>

<template>
  <fieldset :disabled="busy">
    <input hidden type="file" ref="file" accept="image/png,image/webp,image/jpeg" @change="upload" />
    <div v-for="[key, name] in layers" :key="key" class="row">
      <img v-if="draft[key]" :src="backdropUrl(draft[key])" alt="" />
      <span v-else class="empty"><Icon name="image" :size="15" /></span>
      <label>{{ name }}
        <select v-model="draft[key]" :aria-label="name">
          <option value="">无</option>
          <option v-for="(label,id) in backdropMaterials" :key="id" :value="id">{{ label }}</option>
          <option v-if="custom(draft[key])" :value="draft[key]">自定义</option>
        </select>
      </label>
      <button :title="`上传${name}`" :aria-label="`上传${name}`" @click="target = key; file?.click()"><Icon name="upload" :size="16" /></button>
    </div>
    <label v-if="draft.near">近景不透明度<input type="range" aria-label="近景不透明度" v-model.number="draft.nearOpacity" min="0" max="1" step=".05" />
      <output>{{ percent(draft.nearOpacity) }}</output></label>
    <label>压暗<input type="range" aria-label="背景压暗" v-model.number="draft.dim" min="0" max="1" step=".05" />
      <output>{{ percent(draft.dim) }}</output></label>
    <label>视差<input type="range" aria-label="背景视差" v-model.number="draft.parallax" min="0" max="1" step=".05" />
      <output>{{ percent(draft.parallax) }}</output></label>
    <small v-if="conflict" role="alert">场景背景已更新，请重新载入</small>
    <small v-else-if="error" role="alert" class="danger">{{ error }}</small>
    <footer class="row">
      <button title="重新载入" aria-label="重新载入场景背景" @click="reset"><Icon name="rotate-ccw" :size="15" /></button>
      <small class="grow">{{ busy ? '处理中…' : '仅自己预览' }}</small>
      <button class="primary" :disabled="conflict" @click="save"><Icon name="check" :size="15" />应用到场景</button>
    </footer>
  </fieldset>
</template>

<style scoped>
fieldset { margin: 0; padding: 0; min-width: 0; border: 0; }
.row, label { display: flex; gap: 6px; align-items: center; min-height: 39px; }
label, select, input[type=range] { flex: 1; min-width: 0; }
img, .empty { display: grid; place-items: center; width: 40px; height: 30px; object-fit: cover; border-radius: 4px; background: #101615; }
output { width: 38px; text-align: right; font-variant-numeric: tabular-nums; }
footer { border-top: 1px solid var(--line); margin-top: 6px; padding-top: 6px; }
small { overflow-wrap: anywhere; }
</style>
