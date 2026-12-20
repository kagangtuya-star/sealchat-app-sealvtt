<script setup lang="ts">
import { ref, watch } from 'vue'
import { materials, type Terrain } from './terrain'
import type { Brush } from './terrainBrush'
import Icon from './Icon.vue'

const props = defineProps<{ terrain: Terrain; mode: string; brush: Brush; preview: boolean; busy: boolean; undo: boolean; redo: boolean }>()
defineEmits<{
  material: [value: Partial<Pick<Terrain, 'material' | 'color' | 'patternScale'>>]
  history: [op: 'undo' | 'redo']
  auto: []
  cancel: []
}>()
const draftScale = ref<number>()
const styling = ref(false)
watch(() => props.mode, () => styling.value = false)
const actions = [['set', '设置'], ['raise', '升高'], ['lower', '降低']] as const
const presets = [[0, '平地'], [1, '台阶'], [2, '低台'], [4, '高台'], [6, '城墙'], [8, '峭壁']] as const
</script>

<template>
  <div class="terrain-fields" :class="{ styling }">
    <template v-if="preview">
      <div class="line">
        <strong>地形预览</strong>
        <button @click="$emit('cancel')">取消</button>
        <button class="primary" @click="$emit('auto')"><Icon name="check" :size="15" />应用地形</button>
      </div>
    </template>
    <template v-else>
      <div class="segments tabs" role="group" aria-label="地形选项">
        <button :aria-pressed="!styling" @click="styling = false">绘制</button>
        <button :aria-pressed="styling" @click="styling = true">材质</button>
      </div>
      <div class="line paint-option">
        <div class="segments" role="group" aria-label="绘制方式">
          <button v-for="[key, label] in actions" :key="key" :aria-pressed="brush.action === key"
            :disabled="mode === 'terrainErase' || mode === 'terrainPick'" @click="brush.action = key">{{ label }}</button>
        </div>
        <select v-if="mode === 'terrainCut'" v-model.number="brush.corner" aria-label="保留高角">
          <option v-for="(name, i) in ['左上', '右上', '右下', '左下']" :key="name" :value="i + 1">{{ name }}半格</option>
        </select>
        <select v-else-if="mode === 'terrain' || mode === 'terrainErase'" v-model.number="brush.width" aria-label="笔刷大小">
          <option v-for="n in [1, 3, 5, 7]" :key="n" :value="n">{{ n }} × {{ n }}</option>
        </select>
      </div>
      <template v-if="mode !== 'terrainErase'">
        <div class="line paint-option">
          <span>{{ brush.action === 'set' ? '高度' : '高差' }}</span>
          <button title="减半格" aria-label="减半格" :disabled="!brush.level" @click="brush.level--"><Icon name="minus" :size="15" /></button>
          <input v-model.number="brush.level" type="range" aria-label="地形高度（半格）" min="0" max="31" />
          <button title="加半格" aria-label="加半格" :disabled="brush.level === 31" @click="brush.level++"><Icon name="plus" :size="15" /></button>
          <output>{{ brush.level / 2 }} 格</output>
        </div>
        <div class="segments presets paint-option">
          <button v-for="[n, label] in presets" :key="n" :aria-pressed="brush.level === n" :title="`${label} · ${n / 2} 格`"
            @click="brush.level = n; if (!n) brush.action = 'set'">{{ label }}</button>
        </div>
      </template>
      <div class="segments material style-option" role="group" aria-label="侧面材质">
        <button v-for="(label, key) in materials" :key="key" :aria-pressed="terrain.material === key"
          @click="$emit('material', { material: key }); draftScale = undefined">
          <i :class="key" :style="key === 'solid' ? { background: terrain.color } : undefined"></i>{{ label }}
        </button>
      </div>
      <div v-if="terrain.material === 'solid'" class="line style-option">
        <span>侧面颜色</span>
        <input type="color" :value="terrain.color" aria-label="侧面颜色"
          @change="$emit('material', { color: ($event.target as HTMLInputElement).value })" />
      </div>
      <div v-else class="line style-option">
        <span>侧面纹理</span>
        <input type="range" min="50" max="200" step="10" aria-label="侧面纹理大小"
          :value="draftScale ?? terrain.patternScale ?? 100"
          @input="draftScale = ($event.target as HTMLInputElement).valueAsNumber"
          @change="$emit('material', { patternScale: ($event.target as HTMLInputElement).valueAsNumber }); draftScale = undefined"
          @pointercancel="draftScale = undefined" />
        <output>{{ draftScale ?? terrain.patternScale ?? 100 }}%</output>
        <button aria-label="还原纹理大小" title="还原纹理大小" :disabled="(terrain.patternScale ?? 100) === 100"
          @click="$emit('material', { patternScale: 100 })"><Icon name="rotate-ccw" :size="15" /></button>
      </div>
      <div v-if="mode === 'terrainWand'" class="line paint-option">
        <span>容差</span><input v-model.number="brush.tolerance" type="range" aria-label="识别阈值" min="1" max="150" />
        <output>{{ brush.tolerance }}</output>
      </div>
      <div class="line footer">
        <button title="预览地图外围暗区" :disabled="busy || !brush.level" @click="$emit('auto')">
          <Icon name="scan-eye" :size="15" />自动识别
        </button>
        <small>{{ busy ? '同步中' : `${terrain.cols} × ${terrain.rows}` }}</small>
        <button aria-label="撤销上次编辑" title="撤销上次编辑" :disabled="busy || !undo" @click="$emit('history', 'undo')"><Icon name="undo-2" :size="16" /></button>
        <button aria-label="重做上次编辑" title="重做上次编辑" :disabled="busy || !redo" @click="$emit('history', 'redo')"><Icon name="redo-2" :size="16" /></button>
      </div>
    </template>
  </div>
