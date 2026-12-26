import { MediaQuery } from 'svelte/reactivity'

type TailwindBreakpoint = 'md' | 'lg'

// Read Tailwind's generated values so JavaScript and CSS stay aligned.
// index.html loads the stylesheet first, so getComputedStyle can resolve them.
function breakpointQuery(breakpoint: TailwindBreakpoint): { readonly current: boolean } {
  // Without a DOM (node tests) read as narrow, like MediaQuery's SSR fallback, so app modules stay importable.
  if (typeof document === 'undefined') return { current: false }
  const value = getComputedStyle(document.documentElement).getPropertyValue(`--breakpoint-${breakpoint}`).trim()
  return new MediaQuery(`min-width: ${value}`)
}

export const mdViewport = breakpointQuery('md')
export const lgViewport = breakpointQuery('lg')
export const isTouchDevice = new MediaQuery('pointer: coarse')
