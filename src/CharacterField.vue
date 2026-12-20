<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import type { connection } from './connection'
import type { Piece } from './model'

const props = defineProps<{ api: ReturnType<typeof connection>; token: Piece }>()
const emit = defineEmits<{ change: [id: string] }>()
const selected = ref(props.token.identityId || '')
const roster = ref<{ identityId: string; displayName: string; isMine: boolean }[]>([])
const loading = ref(true)
const failed = ref(false)
const options = computed(() => {
  const used = new Map(props.api.state.value?.scene.pieces.filter(t => t.id !== props.token.id && t.identityId)
    .map(t => [t.identityId, t.name || '未命名棋子']))
  return roster.value.map(r => {
    const duplicate = roster.value.some(other => other !== r && other.displayName === r.displayName)
    const owner = used.get(r.identityId)
    return { id: r.identityId, disabled: !!owner, label: (r.displayName || r.identityId) +
      (duplicate ? ` · ${r.identityId}` : '') + (r.isMine ? '（我的）' : '') + (owner ? ` · 已绑定${owner}` : '') }
  })
})
async function load() {
  loading.value = true
  failed.value = false
  try {
    const client = props.api.dialogueClient.value
    if (!client?.capabilities.includes('theater.dialogue.subscribe')) throw Error()
    roster.value = await client.characters.listRoster()
  } catch {
    failed.value = true
  } finally {
    loading.value = false
  }
}
onMounted(load)
</script>

<template>
  <label>频道角色
    <select v-model="selected" aria-label="频道角色" :disabled="loading" @change="emit('change', selected)">
      <option value="">{{ loading ? '读取中…' : '未绑定' }}</option>
      <option v-if="selected && !options.some(r => r.id === selected)" :value="selected">{{ selected }}（未列出）</option>
      <option v-for="r in options" :key="r.id" :value="r.id" :disabled="r.disabled">{{ r.label }}</option>
    </select>
  </label>
  <div v-if="failed" class="row"><span class="muted grow">角色名单不可用，请检查应用授权</span>
    <button type="button" @click="load">重试</button></div>
</template>

<style scoped>
select { width: 70%; min-width: 0; text-overflow: ellipsis; }
</style>
