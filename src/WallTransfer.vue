<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import type { connection } from './connection'
import { thumb } from './assets'
import { walls, type State } from './model'
import { wallCapacity } from './geometry'
import { exportWalls, maxWallFile, parseWalls } from './wallData'
import Icon from './Icon.vue'

const props = defineProps<{ state: State; api: ReturnType<typeof connection> }>()
const emit = defineEmits(['close'])
const dialog = ref<HTMLDialogElement>()
const output = ref<HTMLTextAreaElement>()
const file = ref<HTMLInputElement>()
const exporting = ref(false), replace = ref(false), objects = ref(true), busy = ref(false)
const text = ref(''), source = ref(''), filename = ref(''), message = ref('')
const confirmed = ref<number>()
const board = computed(() => props.state.board)
const current = computed(() => props.state.scene.marks.filter(m => walls.includes(m.kind)))
const json = computed(() => exportWalls(board.value, current.value))
const parsed = computed(() => {
  const raw = filename.value ? source.value : text.value
  if (!raw.trim()) return {}
  try { return { data: parseWalls(raw, board.value, objects.value) } }
  catch (e) { return { error: (e as Error).message } }
})
const data = computed(() => parsed.value.data)
const items = computed(() => data.value?.items || [])
const available = computed(() => wallCapacity(props.state.scene.marks, replace.value))
const overflow = computed(() => items.value.length > available.value)
watch([text, filename, source, objects, replace, exporting, () => props.state.revision], () => {
  confirmed.value = undefined
  message.value = ''
})
onMounted(() => dialog.value?.showModal())
async function load() {
  const f = file.value?.files?.[0]
  if (!f) return
  file.value!.value = ''
  if (f.size > maxWallFile) {
    source.value = ''
    filename.value = f.name
    return
  }
  busy.value = true
  try {
    source.value = await f.text()
    filename.value = f.name
    text.value = ''
  } catch { source.value = ''; filename.value = f.name }
  finally { busy.value = false }
}
function paste(e: ClipboardEvent) {
  const raw = e.clipboardData?.getData('text/plain')
  if (!raw || raw.length < 256 * 1024) return
  // Avoid laying out the embedded base64 map in the text editor.
  e.preventDefault()
  source.value = raw
  filename.value = '剪贴板数据'
  text.value = ''
}
async function copy() {
  output.value?.select()
  try {
    if (!document.execCommand('copy')) await navigator.clipboard.writeText(json.value)
    message.value = '已复制墙体 JSON'
  } catch { message.value = '剪贴板不可用，已选中全文，请手动复制' }
}
async function save() {
  if (busy.value || !items.value.length || overflow.value) return
  if (replace.value && current.value.length && confirmed.value !== props.state.revision) {
    confirmed.value = props.state.revision
    return
  }
  busy.value = true
  const count = items.value.length
  const result = await props.api.update({ op: 'walls', items: items.value, replace: replace.value, revision: props.state.revision })
  busy.value = false
  if (!result) { message.value = props.api.message.value; return }
  props.api.tell(`已导入 ${count} 段墙体与门窗`)
  emit('close')
}
</script>

