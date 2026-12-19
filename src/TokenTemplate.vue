<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import type { connection } from './connection'
import { ancestors, managerFields, resolvePreset, ringStyles, tokenDefaults,
  type Asset, type Piece, type TokenDefaults, type TokenFolder } from './model'
import Icon from './Icon.vue'
import StandeeField from './StandeeField.vue'

const props = defineProps<{
  api: ReturnType<typeof connection>
  assets?: Asset[]
  folder?: TokenFolder
  piece?: Piece
  saveAs?: boolean
}>()
const emit = defineEmits<{ close: [] }>()
const { catalog, catalogRevision, libraryManager: manager } = props.api.state.value!
const tree = catalog.tokenFolders || []
const targets = props.folder ? [props.folder] : props.assets!
const first = targets[0]
const single = !props.folder && targets.length === 1
const name = ref(props.saveAs ? (props.piece!.name.slice(0, 60) + ' 副本') : first.name)
const destination = ref(props.saveAs && !first.owner ? '' : props.assets?.[0].folderId || '')
const dialog = ref<HTMLDialogElement>()
const saving = ref(false)
const uploadingArt = ref(false)
const error = ref('')
type Key = keyof TokenDefaults
type Field = [Key, string, string, number?, number?]
const groups: [string, Field[]][] = [
  ['基础', [['size', '尺寸（格）', 'number', .25, 20], ['rotation', '旋转（°）', 'number', -360, 360],
    ['elevation', '高度（格）', 'number', -100, 100], ['layer', '层级', 'number', -999, 999],
    ['ring', '状态环', 'select'], ['color', '环颜色', 'color'],
    ['label', '文字标签', 'text'], ['mark', '状态标记', 'text']]],
  ['光照', [['lit', '携带光源', 'checkbox'], ['light', '明亮半径（格）', 'number', 0, 100],
    ['dim', '微光半径（格）', 'number', 0, 100], ['lightColor', '光源颜色', 'color']]],
  ['视野与初始状态', [['sight', '视野距离（格）', 'number', 0, 100], ['angle', '视野角度（°）', 'number', 1, 360],
    ['shareVision', '提供队伍视野', 'checkbox'], ['modifier', '先攻修正', 'number', -999, 999],
    ['hidden', '隐藏', 'checkbox'], ['locked', '锁定', 'checkbox']]],
]
const keys = (Object.keys(tokenDefaults()) as Key[]).filter(k => manager || !managerFields.includes(k))
const patch = ref<Partial<Record<Key, TokenDefaults[Key] | null>>>({})
if (props.piece) {
  for (const k of keys) patch.value[k] = k === 'ring' ? props.piece.ring ?? 'none' : props.piece[k]
  patch.value.standee = props.piece.standee || ''
  patch.value.elevation = props.piece.elevation || 0
  patch.value.bars = props.piece.bars.filter(b => manager || !b.private).map(b => ({ ...b, value: b.max }))
}
const parent = (t: Asset | TokenFolder) => props.saveAs
  ? destination.value || tree.find(f => !f.parentId && f.name === '我的上传')?.id
  : 'parentId' in t ? t.parentId : t.folderId
