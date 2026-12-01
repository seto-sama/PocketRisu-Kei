import { expect, it } from 'vitest'
import { createImageTagService } from './imageTags.js'

const csv = 'long hair,0,100,"긴 머리, 장발"\r\n'
    + 'hair,0,50,"머리"\r\n'
    + 'hatsune miku,4,80,"미쿠: ""버추얼 싱어""\n캐릭터"\r\n'
    + 'highres,5,200,고해상도\r\n'
    + 'visual novel sprite,5,9,스탠딩\n'

it('ranks name matches before description matches and parses quoted CSV fields', async () => {
    const service = createImageTagService({ readCsv: async () => csv })
    expect((await service.search('HAIR')).map(tag => tag.name)).toEqual(['hair', 'long hair'])
    expect((await service.search('long_hair'))[0].name).toBe('long hair')
    expect((await service.search('장발'))[0].name).toBe('long hair')
    expect((await service.search('미쿠'))[0].description).toBe('미쿠: "버추얼 싱어"\n캐릭터')
})

it('suggests NovelAI V5 tags first, deferring to the dataset for names it already has', async () => {
    const service = createImageTagService({ readCsv: async () => csv })
    expect((await service.search('high'))[0].name).toBe('high complexity')
    expect((await service.search('visual novel sprite')).filter(tag => tag.name === 'visual novel sprite'))
        .toEqual([expect.objectContaining({ count: 9 })])
})

it('loads the bundled tag list', async () => {
    expect((await createImageTagService().search('1girl'))[0]).toMatchObject({ name: '1girl', category: 0 })
})
