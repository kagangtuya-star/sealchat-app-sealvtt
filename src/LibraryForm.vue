<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from 'vue'
import { defaultGrid, type Asset, type Board, type Grid } from './model'
import Icon from './Icon.vue'
const props = defineProps<{
  kind: 'move' | 'rename' | 'grid' | 'delete'
  items: Asset[]
  skipped: number
  folders: string[]
  paths: { id: string; title: string }[]
  folder: string
  maps: boolean
}>()
const emit = defineEmits<{ cancel: []; submit: [payload: any] }>()
const root = ref<HTMLFormElement>()
const target = ref(props.folder || props.folders[0] || '')
const newFolder = ref('')
const mode = ref<'number' | 'replace'>('number')
const prefix = ref((props.items[0]?.name.replace(/\s*\d+$/, '') || '') + ' ')
const start = ref(1)
const find = ref('')
const replacement = ref('')
const first = (props.items[0] as Board | undefined)?.grid || defaultGrid
const grid = ref<Pick<Grid, 'type' | 'size' | 'distance' | 'unit' | 'metric' | 'snap'>>({
  type: first.type,
  size: first.size,
  distance: first.distance,
  unit: first.unit,
  metric: first.metric,
  snap: first.snap,
})
const names = computed(() =>
  props.items.map((a, i) =>
    mode.value === 'number'
      ? `${prefix.value}${start.value + i}`.trim()
      : find.value
        ? a.name.split(find.value).join(replacement.value).trim()
        : a.name,
  ),
)
const valid = computed(() => {
  if (!props.items.length) return false
  if (props.kind === 'move') return !props.maps && !target.value
    ? !!newFolder.value.trim() : !!target.value.trim() && target.value.length <= 32
  if (props.kind === 'rename') return names.value.every((n) => n && n.length <= 64) && Number.isInteger(start.value)
  if (props.kind === 'grid')
    return grid.value.size >= 8 && grid.value.size <= 1024 && grid.value.distance > 0 && !!grid.value.unit.trim()
  return true
})
const skippedNote = computed(() => (props.skipped ? `，跳过 ${props.skipped} 项（内置或无权限）` : ''))
function submit() {
  if (!valid.value) return
  if (props.kind === 'move') emit('submit', props.maps ? { folder: target.value.trim() } :
    target.value ? { folderId: target.value } : { folder: newFolder.value.trim() })
  else if (props.kind === 'rename')
    emit('submit', { names: Object.fromEntries(props.items.map((a, i) => [a.id, names.value[i]])) })
  else if (props.kind === 'grid') emit('submit', { grid: { ...grid.value, unit: grid.value.unit.trim() } })
  else emit('submit', {})
}
onMounted(() => nextTick(() => root.value?.querySelector<HTMLElement>('input, button.primary')?.focus()))
</script>
<template>
  <form ref="root" class="library-form" @submit.prevent="submit" @keydown.esc.stop.prevent="emit('cancel')">
    <template v-if="kind === 'move'">
      <span>将 {{ items.length }} 项移动到{{ skippedNote }}</span>
      <div class="row">
        <select v-if="!maps" v-model="target" aria-label="目标文件夹">
          <option v-for="f in paths" :key="f.id" :value="f.id">{{ f.title }}</option>
          <option value="">新建根目录…</option>
        </select>
        <input v-else v-model="target" list="library-folders" maxlength="32" required aria-label="目标文件夹"
          placeholder="选择或输入新文件夹" />
        <input v-if="!maps && !target" v-model="newFolder" maxlength="32" required aria-label="新文件夹名称" placeholder="新文件夹名称" />
        <datalist v-if="maps" id="library-folders"><option v-for="f in folders" :key="f" :value="f" /></datalist>
        <button class="primary" :disabled="!valid"><Icon name="folder-input" />移动</button>
        <button type="button" @click="emit('cancel')">取消</button>
      </div>
    </template>
    <template v-else-if="kind === 'rename'">
      <div class="row">
        <span>批量重命名 {{ items.length }} 项{{ skippedNote }}</span>
        <span class="grow" />
        <button type="button" :class="{ active: mode === 'number' }" @click="mode = 'number'">前缀+序号</button>
        <button type="button" :class="{ active: mode === 'replace' }" @click="mode = 'replace'">查找替换</button>
      </div>
      <div v-if="mode === 'number'" class="row">
        <input v-model="prefix" maxlength="56" aria-label="名称前缀" placeholder="名称前缀" />
        <label>起始<input v-model.number="start" type="number" step="1" min="0" max="9999" aria-label="起始序号" /></label>
      </div>
      <div v-else class="row">
        <input v-model="find" aria-label="查找文本" placeholder="查找" />
        <Icon name="replace" />
        <input v-model="replacement" aria-label="替换为" placeholder="替换为" />
      </div>
      <ul class="preview">
        <li v-for="(a, i) in items.slice(0, 4)" :key="a.id">
          <span class="grow">{{ a.name }}</span> → <span class="grow" :class="{ danger: !names[i] }">{{ names[i] || '（空）' }}</span>
        </li>
        <li v-if="items.length > 4" class="muted">还有 {{ items.length - 4 }} 项</li>
      </ul>
      <div class="row">
        <span class="grow" />
        <button class="primary" :disabled="!valid"><Icon name="check" />重命名</button>
        <button type="button" @click="emit('cancel')">取消</button>
      </div>
    </template>
    <template v-else-if="kind === 'grid'">
      <span>为 {{ items.length }} 张地图设置网格模板{{ skippedNote }}。各频道已有场景的网格不变，偏移、线色和不透明度保留各自原值。</span>
      <div class="row wrap">
        <select v-model="grid.type" aria-label="网格类型">
          <option value="square">方格</option>
          <option value="hexVertical">纵六角</option>
          <option value="hexHorizontal">横六角</option>
          <option value="none">无网格</option>
        </select>
        <label title="格宽 px"><Icon name="grid-2x2" :size="15" />
          <input v-model.number="grid.size" type="number" min="8" max="1024" step="0.1" aria-label="格宽 px" /></label>
        <label title="每格距离"><Icon name="ruler" :size="15" />
          <input v-model.number="grid.distance" type="number" min=".01" aria-label="每格距离" /></label>
        <input v-model="grid.unit" maxlength="12" aria-label="单位" class="unit" />
        <select v-model="grid.metric" aria-label="测距">
          <option value="chebyshev">对角一格</option>
          <option value="alternating">交替对角线</option>
          <option value="manhattan">逐格</option>
          <option value="euclidean">直线</option>
        </select>
        <button type="button" title="吸附" :aria-pressed="grid.snap" :class="{ active: grid.snap }"
          @click="grid.snap = !grid.snap"><Icon name="magnet" /></button>
      </div>
      <div class="row">
        <span class="grow" />
        <button class="primary" :disabled="!valid"><Icon name="check" />应用</button>
        <button type="button" @click="emit('cancel')">取消</button>
      </div>
    </template>
    <div v-else class="row danger">
      <span class="wrap-text">删除 {{ items.length }} 项{{ skippedNote }}？{{ maps ? '会同时删除本频道在这些地图上的场景，' : '' }}无法撤销。正在被场景使用的会被跳过。</span>
      <button class="primary" :disabled="!valid">确认删除</button>
      <button type="button" @click="emit('cancel')">取消</button>
    </div>
  </form>
</template>
<style scoped>
.library-form {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px;
  border: 1px solid var(--line);
  border-radius: 6px;
  background: #101615;
}
.wrap {
  flex-wrap: wrap;
  justify-content: flex-start;
}
.wrap select {
  flex: none;
  width: auto;
}
.wrap label input {
  width: 72px;
}
.unit {
  width: 64px !important;
}
.preview {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.preview li {
  display: flex;
  gap: 6px;
  align-items: center;
}
.wrap-text {
  flex: 1;
  white-space: normal;
}
</style>
