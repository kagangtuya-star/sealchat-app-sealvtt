// Native `title` tooltips are slow, close on their own, ignore keyboard focus and often fail inside the
// embed iframe. This takes over every `title` in the app: on hover the text moves to `data-tip`, so the
// native one never opens, and a single positioned element shows it instead.
export function tooltips(root: HTMLElement) {
  const tip = document.createElement('div')
  tip.className = 'tooltip'
  tip.setAttribute('role', 'tooltip')
  tip.hidden = true
  document.body.append(tip)
  let current: HTMLElement | undefined,
    timer = 0
  // Vue may rewrite a title while it is hovered (for example after a toggle); take that one over too.
  const watcher = new MutationObserver(() => {
    if (!current) return
    adopt(current)
    if (!tip.hidden) {
      tip.textContent = current.dataset.tip || ''
      place(current)
    }
  })
  function adopt(el: HTMLElement) {
    const title = el.getAttribute('title')
    if (title !== null) {
      el.dataset.tip = title
      el.removeAttribute('title')
      // Icon-only controls named only by their title keep an accessible name.
      if (el.dataset.tipLabel || (!el.hasAttribute('aria-label') && !el.textContent?.trim())) {
        el.setAttribute('aria-label', title)
        el.dataset.tipLabel = '1'
      }
    }
    return el.dataset.tip || ''
  }
  function place(el: HTMLElement) {
    const r = el.getBoundingClientRect()
    const w = tip.offsetWidth,
      h = tip.offsetHeight,
      gap = 6
    let left: number, top: number
    if (el.closest('.tools')) {
      // The vertical tool rail: beside the button, so neighbours stay visible.
      left = r.right + gap
      top = r.top + (r.height - h) / 2
    } else {
      left = r.left + (r.width - w) / 2
      top = r.top - h - gap
      if (top < 4) top = r.bottom + gap
    }
    tip.style.left = `${Math.round(Math.min(Math.max(4, left), innerWidth - w - 4))}px`
    tip.style.top = `${Math.round(Math.min(Math.max(4, top), innerHeight - h - 4))}px`
  }
  function show(el: HTMLElement, delay: number) {
    clearTimeout(timer)
    current = el
    watcher.disconnect()
    watcher.observe(el, { attributes: true, attributeFilter: ['title'] })
    if (!adopt(el)) return hide()
    timer = window.setTimeout(() => {
      if (current !== el || !el.isConnected) return
      tip.textContent = el.dataset.tip || ''
      tip.hidden = false
      place(el)
    }, delay)
  }
  // `keep` leaves the element current, so a click does not bring the tip straight back.
  function hide(keep = false) {
    clearTimeout(timer)
    tip.hidden = true
    if (!keep) {
      current = undefined
      watcher.disconnect()
    }
  }
  const target = (e: Event) => {
    const el = (e.target as Element | null)?.closest?.('[title], [data-tip]') as HTMLElement | null
    return el && root.contains(el) ? el : null
  }
  function over(e: PointerEvent) {
    if (e.pointerType === 'touch') return
    const el = target(e)
    if (el === current) return
    // Moving along a toolbar with a tip already open switches almost at once.
    if (el) show(el, tip.hidden ? 400 : 60)
    else hide()
  }
  function out(e: PointerEvent) {
    if (!e.relatedTarget) hide()
  }
  function focus(e: FocusEvent) {
    const el = target(e)
    if (el?.matches(':focus-visible')) show(el, 0)
  }
  const press = () => hide(true)
  const blur = () => hide()
  const key = (e: KeyboardEvent) => e.key === 'Escape' && hide(true)
  const away = () => hide()
  root.addEventListener('pointerover', over)
  document.addEventListener('pointerout', out)
  root.addEventListener('pointerdown', press, true)
  root.addEventListener('focusin', focus)
  root.addEventListener('focusout', blur)
  window.addEventListener('keydown', key, true)
  window.addEventListener('wheel', away, { capture: true, passive: true })
  window.addEventListener('scroll', away, true)
  window.addEventListener('blur', away)
  return () => {
    hide()
    root.removeEventListener('pointerover', over)
    document.removeEventListener('pointerout', out)
    root.removeEventListener('pointerdown', press, true)
    root.removeEventListener('focusin', focus)
    root.removeEventListener('focusout', blur)
    window.removeEventListener('keydown', key, true)
    window.removeEventListener('wheel', away, true)
    window.removeEventListener('scroll', away, true)
    window.removeEventListener('blur', away)
    tip.remove()
  }
}
