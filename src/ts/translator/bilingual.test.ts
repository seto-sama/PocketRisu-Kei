// @vitest-environment happy-dom

import { describe, expect, it } from 'vitest'
import { renderChatMarkdown } from '../parser/markdownRender'
import { composeBilingualHtml, splitBilingualSelection } from './bilingual'

const mark = (text: string) => `<mark risu-mark="quote2">${text}</mark>`

// Francis Jammes, Prière pour aimer la douleur; the translation moves the stanza breaks but keeps each line.
const POEM = [
    [
        'Je n’ai que ma douleur et je ne veux plus qu’elle.',
        'Elle m’a été, elle m’est encore fidèle.',
        'Pourquoi lui en voudrais-je, puisqu’aux heures',
        'où mon âme broyait le dessous de mon cœur,',
        'elle se trouvait là assise à mon côté ?',
        'Ô douleur, j’ai fini, vois, par te respecter,',
        'car je suis sûr que tu ne me quitteras jamais.',
        'Ah ! Je le reconnais : tu es belle à force d’être.',
    ],
    [
        'Tu es pareille à ceux qui jamais ne quittèrent',
        'le triste coin de feu de mon cœur pauvre et noir.',
        'ma douleur, tu es mieux qu’une bien aimée :',
        'car je sais que le jour où j’agoniserai,',
        'tu sera là, couchée dans mes draps, ô douleur,',
        'pour essayer de m’entrer encore dans le cœur.',
    ],
]
const POEM_KO = [
    [
        '내게는 고통밖에 없고, 그것 말고는 아무것도 바라지 않습니다.',
        '고통은 내게 충실했고 그것은 지금도 변함이 없습니다.',
        '어떻게 고통을 원망하겠습니까,',
        '내 영혼이 심연의 바닥을 헤맬 때에도',
        '고통은 늘 곁에 앉아 나를 지켜주었는데.',
    ],
    [
        '아 고통이여, 나는 마침내 너를 존경하기에 이르렀다.',
        '너는 결코 내게서 떠나지 않을 것이기에.',
        '아, 나는 이제 알겠다. 너는 존재하는 것만으로도 아름답다는 것을.',
    ],
    [
        '너는 결코 떠나지 않았던 이들을 닮았다,',
        '가난하고 어두운 내 마음의 쓸쓸한 화롯가를.',
        '나의 고통이여, 너는 더없이 사랑하는 여인보다 낫다.',
        '나는 알고 있나니 내가 죽음의 자리에 드는 날에도',
        '너는 내 침상에 가지런히 누워 있으리라, 오 고통이여,',
        '내 마음 속으로 다시 한번 들어오려고.',
    ],
]
const stanza = (lines: string[]) => `<p>${lines.join('<br>\n')}</p>`

function compose(source: string, translated: string, language = 'ko') {
    const template = document.createElement('template')
    template.innerHTML = composeBilingualHtml(source, translated, language)
    return template.content
}

// Source lines read as {…}, source glosses as […], line breaks as ` / `.
function marked(node: Node): string {
    if (!(node instanceof Element)) return node.textContent ?? ''
    if (node.localName === 'risu-style') return ''
    if (node.localName === 'br') return ' / '
    const inner = [...node.childNodes].map(marked).join('').replace(/\s+/g, ' ').trim()
    if (node.classList.contains('x-risu-bilingual-line')) return ` {${inner}} `
    if (node.classList.contains('x-risu-bilingual-gloss')) return `[${inner}]`
    return /^(div|p|summary)$/.test(node.localName) ? ` ${inner} ` : inner
}

function shown(node: Node) {
    return marked(node).replace(/\s+/g, ' ').trim()
}

function layout(root: ParentNode) {
    return [...root.children].map(element =>
        element.classList.contains('x-risu-bilingual-source') ? `source: ${shown(element)}` : shown(element),
    )
}

