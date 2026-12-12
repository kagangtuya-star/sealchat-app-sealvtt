import { computed, ref, watch, type Ref } from 'vue'

// Explorer-style selection over the entries currently shown. Anything filtered out of view is
// dropped, so a batch action never reaches an item the user cannot see.
export function selection<T extends { id: string }>(visible: Ref<T[]>) {
  const ids = ref<string[]>([])
  // Touch and the toolbar toggle keep selection mode on even with nothing picked yet.
  const mode = ref(false)
  let anchor = ''
  const chosen = computed(() => new Set(ids.value))
  const items = computed(() => visible.value.filter((a) => chosen.value.has(a.id)))
  const active = computed(() => mode.value || ids.value.length > 0)
  const has = (id: string) => chosen.value.has(id)
  function set(list: string[]) {
    ids.value = Array.from(new Set(list))
  }
  function only(id: string) {
    set([id])
    anchor = id
  }
  function toggle(id: string) {
    set(has(id) ? ids.value.filter((x) => x !== id) : [...ids.value, id])
    anchor = id
  }
  function range(id: string, add: boolean) {
    const list = visible.value.map((a) => a.id)
    const from = list.indexOf(anchor),
      to = list.indexOf(id)
    if (from < 0 || to < 0) return toggle(id)
    const span = list.slice(Math.min(from, to), Math.max(from, to) + 1)
    set(add ? [...ids.value, ...span] : span)
  }
  function all() {
    set(visible.value.map((a) => a.id))
  }
  function clear() {
    ids.value = []
    mode.value = false
    anchor = ''
  }
  watch(visible, (list) => {
    const shown = new Set(list.map((a) => a.id))
    if (ids.value.some((id) => !shown.has(id))) ids.value = ids.value.filter((id) => shown.has(id))
  })
  return { ids, mode, items, active, has, set, only, toggle, range, all, clear }
}