const inherited = computed(() => targets.map(t => resolvePreset(tree, parent(t))))
const overrides = (t: Asset | TokenFolder, k: Key) => k in patch.value ? patch.value[k] : props.saveAs ? undefined : t.preset?.[k]
const values = computed(() => targets.map((t, i) => {
  const value = inherited.value[i]
  const result = Object.fromEntries(keys.map(k => [k, overrides(t, k) ?? value[k]])) as TokenDefaults
  result.bars = result.bars.map(b => ({ ...b }))
  return result
}))
const mixed = (k: Key) => values.value.some(v => JSON.stringify(v[k]) !== JSON.stringify(values.value[0][k]))
const custom = (k: Key) => targets.some(t => overrides(t, k) != null)
function origin(k: Key) {
  if (custom(k)) return '恢复继承'
  if (targets.length > 1) return '分别继承'
  const source = ancestors(tree, parent(first)).reverse().find(f => f.preset?.[k] !== undefined)
  return `继承自：${source?.name || '系统默认'}`
}
function change(k: Key, event: Event) {
  const el = event.target as HTMLInputElement
  patch.value[k] = el.type === 'checkbox' ? el.checked : el.type === 'number' && el.value ? el.valueAsNumber : el.value
}
function editBars() {
  patch.value.bars = values.value[0].bars.map(b => ({ ...b }))
}
function addBar() {
  editBars()
  const bars = patch.value.bars as Piece['bars']
  bars.push({ name: ['HP', 'MP', '护盾'][bars.length] || '资源', value: 10, max: 10, color: '#ff8676' })
}
async function save() {
  if (saving.value || uploadingArt.value) return
  saving.value = true
  const result = await props.api.update({
    op: 'tokenPreset', catalogRevision, folderId: props.folder?.id, ids: props.assets?.map(a => a.id),
    patch: patch.value, name: single ? name.value.trim() : undefined, saveAs: props.saveAs, destination: destination.value,
  })
  saving.value = false
  if (!result) {
    error.value = props.api.message.value || '模板保存失败'
    return
  }
  props.api.tell(props.saveAs ? `已另存为 ${name.value}` : '已保存模板')
  emit('close')
}
onMounted(() => dialog.value?.showModal())
</script>
<template>
  <Teleport to="body">
    <dialog ref="dialog" aria-label="棋子模板" @cancel.prevent="!saving && emit('close')" @keydown.stop>
      <form @submit.prevent="save">
        <header class="row">
          <Icon :name="folder ? 'folder' : 'settings'" />
          <strong class="grow">{{ folder ? `默认棋子属性 · ${folder.name}` : saveAs ? '另存为新模板' :
            piece ? '更新原模板' : single ? '编辑模板' : `批量编辑 ${targets.length} 个模板` }}</strong>
          <button type="button" title="关闭" :disabled="saving" @click="emit('close')"><Icon name="x" /></button>
        </header>
        <section>
          <details v-if="single && assets?.[0].portrait" class="portrait">
            <summary>角色立绘 · {{ assets[0].category || assets[0].name }}</summary>
            <img loading="lazy" :src="assets[0].portrait" :alt="assets[0].name" />
          </details>
          <label v-if="single">名称<input v-model="name" required maxlength="64" /></label>
          <StandeeField :api="api" :value="values[0].standee" :portrait="single ? assets?.[0].portrait : undefined"
            :mixed="mixed('standee')" @change="patch.standee = $event" @busy="uploadingArt = $event">
            <button type="button" :title="origin('standee')" aria-label="沙盘造型：恢复继承"
              :disabled="uploadingArt || !custom('standee')" @click="patch.standee = null">
              <Icon v-if="custom('standee')" name="rotate-ccw" :size="14" /><small v-else>继承</small>
            </button>
          </StandeeField>
          <label v-if="saveAs">文件夹<select v-model="destination">
            <option value="">我的上传</option>
            <option v-for="f in tree" :key="f.id" :value="f.id">{{ ancestors(tree, f.id).map(n => n.name).join(' / ') }}</option>
          </select></label>
          <template v-for="[title, fields] in groups" :key="title">
            <template v-if="fields.some(([k]) => keys.includes(k))">
              <h4>{{ title }}</h4>
              <div v-for="[k, text, type, min, max] in fields" :key="k" class="field">
                <label>{{ text }}
                  <small v-if="type === 'color' && mixed(k)">多个值</small>
                  <select v-if="k === 'ring'" :value="mixed(k) ? '' : values[0].ring" @change="change(k, $event)">
                    <option v-if="mixed(k)" disabled value="">多个值</option>
                    <option v-for="(name, key) in ringStyles" :key="key" :value="key">{{ name }}</option>
                  </select>
                  <input v-else :type="type" :aria-label="text" :min="min" :max="max" step="any"
                    :maxlength="k === 'mark' ? 16 : 64" :placeholder="mixed(k) ? '多个值' : ''"
                    :required="type === 'number' && !mixed(k)" :indeterminate="mixed(k)"
                    :checked="type === 'checkbox' && !!values[0][k]" :value="mixed(k) && type !== 'color' ? '' : values[0][k]"
                    @input="change(k, $event)" />
                </label>
                <button type="button" :title="origin(k)" :aria-label="`${text}：${origin(k)}`" :disabled="!custom(k)" @click="patch[k] = null">
                  <Icon v-if="custom(k)" name="rotate-ccw" :size="14" />
                  <small v-else>继承</small>
                </button>
              </div>
            </template>
          </template>
          <div class="row">
            <h4 class="grow">资源条</h4>
            <button type="button" title="添加资源" :disabled="mixed('bars') || values[0].bars.length >= 6" @click="addBar"><Icon name="plus" /></button>
            <button type="button" :title="origin('bars')" :disabled="!custom('bars')" @click="patch.bars = null">
              <Icon v-if="custom('bars')" name="rotate-ccw" :size="14" /><small v-else>继承</small>
            </button>
          </div>
          <div v-if="mixed('bars')" class="row">多个值<button type="button" @click="patch.bars = []">统一重设</button></div>
          <div v-else v-for="(b,i) in values[0].bars" :key="i" class="row resource">
            <input v-model="b.color" type="color" aria-label="资源颜色" @input="editBars" />
            <input v-model="b.name" maxlength="16" aria-label="资源名" @input="editBars" />
            <input v-model.number="b.value" type="number" step="any" required aria-label="初始值" @input="editBars" />/
            <input v-model.number="b.max" type="number" step="any" min="1" required aria-label="最大值" @input="editBars" />
            <button v-if="manager" type="button" title="仅 GM 可见" :class="{ active: b.private }"
              @click="b.private = !b.private; editBars()"><Icon :name="b.private ? 'eye-off' : 'eye'" :size="15" /></button>
            <button type="button" title="移除资源" @click="patch.bars = values[0].bars.filter((_,j) => j !== i)"><Icon name="minus" :size="15" /></button>
          </div>
        </section>
        <div v-if="error" role="alert" class="danger">{{ error }}</div>
        <footer class="row">
          <button type="button" @click="keys.forEach(k => patch[k] = null)">恢复继承</button>
          <span class="grow" />
          <button type="button" :disabled="saving" @click="emit('close')">取消</button>
          <button class="primary" :disabled="saving || uploadingArt || (single && !name.trim())">保存模板</button>
        </footer>
      </form>
    </dialog>
  </Teleport>
</template>
<style scoped>
dialog { margin: auto 12px auto auto; width: min(370px, calc(100% - 24px)); max-width: none; padding: 0;
  background: #1b2221; color: inherit; border: 1px solid var(--line); border-radius: 8px; }
dialog::backdrop { background: #080c0c66; }
form { display: flex; flex-direction: column; max-height: calc(100dvh - 48px); }
section { overflow: auto; padding: 10px 14px; }
.portrait summary { cursor: pointer; color: var(--mint); padding: 5px 0; }
.portrait img { width: 100%; max-height: 38vh; object-fit: contain; }
header, footer, .danger { padding: 8px 12px; }
header { border-bottom: 1px solid var(--line); }
footer { border-top: 1px solid var(--line); }
strong { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
h4 { color: var(--mint); margin: 12px 0 6px; }
.field, label { display: flex; align-items: center; gap: 6px; min-height: 36px; }
label { flex: 1; justify-content: space-between; }
label input:not([type=checkbox],[type=color]), label select { width: 55%; }
.field button { width: 40px; padding: 4px; }
button:disabled { opacity: 1; }
.resource { gap: 3px; margin-bottom: 4px; }
.resource button { padding: 4px; }
.resource input[type=color] { flex: none; }
</style>
