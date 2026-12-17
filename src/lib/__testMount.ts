import { mount, unmount } from 'svelte'

const mounted: ReturnType<typeof mount>[] = []
export const mountTest: typeof mount = (component, options) => {
  const instance = mount(component, options)
  mounted.push(instance)
  return instance
}

export function createTarget() {
  return document.body.appendChild(document.createElement('div'))
}

export async function cleanupMounted() {
  await Promise.all(mounted.splice(0).map(component => unmount(component)))
  document.body.replaceChildren()
}
