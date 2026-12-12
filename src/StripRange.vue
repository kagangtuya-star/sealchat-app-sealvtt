<script setup lang="ts">
import Icon from './Icon.vue'
defineProps<{ label: string; icon: string; value: number; min: number; max: number; percent?: boolean }>()
defineEmits<{ change: [value: number, preview: boolean] }>()
</script>
<template>
  <label :title="label">
    <Icon :name="icon" :size="15" />
    <input type="range" :aria-label="label" :value="value" :min="min" :max="max"
      @input="$emit('change', ($event.target as HTMLInputElement).valueAsNumber, true)"
      @change="$emit('change', ($event.target as HTMLInputElement).valueAsNumber, false)" />
    <output>{{ Math.round(value) }}{{ percent ? '%' : '' }}</output>
  </label>
</template>
<style scoped>
label { gap: 5px; color: #c5d0cd; }
input { width: 72px; min-height: 24px; }
output { min-width: 30px; font-size: 11px; font-variant-numeric: tabular-nums; text-align: right; }
</style>