describe('composeBilingualHtml', () => {
    it('pairs paragraphs by evidence and structure, not by position', () => {
        const status = '<div translate="no">HP 10 / MP 5</div>'
        const widget = '<p><x-widget translate="no">MP 5</x-widget></p>'
        const style = '<p><risu-style>2e6869646465</risu-style></p>'
        const result = compose(
            style +
                '<h2>Prière pour aimer la douleur</h2><h3>Francis Jammes</h3>' +
                stanza(POEM[0]) +
                '<pre><code>const value = compute(input)</code></pre>' +
                stanza(POEM[1]) +
                status +
                `<p>${mark('“Is this for real?”')}<br>\nSorry, I baited you just to show you this.</p>` +
                '<p>This is truly a fight between the strongest in the universe,<br>\nand Naruto is truly a legend.</p>' +
                '<p>Is this really the Naruto who used to be such a loser?</p>' +
                '<p>My heart swells with grandeur.<br>\n<em>Is this a fact.</em></p>' +
                widget,
            style +
                POEM_KO.map(stanza).join('') +
                `<p>${mark('“Is this for real(ㄹㅇ실화냐)?”')}</p>` +
                '<p>미안하다 이거 보여주려고 어그로끌었다.</p>' +
                '<p>진짜 세계관최강자들의 싸움이다.</p>' +
                '<p>진짜 나루토는 전설이다.<br>\n그찐따같던 나루토가 맞나?</p>' +
                '<p>가슴이 웅장해진다.</p>' +
                '<p><em>Is this a fact(진짜팩트냐).</em></p>' +
                widget +
                status,
        )

        const poemLines = POEM.flat()
        expect(layout(result)).toEqual([
            '',
            'source: Prière pour aimer la douleur',
            'source: Francis Jammes',
            ...POEM_KO.map(lines => lines.map(line => `{${poemLines.shift()}} ${line}`).join(' ')),
            '“ㄹㅇ실화냐[(Is this for real)]?”',
            '{Sorry, I baited you just to show you this.} 미안하다 이거 보여주려고 어그로끌었다.',
            '{This is truly a fight between the strongest in the universe,} 진짜 세계관최강자들의 싸움이다.',
            '{and Naruto is truly a legend.} 진짜 나루토는 전설이다. {Is this really the Naruto who used to be such a loser?} 그찐따같던 나루토가 맞나?',
            '{My heart swells with grandeur.} 가슴이 웅장해진다.',
            '진짜팩트냐[(Is this a fact)].',
            'MP 5',
            'HP 10 / MP 5',
        ])
    })

    it('anchors individual lines across paragraph breaks and keeps the translated paragraphs intact', () => {
        const result = compose(
            '<p>Team 7<br>Naruto is a legend.</p><p>The Konoha 12</p>',
            '<p>제7반</p><p>나루토는 전설이다.<br>나뭇잎 12인방</p>',
        )
        expect(layout(result)).toEqual([
            '{Team 7} 제7반',
            '{Naruto is a legend.} 나루토는 전설이다. {The Konoha 12} 나뭇잎 12인방',
        ])
    })

    it('keeps an omitted line between its two matching neighbours', () => {
        const result = compose(
            '<p>Hokage 4<br>Is that really the same Naruto?<br>Hokage 5</p>',
            '<p>4대 호카게<br>5대 호카게</p>',
        )
        expect(layout(result)).toEqual([
            '{Hokage 4} 4대 호카게 {Is that really the same Naruto?} {Hokage 5} 5대 호카게',
        ])
    })

    it('keeps the line break between inline dialogue glosses and ignores blank lines for alignment', () => {
        const result = compose(
            `<p>${mark('“Naruto vs Sasuke?”')}</p><p>${mark('“What a legendary fight!”')}</p>`,
            `<p>${mark('“나루토 사스케 싸움수준 ㄹㅇ실화냐?”')}<br><br>${mark('“진짜 전설이다!”')}</p>`,
        )
        expect(layout(result)).toEqual([
            '“나루토 사스케 싸움수준 ㄹㅇ실화냐[(Naruto vs Sasuke)]?” / / “진짜 전설이다[(What a legendary fight)]!”',
        ])
    })

    it('preserves a translation-only heading without losing the surrounding pairs', () => {
        const result = compose(
            '<blockquote><p>Naruto</p></blockquote><p>Sorry.</p><p>I baited you just to show you this.</p>',
            '<blockquote><p>나루토</p></blockquote><h2>세계관 최강자들의 싸움</h2><p>미안하다.</p><p>이거 보여주려고 어그로끌었다.</p>',
        )
        expect(layout(result)).toEqual([
            '{Naruto} 나루토',
            '세계관 최강자들의 싸움',
            '{Sorry.} 미안하다.',
            '{I baited you just to show you this.} 이거 보여주려고 어그로끌었다.',
        ])
    })

    it('keeps what the translator merged together or left out, headings included', () => {
        const merged = compose(
            '<h2>Naruto</h2><h3>Sasuke</h3>' +
                '<p>Sorry, I baited you just to show you this.</p>' +
                '<p>Is the Naruto vs Sasuke fight level for real?</p>' +
                '<p>This is truly a fight between the strongest in the universe.</p>',
            '<h2>나루토 ### 사스케</h2>' +
                '<p>미안하다 이거 보여주려고 어그로끌었다.. 나루토 사스케 싸움수준 ㄹㅇ실화냐? 진짜 세계관최강자들의 싸움이다.</p>',
        )
        const headingsDropped = compose(
            '<h2>Part 1</h2><p>Is this really the Naruto who used to be such a loser?</p><h2>Part 2</h2><p>Naruto is truly a legend.</p>',
            '<p>그찐따같던 나루토가 맞나? 진짜 나루토는 전설이다.</p>',
        )

        expect(layout(merged)).toEqual([
            '{Naruto / Sasuke} 나루토 ### 사스케',
            '{Sorry, I baited you just to show you this. / Is the Naruto vs Sasuke fight level for real? / This is truly a fight between the strongest in the universe.}' +
                ' 미안하다 이거 보여주려고 어그로끌었다.. 나루토 사스케 싸움수준 ㄹㅇ실화냐? 진짜 세계관최강자들의 싸움이다.',
        ])
        expect(layout(headingsDropped)).toEqual([
            'source: Part 1',
            'source: Part 2',
            '{Is this really the Naruto who used to be such a loser? / Naruto is truly a legend.} 그찐따같던 나루토가 맞나? 진짜 나루토는 전설이다.',
        ])

        const reasoningDropped = compose(
            '<details class="x-risu-thoughts"><summary>Thoughts</summary><p>Think of the old days first.</p></details>' +
                '<p>Sorry, I baited you just to show you this.</p><p>Is this really the Naruto who used to be such a loser?</p>',
            '<p>미안하다 이거 보여주려고 어그로끌었다.</p><p>그찐따같던 나루토가 맞나?</p>',
        )
        expect(layout(reasoningDropped)).toEqual([
            'source: Thoughts Think of the old days first.',
            '{Sorry, I baited you just to show you this.} 미안하다 이거 보여주려고 어그로끌었다.',
            '{Is this really the Naruto who used to be such a loser?} 그찐따같던 나루토가 맞나?',
        ])
    })

    it('glosses dialogue when emphasis wraps the quotes on either side', () => {
        const result = compose(
            renderChatMarkdown('*"Sasuke!"*\n\n"*My heart swells with pride.*"'),
            renderChatMarkdown('"*사스케!*"\n\n*"가슴이 웅장해진다."*'),
        )
        expect(layout(result)).toEqual(['“사스케[(Sasuke)]!”', '“가슴이 웅장해진다[(My heart swells with pride)].”'])
        expect(result.querySelector('em mark')?.textContent).toBe('“가슴이 웅장해진다 (My heart swells with pride).”')
    })

    it('glosses dialogue with its source and puts source narration before translated narration', () => {
        const result = compose(
            [
                `${mark('“Sorry,”')} a wow came out on its own. ${mark('“I baited you just to show you this.”')}`,
                `${mark('“If Naruto is not here,”')} Sasuke suddenly appeared in an instant and smashed it, ${mark('“I am the only one left to protect the village.”')}`,
                `${mark('“Hokage,”')} I almost cried.`,
                `${mark('“Real talk, Naruto is truly a legend.”')}`,
                `${mark('“Shino seems to talk a lot more now, a good teacher. Is this real, really a fact?”')}`,
                `It reminds me of my middle school days, ${mark('“I miss Sasuke…”')}`,
                `He called it ${mark('“the greatest masterpiece,”')} then vanished like the wind. ${mark('“Wow.”')}`,
            ]
                .map(text => `<p>${text}</p>`)
                .join(''),
            [
                `${mark('“미안하다,”')} 와 소리 저절로 나오더라. ${mark('“이거 보여주려고 어그로끌었다.”')}`,
                `${mark('“나루토가 없다면,”')} 사스케가 갑자기 순식간에 나타나서 부숴버리곤 ${mark('“마을을 지킬 자는 나밖에 없다.”')}`,
                `${mark('“Hokage(호카게),”')} 진짜 눈물나려고했다.`,
                `${mark('“Real talk(ㄹㅇ), 진짜 나루토는 전설이다.”')}`,
                `${mark('“시노는 말이많아진거같다 좋은선생이고.. <em>Is this real, really a fact(ㄹㅇㄹㅇ 진짜팩트냐)?</em>”')}`,
                `옛날생각나고 나 중딩때생각나고 ${mark('“I miss Sasuke(사스케 보고싶다)…”')}`,
                `${mark('“애니중최거명작임,”')} 바람처럼 사라진장면 ${mark('“와.”')} ${mark('“하..”')}`,
            ]
                .map(text => `<p>${text}</p>`)
                .join(''),
        )

        expect(layout(result)).toEqual([
            '“미안하다[(Sorry)],” {a wow came out on its own.} 와 소리 저절로 나오더라. “이거 보여주려고 어그로끌었다[(I baited you just to show you this)].”',
            '“나루토가 없다면[(If Naruto is not here)],” {Sasuke suddenly appeared in an instant and smashed it,} 사스케가 갑자기 순식간에 나타나서 부숴버리곤' +
                ' “마을을 지킬 자는 나밖에 없다[(I am the only one left to protect the village)].”',
            '“호카게[(Hokage)],” {I almost cried.} 진짜 눈물나려고했다.',
            '“ㄹㅇ[(Real talk)], 진짜 나루토는 전설이다[(Real talk, Naruto is truly a legend)].”',
            '“시노는 말이많아진거같다 좋은선생이고.. ㄹㅇㄹㅇ 진짜팩트냐[(Is this real, really a fact)][(Shino seems to talk a lot more now, a good teacher. Is this real, really a fact)]?”',
            '{It reminds me of my middle school days,} 옛날생각나고 나 중딩때생각나고 “사스케 보고싶다[(I miss Sasuke)]…”',
            '{He called it “the greatest masterpiece,” then vanished like the wind. “Wow.”} “애니중최거명작임,” 바람처럼 사라진장면 “와.” “하..”',
        ])
    })

    it.each([
        [
            'Real talk(ㄹㅇ), 가슴이 웅장해진다.',
            '{real talk, a legend, my heart swells with grandeur.} ㄹㅇ[(Real talk)], 가슴이 웅장해진다.',
        ],
        [
            '진짜 나루토는 a legend(전설)이다.',
            '{real talk, a legend, my heart swells with grandeur.} 진짜 나루토는 전설[(a legend)]이다.',
        ],
        [
            'ㄹㅇ（Real talk）, 가슴이 웅장해진다.',
            '{real talk, a legend, my heart swells with grandeur.} ㄹㅇ[(Real talk)], 가슴이 웅장해진다.',
        ],
        ['Hokage(호카게) 되서.', '{real talk, a legend, my heart swells with grandeur.} Hokage(호카게) 되서.'],
        [
            'Real talk(ㄹㅇ), 진짜 나루토는 a legend(전설)이다.',
            '{real talk, a legend, my heart swells with grandeur.} ㄹㅇ[(Real talk)], 진짜 나루토는 전설[(a legend)]이다.',
        ],
        [
            'real talk, a legend, my heart swells with grandeur(ㄹㅇ, 전설, 가슴이 웅장해진다).',
            'ㄹㅇ, 전설, 가슴이 웅장해진다[(real talk, a legend, my heart swells with grandeur)].',
        ],
    ])('reorders the source a translation glossed: %s', (translated, expected) => {
        expect(
            layout(compose('<p>real talk, a legend, my heart swells with grandeur.</p>', `<p>${translated}</p>`)),
        ).toEqual([expected])
    })

    it('takes as many source sentences into a gloss as it translates', () => {
        const source = '<p>Naruto is a legend. I almost cried.</p>'

        expect(
            layout(
                compose(source, '<p>Naruto is a legend. I almost cried(나루토는 전설이다. 진짜 눈물나려고했다).</p>'),
            ),
        ).toEqual(['나루토는 전설이다. 진짜 눈물나려고했다[(Naruto is a legend. I almost cried)].'])
        expect(layout(compose(source, '<p>Naruto is a legend. I almost cried(진짜 눈물나려고했다).</p>'))).toEqual([
            '{Naruto is a legend. I almost cried.} Naruto is a legend. 진짜 눈물나려고했다[(I almost cried)].',
        ])
    })

    it('shows a source line only where it adds something', () => {
        expect(
            layout(
                compose(
                    '<p>Sorry, I baited you just to show you this.</p><p>진짜 나루토는 전설이다.</p>',
                    '<p>Sorry, I baited you just to show you this.</p><p>진짜 나루토는 전설이다.</p>',
                ),
            ),
        ).toEqual(['Sorry, I baited you just to show you this.', '진짜 나루토는 전설이다.'])
        expect(
            layout(
                compose(
                    '<p>Извини, я заманил тебя, чтобы показать это.</p>',
                    '<p>Вибач, я заманив тебе, щоб показати це.</p>',
                    'uk',
                ),
            ),
        ).toEqual(['{Извини, я заманил тебя, чтобы показать это.} Вибач, я заманив тебе, щоб показати це.'])
    })

    it('keeps language decisions local to each composition', () => {
        const source = '<p>Naruto is truly a legend.</p>'
        const translated = '<p>Наруто — настоящая легенда.</p>'
        expect(layout(compose(source, translated, 'ko'))).toEqual(['Наруто — настоящая легенда.'])
        expect(layout(compose(source, translated, 'ru'))).toEqual([
            '{Naruto is truly a legend.} Наруто — настоящая легенда.',
        ])
    })

    it('shows the source of a short list item line above its sublist', () => {
        const list = (head: string, sub: string) => `<ul><li>${head}<ul><li>${sub}</li></ul></li></ul>`
        const result = compose(
            list('Shino', 'He seems to talk a lot more now, a good teacher.') +
                list('<strong>Boruto</strong>', 'Why do people hate him? He is cute, just like Naruto.'),
            list('시노', '말이많아진거같다 좋은선생이고..') +
                list('<strong>보루토</strong>', '왜욕하냐 귀여운데 나루토를보는것같다.'),
        )
        expect([...result.querySelectorAll('.x-risu-bilingual-line')].map(line => line.textContent)).toEqual([
            'Shino',
            'He seems to talk a lot more now, a good teacher.',
            'Boruto',
            'Why do people hate him? He is cute, just like Naruto.',
        ])
        expect(
            [
                ...result.querySelectorAll('li > :is(span, strong) > .x-risu-bilingual-stack > .x-risu-bilingual-line'),
            ].map(line => line.textContent),
        ).toEqual(['Shino', 'Boruto'])
    })

    it('copies only what reads as text from the source', () => {
        const frame = '<span class="risu-inlay-image" data-inlay-viewer-id="x"><img src="x.png"></span>'
        const player = '<span class="player"><button>Play</button></span>'
        const result = compose(
            `<p>Sorry, I baited you all, <b>just to show you this ${frame}</b>. ${frame}${player}</p>`,
            `<p>미안하다, <b>이거 보여주려고 어그로끌었다 ${frame}</b>. ${frame}${player}</p>`,
        )
        const line = result.querySelector('.x-risu-bilingual-line')!
        expect(line.innerHTML).toBe('Sorry, I baited you all, <b>just to show you this </b>.')
        expect(result.querySelectorAll('img')).toHaveLength(2)

        const unpaired = compose(
            `<h2>Part 1 ${frame}</h2><p>Is this really the Naruto who used to be such a loser?</p><h2>Part 2</h2><p>Naruto is truly a legend.</p>`,
            '<p>그찐따같던 나루토가 맞나? 진짜 나루토는 전설이다.</p>',
        )
        expect(layout(unpaired)[0]).toBe('source: Part 1')
        expect(unpaired.querySelectorAll('img')).toHaveLength(0)
    })

    it('fits the source into model-written HTML without breaking its layout', () => {
        const card = (label: string, score: string, review: string) =>
            `<div class="card"><div class="label">${label}</div><div class="score">${score}</div><p>${review}</p></div>`
        const row = (items: string[]) =>
            `<div class="row">${items.map(item => `<span>${item}</span><br>`).join('\n')}</div>`
        const icon = (text: string) =>
            `<span class="item">\n  <svg viewBox="0 0 24 24"><path d="M0 0h24v24H0z"></path></svg>\n  ${text}\n</span>`
        const note = (lines: string) => `<div class="note" style="display:flex"><svg></svg>${lines}</div>`
        const result = compose(
            '<style>.card{gap:4px}</style><div class="list">' +
                card('Naruto', '4.0', 'Naruto is truly the greatest masterpiece among anime.') +
                card('Boruto', '2.5', 'Why do people hate Boruto? He is cute.') +
                card('Shino', '5.0', 'Shino seems to talk a lot more now, a good teacher.') +
                '</div>' +
                row([
                    '<strong>Hokage:</strong> Naruto',
                    '<strong>Good Teacher:</strong> Shino',
                    '<strong>Must Watch:</strong> For-Real',
                ]) +
                `<div class="bar">${icon('It reminds me of my middle school days')}${icon('So many feelings, all mixed up together')}</div>` +
                '<details><summary>Thoughts</summary>Hokage, once he became the strongest legendary hero in the world.' +
                '<p>Anyone who watched Naruto from the start could not help crying at that scene.</p></details>' +
                note('Sorry, I baited you all just to show you this.<br>Naruto is truly a legend.'),
            '<style>.card{gap:4px}</style><div class="list">' +
                card('나루토', '4.0', '나루토는 진짜 애니중최거명작임..') +
                card('시노', '5.0', '시노는 말이많아진거같다 좋은선생이고..') +
                '</div>' +
                row([
                    '<strong>호카게:</strong> 나루토',
                    '<strong>좋은선생:</strong> 시노',
                    '<strong>진짜 꼭봐야돼:</strong> ㄹㅇ',
                ]) +
                `<div class="bar">${icon('옛날생각나고 <em>나 중딩때</em>생각나고')}${icon('여러가지감정이 복잡하네')}</div>` +
                '<details><summary>Thoughts</summary>Hokage(호카게) 되서 세계최강 전설적인 영웅이된나루토보면' +
                '<p>진짜 나루토처음부터 본사람이면 안울수가없더라</p></details>' +
                note('미안하다 이거 보여주려고 어그로끌었다.<br>진짜 나루토는 전설이다.'),
        )

        expect(result.querySelectorAll('style')).toHaveLength(1)
        expect(layout(result.querySelector('.list')!)).toEqual([
            '나루토 4.0 {Naruto is truly the greatest masterpiece among anime.} 나루토는 진짜 애니중최거명작임..',
            'source: Boruto 2.5 Why do people hate Boruto? He is cute.',
            '시노 5.0 {Shino seems to talk a lot more now, a good teacher.} 시노는 말이많아진거같다 좋은선생이고..',
        ])
        expect(shown(result.querySelector('.row')!)).toBe('호카게: 나루토 / 좋은선생: 시노 / 진짜 꼭봐야돼: ㄹㅇ /')
        const item = result.querySelector('.item')!
        expect([...item.children].map(child => child.localName)).toEqual(['svg', 'span'])
        expect([...item.querySelector('.x-risu-bilingual-stack')!.children].map(shown)).toEqual([
            '{It reminds me of my middle school days}',
            '옛날생각나고 나 중딩때생각나고',
        ])
        expect(shown(result.querySelector('details')!)).toBe(
            'Thoughts {Hokage, once he became the strongest legendary hero in the world.} 호카게[(Hokage)] 되서 세계최강 전설적인 영웅이된나루토보면' +
                ' {Anyone who watched Naruto from the start could not help crying at that scene.} 진짜 나루토처음부터 본사람이면 안울수가없더라',
        )
        const noteBox = result.querySelector('.note')!
        expect([...noteBox.children].map(child => child.localName)).toEqual(['svg', 'span'])
        expect([...noteBox.querySelector('.x-risu-bilingual-stack')!.children].map(shown)).toEqual([
            '{Sorry, I baited you all just to show you this. / Naruto is truly a legend.}',
            '미안하다 이거 보여주려고 어그로끌었다. / 진짜 나루토는 전설이다.',
        ])
    })
})