</template>

<style scoped>
.terrain-fields { display: grid; gap: 6px; width: min(320px, 100%); min-width: 0; padding-block: 3px; font-size: 12px; }
.line, .segments { display: flex; align-items: center; gap: 4px; flex-wrap: wrap; }
.line { justify-content: space-between; }
.segments { gap: 2px; padding: 2px; border-radius: 6px; background: #0e1514; }
.presets { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); }
.terrain-fields button { min-height: 28px; min-width: 26px; padding: 3px 7px; font-size: 12px; }
.segments button { flex: 1 0 auto; padding-inline: 7px; }
.material { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); }
.material button { gap: 5px; padding-inline: 2px; }
.material i { width: 15px; height: 15px; border-radius: 3px; box-shadow: inset 0 0 0 1px #ffffff33; }
.map { background: linear-gradient(135deg, #99ac8a 45%, #ddc992 45% 60%, #789599 60%); }
.rock { background: linear-gradient(50deg, #707979 35%, #99978b 35% 70%, #acb5ae 70%); }
.brick, .stone { background: repeating-linear-gradient(#443831 0 1px, transparent 1px 5px),
  repeating-linear-gradient(90deg, #443831 0 1px, #be8162 1px 8px); }
.stone { filter: grayscale(1); }
.wood { background: repeating-linear-gradient(#68452f 0 1px, #ab835b 1px 4px); }
.segments button[aria-pressed=true] { color: #112721; background: var(--mint); font-weight: 650; }
input[type=range] { width: 60px; min-width: 0; flex: 1; accent-color: var(--mint); }
input[type=color] { width: 25px; height: 26px; padding: 1px; }
select { width: auto; max-width: 100%; font-size: 12px; }
output { min-width: 47px; text-align: right; font-variant-numeric: tabular-nums; color: var(--mint); }
.footer { border-top: 1px solid var(--line); padding-top: 4px; }
.footer small { flex: 1; text-align: center; }
.tabs { display: none; }
@media (max-width: 635px), (max-height: 475px) {
  .terrain-fields { gap: 3px; }
  .tabs { display: flex; }
  .styling .paint-option, .terrain-fields:not(.styling) .style-option { display: none; }
}
@media (max-width: 420px) {
  .segments button { padding-inline: 4px; }
  .material button { padding-inline: 1px; gap: 3px; }
}
@media (max-width: 365px) { .material i { display: none; } }
@media (max-width: 380px) { .presets button { padding-inline: 1px; } }
</style>
