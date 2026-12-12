<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { State } from './model'
import Icon from './Icon.vue'
import { url } from './assets'
const props = defineProps<{ state: State }>()
const emit = defineEmits(['edit', 'locate'])
const battle = computed(() => props.state.scene.battle)
const gm = computed(() => props.state.gm && !props.state.preview)
const entries = computed(() =>
  battle.value.ids.map((id) => {
    const token = props.state.scene.pieces.find((t) => t.id === id)
    const known = token || battle.value.known[id]
    return {
      id,
      token,
      name: known.name,
      src: url(props.state.catalog.assets.find((a) => a.id === known.asset)),
    }
  }),
)
const folded = ref(false),
  open = ref(false),
  drag = ref(''),
  dice = ref('1d20'),
  end = ref(false)
function act(action: string, params = {}) {
  if (gm.value) emit('edit', { op: 'battle', action, ...params })
}
function toggleFold() {
  folded.value = !folded.value
  open.value = false
}
function toggleEditor() {
  open.value = !open.value
  end.value = false
}
function drop(id: string) {
  const ids = [...battle.value.ids]
  if (!ids.includes(drag.value)) return
  const to = ids.indexOf(id)
  ids.splice(ids.indexOf(drag.value), 1)
  ids.splice(to, 0, drag.value)
  act('sort', { ids })
  drag.value = ''
}
watch(
  () => battle.value.current,
  () =>
    requestAnimationFrame(() =>
      document.querySelector('.turn.active')?.scrollIntoView({ inline: 'nearest', block: 'nearest' }),
    ),
)
watch(
  () => battle.value.dice,
  (v) => (dice.value = v),
  { immediate: true },
)
</script>
<template>
  <section v-if="entries.length" class="combat">
    <div class="float timeline">
      <button
        title="折叠或展开先攻"
        @click="toggleFold"
      >
        第 {{ battle.round }} 轮 <Icon :name="folded ? 'chevron-down' : 'chevron-up'" :size="13" />
      </button>
      <template v-if="!folded">
        <button v-if="gm" title="上一位" @click="act('prev')"><Icon name="chevron-left" /></button>
        <div class="turns">
          <button
            v-for="entry in entries"
            :key="entry.id"
            :title="entry.name + (entry.token ? '' : ' · 视野外')"
            :class="[
              'turn',
              { active: battle.current === entry.id, dim: !entry.token || entry.token.hidden },
            ]"
            :draggable="gm"
            @dragstart="drag = entry.id"
            @dragover.prevent
            @drop.prevent="drop(entry.id)"
            @click="entry.token && emit('locate', entry.id)"
          >
            <img :src="entry.src" draggable="false" :alt="entry.name" />
          </button>
        </div>
        <button v-if="gm" title="下一位" @click="act('next')"><Icon name="chevron-right" /></button>
        <button
          v-if="gm"
          title="管理先攻"
          :class="{ active: open }"
          @click="toggleEditor"
        >
          <Icon name="list-ordered" />
        </button>
      </template>
    </div>
    <div v-if="open && gm" class="float inspector initiative">
      <div class="row">
        <strong>先攻顺序</strong><button @click="open = false" title="关闭"><Icon name="x" /></button>
      </div>
      <div class="row">
        <input aria-label="先攻骰式" v-model="dice" maxlength="16" /><button
          class="primary"
          @click="act('roll', { dice })"
        >
          <Icon name="dices" />统一掷骰
        </button>
      </div>
      <div v-for="e in entries" :key="e.id" class="row">
        <img :src="e.src" class="avatar" alt="" /><span class="grow">{{ e.name }}</span>
        <input
          class="score"
          type="number"
          :aria-label="e.name + ' 先攻值'"
          :value="e.token?.score"
          @change="act('set', { id: e.id, score: Number(($event.target as HTMLInputElement).value) })"
        />
        <button title="移出先攻" @click="act('remove', { id: e.id })"><Icon name="minus" /></button>
      </div>
      <button class="danger" @click="end ? act('end') : (end = true)">
        <Icon name="flag" />{{ end ? '确认清空先攻' : '结束战斗' }}
      </button>
    </div>
  </section>
</template>