describe('splitBilingualSelection', () => {
    it('takes every pair the selection touches whole, as its source and its translation before glosses', () => {
        const root = document.createElement('div')
        root.innerHTML = composeBilingualHtml(
            '<h2>Prière pour aimer la douleur</h2>' +
                `<p>${POEM[0][0]}</p><p>${POEM[0][1]}</p>` +
                '<p>Sorry, I baited you just to show you this,<br>\nand Naruto is truly a legend.</p>' +
                `<p>${mark('“For real,”')} a wow came out on its own. ${mark('“Is this a fact?”')}</p>`,
            `<p>${POEM_KO[0][0]}</p><p>${POEM_KO[0][1]}</p>` +
                '<p>미안하다 이거 보여주려고 어그로끌었다.</p><p>진짜 나루토는 전설이다.</p>' +
                `<p>${mark('“ㄹㅇ(For real),”')} 와 소리 저절로 나오더라. ${mark('“진짜팩트냐?”')}</p>`,
            'ko',
        )
        document.body.replaceChildren(root)
        const paragraphs = root.querySelectorAll('p')
        const select = (start: Node, startOffset: number, end: Node, endOffset: number) => {
            const range = document.createRange()
            range.setStart(start, startOffset)
            range.setEnd(end, endOffset)
            return splitBilingualSelection(range)
        }

        expect(select(paragraphs[0].lastChild!, 0, paragraphs[0].lastChild!, 6)).toEqual({
            original: POEM[0][0],
            translation: POEM_KO[0][0],
        })
        expect(
            select(
                root.querySelector('h2')!.firstChild!,
                0,
                paragraphs[1].querySelector('.x-risu-bilingual-line')!.firstChild!,
                4,
            ),
        ).toEqual({
            original: `Prière pour aimer la douleur\n\n${POEM[0][0]}\n\n${POEM[0][1]}`,
            translation: `${POEM_KO[0][0]}\n\n${POEM_KO[0][1]}`,
        })
        expect(select(paragraphs[3].lastChild!, 0, paragraphs[3].lastChild!, 3)).toEqual({
            original: 'Sorry, I baited you just to show you this,\nand Naruto is truly a legend.',
            translation: '미안하다 이거 보여주려고 어그로끌었다.\n\n진짜 나루토는 전설이다.',
        })
        const dialogue = paragraphs[4].lastElementChild!.firstChild!
        expect(select(dialogue, 0, dialogue, 2)).toEqual({
            original: '“For real,” a wow came out on its own. “Is this a fact?”',
            translation: '“ㄹㅇ(For real),” 와 소리 저절로 나오더라. “진짜팩트냐?”',
        })
    })
})
