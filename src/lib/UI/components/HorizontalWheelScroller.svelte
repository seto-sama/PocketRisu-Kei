<script lang="ts">
  import type { Snippet } from 'svelte'
  import type { Attachment } from 'svelte/attachments'
  import { prefersReducedMotion } from 'svelte/motion'
  import type { HTMLAttributes } from 'svelte/elements'
  const SMOOTHING_MS = 70
  const MAX_FRAME_GAP_MS = 64
  const DEFAULT_FRAME_MS = 16
  const SCROLL_SETTLE_EPSILON_PX = 0.5
  const EXTERNAL_SCROLL_THRESHOLD_PX = 1
  const LINE_DELTA_PIXELS = 16

  type Props = HTMLAttributes<HTMLDivElement> & {
    className?: string
    element?: HTMLDivElement
    children?: Snippet
  }
  let { className = '', element = $bindable(), children, ...rest }: Props = $props()
  const horizontalWheel: Attachment<HTMLDivElement> = node => {
    let animationFrame: number | null = null
    let targetScrollLeft = node.scrollLeft
    let previousTimestamp: number | null = null
    let lastAnimatedScrollLeft: number | null = null

    function stopAnimation() {
      if (animationFrame !== null) cancelAnimationFrame(animationFrame)
      animationFrame = null
      previousTimestamp = null
      targetScrollLeft = node.scrollLeft
      lastAnimatedScrollLeft = null
    }

    function animate(timestamp: number) {
      const maxScrollLeft = Math.max(0, node.scrollWidth - node.clientWidth)
      targetScrollLeft = Math.max(0, Math.min(maxScrollLeft, targetScrollLeft))
      const elapsed = Math.min(
        MAX_FRAME_GAP_MS,
        previousTimestamp === null ? DEFAULT_FRAME_MS : timestamp - previousTimestamp,
      )
      previousTimestamp = timestamp
      const distance = targetScrollLeft - node.scrollLeft
      if (Math.abs(distance) < SCROLL_SETTLE_EPSILON_PX) {
        node.scrollLeft = targetScrollLeft
        stopAnimation()
        return
      }
      const blend = 1 - Math.exp(-elapsed / SMOOTHING_MS)
      node.scrollLeft += distance * blend
      lastAnimatedScrollLeft = node.scrollLeft
      animationFrame = requestAnimationFrame(animate)
    }

    function handleScroll() {
      if (animationFrame === null) return

      // Cancel if native scrolling moves away from the animation's last position.
      if (
        lastAnimatedScrollLeft !== null &&
        Math.abs(node.scrollLeft - lastAnimatedScrollLeft) > EXTERNAL_SCROLL_THRESHOLD_PX
      ) {
        stopAnimation()
      }
    }

    function normalizeDelta(event: WheelEvent) {
      let delta = event.deltaY
      if (event.deltaMode === 1) delta *= LINE_DELTA_PIXELS
      else if (event.deltaMode === 2) delta *= node.clientWidth
      return delta
    }

    function handleWheel(event: WheelEvent) {
      if (node.scrollWidth <= node.clientWidth) return

      // Preserve native horizontal gestures; map vertical wheel input to horizontal scrolling.
      if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) {
        stopAnimation()
        return
      }
      const delta = normalizeDelta(event)
      if (!delta) return
      const maxScrollLeft = Math.max(0, node.scrollWidth - node.clientWidth)
      const baseTarget = animationFrame === null ? node.scrollLeft : targetScrollLeft
      const canScroll =
        delta < 0
          ? baseTarget > 0 || node.scrollLeft > 0
          : baseTarget < maxScrollLeft || node.scrollLeft < maxScrollLeft
      if (!canScroll) return
      event.preventDefault()
      targetScrollLeft = Math.max(0, Math.min(maxScrollLeft, baseTarget + delta))
      if (prefersReducedMotion.current) {
        node.scrollLeft = targetScrollLeft
        return
      }
      if (animationFrame === null) animationFrame = requestAnimationFrame(animate)
    }
    node.addEventListener('wheel', handleWheel, { passive: false })
    node.addEventListener('pointerdown', stopAnimation, { passive: true })
    node.addEventListener('scroll', handleScroll, { passive: true })
    return () => {
      stopAnimation()
      node.removeEventListener('wheel', handleWheel)
      node.removeEventListener('pointerdown', stopAnimation)
      node.removeEventListener('scroll', handleScroll)
    }
  }
</script>

<div bind:this={element} {@attach horizontalWheel} class={className} {...rest}>
  {@render children?.()}
</div>
