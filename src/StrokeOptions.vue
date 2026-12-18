<script setup lang="ts">
defineProps<{ dash?: string }>()
defineEmits<{ change: [dash: string] }>()
const strokes = [['solid', '实线'], ['dashed', '虚线'], ['dotted', '点线']] as const
</script>

<template>
  <button v-for="[value, name] in strokes" :key="value" :title="name" :aria-label="name"
    :class="{ active: dash === value }" :aria-pressed="dash === value" @click="dash !== value && $emit('change', value)">
    <span class="stroke" :style="{ borderTopStyle: value }" />
  </button>
</template>
