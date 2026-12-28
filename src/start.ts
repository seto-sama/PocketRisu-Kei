import './ts/log-capture'
import './ts/storage/database.svelte'
import Root from './Root.svelte'
import { loadData } from './ts/bootstrap'
import { mount } from 'svelte'
import { applyEarlyFontPreference } from './ts/gui/fontPreference'

applyEarlyFontPreference()
mount(Root, {
  target: document.getElementById('app'),
})
loadData()
document.getElementById('preloading').remove()
