<script setup lang="ts">
import { computed, ref } from 'vue'
import Icon from './Icon.vue'
import StripRange from './StripRange.vue'
import { weatherInfo, weatherKinds, weatherLayer, weatherLimit, type Weather, type WeatherKind, type WeatherLayer } from './model'

// Edits the GM's local draft in place; App applies or discards it.
const props = defineProps<{ weather: Weather }>()
const editing = ref<WeatherKind>()
const advanced = ref(false)
const layer = computed(() => props.weather.layers.find((l) => l.kind === editing.value) || props.weather.layers[0])
const has = (kind: WeatherKind) => props.weather.layers.some((l) => l.kind === kind)
const full = computed(() => props.weather.layers.length >= weatherLimit)
// Which multipliers each kind actually uses; the rest would be dead sliders.
const knobs: Record<WeatherKind, ('density' | 'size' | 'speed')[]> = {
  rain: ['density', 'size', 'speed'],
  snow: ['density', 'size', 'speed'],
  dust: ['density', 'size', 'speed'],
  leaves: ['density', 'size', 'speed'],
  embers: ['density', 'size', 'speed'],
  fog: ['speed'],
  clouds: ['size', 'speed'],
  lightning: [],
}
const knobInfo = {
  density: ['密度', 'grid-2x2', 25],
  size: ['大小', 'circle', 50],
  speed: ['速度', 'move', 25],
} as const
const directions = ['北', '东北', '东', '东南', '南', '西南', '西', '西北']
const heading = computed(() => directions[Math.round(props.weather.wind.angle / 45) % 8])
function toggle(kind: WeatherKind) {
  const w = props.weather
  const i = w.layers.findIndex((l) => l.kind === kind)
  if (i >= 0) {
    w.layers.splice(i, 1)
    if (editing.value === kind) editing.value = w.layers[0]?.kind
  } else if (!full.value) {
    w.layers.push(weatherLayer(kind))
    editing.value = kind
    w.on = true
  }
}
const set = (l: WeatherLayer, field: keyof WeatherLayer, percent: number) => ((l as any)[field] = percent / 100)
</script>

<template>
  <div class="settings-group weather-fields" role="group" aria-label="天气类型">
    <button v-for="kind in weatherKinds" :key="kind" :class="{ active: has(kind) }" :aria-pressed="has(kind)"
      :disabled="!has(kind) && full" :aria-label="weatherInfo[kind].name"
      :title="has(kind) ? `${weatherInfo[kind].name}（点击移除）` : full ? `最多叠加 ${weatherLimit} 层` : `叠加${weatherInfo[kind].name}`"
      @click="toggle(kind)">
      <Icon :name="weatherInfo[kind].icon" />
    </button>
  </div>
  <div class="settings-group weather-fields">
    <label title="风向（吹向）" class="wind">
      <Icon name="compass" :size="15" />
      <input type="range" aria-label="风向（吹向）" min="0" max="359" v-model.number="weather.wind.angle" />
      <output>{{ heading }}</output>
    </label>
    <StripRange label="风力" icon="wind" :min="0" :max="100" percent :value="weather.wind.speed * 100"
      @change="weather.wind.speed = $event / 100" />
    <label title="环境色调"><Icon name="palette" :size="15" />
      <input aria-label="环境色调" type="color" v-model="weather.tint.color" /></label>
    <StripRange label="色调强度" icon="contrast" :min="0" :max="60" percent :value="weather.tint.alpha * 100"
      @change="weather.tint.alpha = $event / 100" />
    <StripRange label="过渡秒数" icon="timer" :min="0" :max="10" :value="weather.transition"
      @change="weather.transition = $event" />
    <button title="未探索区域不显示天气" aria-label="未探索区域不显示天气" :aria-pressed="weather.hideUnexplored"
      :class="{ active: weather.hideUnexplored }" @click="weather.hideUnexplored = !weather.hideUnexplored">
      <Icon name="eye-off" :size="16" />
    </button>
  </div>
  <template v-if="layer">
    <div class="settings-group weather-fields" role="tablist" aria-label="正在调整的天气层">
      <button v-for="l in weather.layers" :key="l.kind" class="tab" role="tab" :aria-selected="l.kind === layer.kind"
        :class="{ active: l.kind === layer.kind }" @click="editing = l.kind">
        <Icon :name="weatherInfo[l.kind].icon" :size="15" />{{ weatherInfo[l.kind].name }}
      </button>
      <button class="tab" :class="{ toggled: advanced }" :aria-expanded="advanced" title="高级参数"
        @click="advanced = !advanced"><Icon name="sliders-horizontal" :size="15" />高级</button>
    </div>
    <div class="settings-group weather-fields">
      <StripRange label="强度" :icon="weatherInfo[layer.kind].icon" :min="0" :max="100" percent
        :value="layer.intensity * 100" @change="set(layer, 'intensity', $event)" />
      <template v-if="advanced">
        <StripRange v-for="k in knobs[layer.kind]" :key="k" :label="knobInfo[k][0]" :icon="knobInfo[k][1]"
          :min="knobInfo[k][2]" :max="200" percent :value="layer[k] * 100" @change="set(layer, k, $event)" />
        <StripRange label="不透明度" icon="contrast" :min="0" :max="100" percent :value="layer.opacity * 100"
          @change="set(layer, 'opacity', $event)" />
        <StripRange :label="weatherInfo[layer.kind].detail" icon="sparkles" :min="0" :max="100" percent
          :value="layer.detail * 100" @change="set(layer, 'detail', $event)" />
        <label :title="`${weatherInfo[layer.kind].name}颜色`"><Icon name="pipette" :size="15" />
          <input :aria-label="`${weatherInfo[layer.kind].name}颜色`" type="color" v-model="layer.color" /></label>
        <label v-if="weatherInfo[layer.kind].variant">{{ weatherInfo[layer.kind].variant }}
          <input type="checkbox" v-model="layer.variant" /></label>
      </template>
    </div>
  </template>
  <p v-else class="hint">点选上方类型叠加天气，最多 {{ weatherLimit }} 层</p>
</template>

<style scoped>
.weather-fields { flex-basis: 100%; justify-content: center; flex-wrap: wrap; }
.weather-fields + .weather-fields { border-top: 1px dashed var(--line); padding-top: 3px; }
.strip .weather-fields > button.tab { width: auto; padding: 0 7px; gap: 4px; font-size: 12px; }
.wind { gap: 5px; color: #c5d0cd; }
.wind input { width: 72px; min-height: 24px; }
.wind output { min-width: 30px; font-size: 11px; text-align: right; }
.hint { margin: 4px 0; color: #b4bdbb; font-size: 12px; }
</style>
