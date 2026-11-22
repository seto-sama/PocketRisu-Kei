import type { customscript, triggerscript } from '../storage/database.svelte'

export type MarkdownRenderMode = 'normal' | 'back' | 'pretranslate' | 'notrim'

export interface simpleCharacterArgument{
    type: 'simple'
    additionalAssets?: [string, string, string][]
    customscript: customscript[]
    chaId: string,
    name?: string,
    emotionImages?: [string, string][]
    triggerscript?: triggerscript[]
    prebuiltAssetStyle?: string
}