<template>
  <Teleport to="body">
    <dialog ref="dialog" aria-label="墙体数据" @cancel.prevent="!busy && emit('close')" @keydown.stop>
      <header class="row">
        <strong>墙体数据</strong>
        <button :aria-pressed="!exporting" :disabled="busy" @click="exporting = false">导入</button>
        <button :aria-pressed="exporting" :disabled="busy" @click="exporting = true">导出</button>
        <button aria-label="关闭" :disabled="busy" @click="emit('close')"><Icon name="x" /></button>
      </header>
      <section v-if="exporting">
        <label>当前地图 · {{ current.length }} 段墙体与门窗
          <textarea ref="output" rows="12" readonly :value="json" @focus="output?.select()" />
        </label>
        <button class="primary" @click="copy"><Icon name="copy" />复制 JSON</button>
      </section>
      <section v-else>
        <div class="row">
          <input ref="file" hidden type="file" accept=".dd2vtt,.uvtt,.df2vtt,.json" @change="load" />
          <button :disabled="busy" @click="file?.click()"><Icon name="upload" />选择文件</button>
          <span>{{ filename || 'JSON / DD2VTT' }}</span>
          <button v-if="filename" :disabled="busy" aria-label="移除文件" @click="filename = source = ''"><Icon name="x" /></button>
        </div>
        <textarea v-if="!filename" v-model="text" @paste="paste" :disabled="busy" rows="4" spellcheck="false"
          aria-label="墙体 JSON" placeholder="粘贴墙体 JSON 或 DD2VTT 数据" />
        <div v-if="filename && !source.trim()" role="alert">无法读取文件，请选择非空且不超过 64 MiB 的文件</div>
        <div v-if="parsed.error" role="alert">{{ parsed.error }}</div>
        <label v-if="data?.hasObjects"><input v-model="objects" type="checkbox" :disabled="busy" />包含物件遮挡</label>
        <svg :viewBox="`0 0 ${board.width} ${board.height}`" role="img" aria-label="墙体导入预览">
          <image :href="board.url || thumb(board)" width="100%" height="100%" preserveAspectRatio="none" opacity=".7" />
          <g v-for="(group, i) in [replace ? [] : current, items]" :key="i" :opacity="i ? 1 : .55">
            <line v-for="(m, j) in group" :key="j" :x1="m.points[0].x" :y1="m.points[0].y"
              :x2="m.points[1].x" :y2="m.points[1].y" vector-effect="non-scaling-stroke" stroke-width="2.5"
              :stroke="!i ? '#fff' : m.open ? '#68e5b6' : m.kind === 'door' ? '#ffb659' : m.kind === 'window' ? '#8fdfff' : '#ff7373'"
              :stroke-dasharray="m.open ? '4 3' : undefined" />
          </g>
        </svg>
        <div v-if="data" aria-live="polite">
          {{ data.dd ? 'DD2VTT' : 'JSON' }} · 待导入 {{ items.length }} 段
          <span v-if="data.skipped"> · 跳过 {{ data.skipped }} 段</span>
          <span v-if="data.clipped"> · 裁切 {{ data.clipped }} 段</span>
        </div>
        <div v-if="overflow" role="alert">场景还可容纳 {{ available }} 段，请精简数据</div>
        <div v-if="confirmed !== undefined" role="alert">将替换当前地图的 {{ current.length }} 段墙体与门窗</div>
        <footer class="row">
          <label><input type="checkbox" v-model="replace" :disabled="busy" />替换现有墙体与门窗</label>
          <button :class="replace ? 'danger' : 'primary'" :disabled="busy || !items.length || overflow" @click="save">
            {{ confirmed !== undefined ? '确认替换' : replace ? '替换导入' : '追加导入' }}
          </button>
        </footer>
      </section>
      <p v-if="message" role="status">{{ message }}</p>
    </dialog>
  </Teleport>
</template>

<style scoped>
dialog { margin: auto; padding: 0; width: min(540px, 95vw); max-height: 94dvh; color: inherit;
  border: 1px solid var(--line); background: #1b2221; border-radius: 8px; }
dialog::backdrop { background: #080c0ca6; }
header { padding: 8px 12px; border-bottom: 1px solid var(--line); }
header strong, footer label { margin-right: auto; }
button[aria-pressed=true] { background: var(--mint); color: #132823; }
section { padding: 12px; display: grid; grid-template-columns: minmax(0, 1fr); gap: 10px; }
textarea { display: block; resize: vertical; width: 100%; background: #101615; color: inherit;
  padding: 8px; border: 1px solid var(--line); border-radius: 5px; font: 12px/1.5 monospace; }
label textarea { margin-top: 8px; }
section > svg { width: 100%; height: min(30dvh, 260px); background: #101615; }
span { color: #bdceca; overflow-wrap: anywhere; }
footer, section .row { flex-wrap: wrap; }
label:has(input) { display: flex; align-items: center; gap: 5px; }
[role=alert], p { color: #ffd18d; }
p { margin: 0 12px 12px; }
</style>
