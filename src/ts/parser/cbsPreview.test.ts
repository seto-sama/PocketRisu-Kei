import { describe, expect, it } from 'vitest'
import { applyCBSPreviewValues, extractCBSPreviewReferences } from './cbsPreview'

describe('CBS preview helpers', () => {
    it('collects unique editable values and skips control and mutation expressions', () => {
        expect(
            extractCBSPreviewReferences(
                '{{char}} {{getvar::mood}} {{char}} {{#if condition}}{{setvar::mood::happy}}<user>{{/if}}',
            ),
        ).toEqual([
            { kind: 'expression', expression: '{{char}}' },
            { kind: 'expression', expression: '{{user}}' },
            { kind: 'chat', key: 'mood' },
        ])
    })

    it('collects only the leaf expression from nested CBS', () => {
        expect(extractCBSPreviewReferences('{{#if {{getvar::enabled}}}}yes{{/if}}')).toEqual([
            { kind: 'chat', key: 'enabled' },
        ])
    })

    it.each([
        {
            source: 'direct reads',
            text: '{{getglobalvar::toggle_feature_enabled}} {{getvar::mood}}',
        },
        {
            source: '#when conditions',
            text: '{{#when::keep::feature_enabled::tis::0}}yes{{:else}}no{{/when}} {{#when::mood::vis::happy}}ok{{/when}}',
        },
        {
            source: 'mixed reads with repeated references',
            text: '{{getglobalvar::toggle_feature_enabled}} {{getvar::mood}} {{#when::feature_enabled::tis::1}}yes{{/when}} {{#when::mood::vis::happy}}ok{{/when}}',
        },
    ])('collects unique toggle and chat-variable references from $source', ({ text }) => {
        expect(extractCBSPreviewReferences(text)).toEqual([
            { kind: 'toggle', key: 'feature_enabled' },
            { kind: 'chat', key: 'mood' },
        ])
    })

    it('recognizes non-toggle global variables separately', () => {
        expect(extractCBSPreviewReferences('{{getglobalvar::theme}}')).toEqual([{ kind: 'global', key: 'theme' }])
    })

    it('leaves CBS without preview metadata to the full parser', () => {
        expect(extractCBSPreviewReferences('{{settempvar::mood::happy}}{{tempvar::mood}} {{random::a::b}}')).toEqual([])
    })

    it('applies temporary preview overrides', () => {
        expect(
            applyCBSPreviewValues('{{user}} feels {{getvar::mood}}', [
                { expression: '{{user}}', value: 'Alice' },
                { expression: '{{getvar::mood}}', value: 'happy' },
            ]),
        ).toBe('Alice feels happy')
    })

    it('applies canonical name overrides to legacy aliases', () => {
        expect(
            applyCBSPreviewValues('<user> meets {{bot}} and <char>', [
                { expression: '{{user}}', value: 'Alice' },
                { expression: '{{char}}', value: 'Bob' },
            ]),
        ).toBe('Alice meets Bob and Bob')
    })
})
