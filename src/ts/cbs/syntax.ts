import type { CBSRegistry } from '../cbs.ts'

export function registerSyntaxCommands({ registerFunction }: CBSRegistry) {
    registerFunction({
        name: 'asset',
        hint: 'Displays an additional asset using its configured element type.',
        callback: 'doc_only',
        alias: [],
        description: 'Displays additional asset A as appropriate element type.\n\nUsage:: {{asset::assetName}}',
    })

    registerFunction({
        name: 'emotion',
        hint: 'Legacy alias of img; displays an additional asset as an image.',
        callback: 'doc_only',
        alias: [],
        description:
            'Legacy alias of {{img}}. Displays additional asset A as image element.\n\nUsage:: {{emotion::assetName}}',
    })

    registerFunction({
        name: 'audio',
        hint: 'Displays an audio asset with a player.',
        callback: 'doc_only',
        alias: [],
        description: 'Displays audio asset A as audio element.\n\nUsage:: {{audio::audioName}}',
    })

    registerFunction({
        name: 'bg',
        hint: 'Displays a background image as a background element.',
        callback: 'doc_only',
        alias: [],
        description: 'Displays background image A as background image element.\n\nUsage:: {{bg::backgroundName}}',
    })

    registerFunction({
        name: 'bgm',
        hint: 'Displays an audio asset with a player.',
        callback: 'doc_only',
        alias: [],
        description: 'Alias of audio. Displays an audio player for asset A.\n\nUsage:: {{bgm::musicName}}',
    })

    registerFunction({
        name: 'video',
        hint: 'Displays a video asset.',
        callback: 'doc_only',
        alias: [],
        description: 'Displays video asset A as video element.\n\nUsage:: {{video::videoName}}',
    })

    registerFunction({
        name: 'video-img',
        hint: 'Displays a video asset as an image-like element.',
        callback: 'doc_only',
        alias: [],
        description: 'Displays video asset A as image-like element.\n\nUsage:: {{video-img::videoName}}',
    })

    registerFunction({
        name: 'image',
        hint: 'Displays an image asset.',
        callback: 'doc_only',
        alias: [],
        description: 'Displays image asset A as image element.\n\nUsage:: {{image::imageName}}',
    })

    registerFunction({
        name: 'img',
        hint: 'Displays an unstyled image asset.',
        callback: 'doc_only',
        alias: [],
        description: 'Displays A as unstyled image element.\n\nUsage:: {{img::imageName}}',
    })

    registerFunction({
        name: 'path',
        hint: 'Returns the path data for an additional asset.',
        callback: 'doc_only',
        alias: ['raw'],
        description: "Returns additional asset A's path data.\n\nUsage:: {{path::assetName}}",
    })

    registerFunction({
        name: 'inlay',
        hint: 'Legacy alias for displaying a styled inlay without sending it to the model.',
        callback: 'doc_only',
        alias: [],
        description:
            'Legacy alias of inlayed. Displays a styled inlay asset without inserting it into the model request.\n\nUsage:: {{inlay::inlayName}}',
    })

    registerFunction({
        name: 'inlayed',
        hint: 'Displays a styled inlay without adding it to the model request.',
        callback: 'doc_only',
        alias: [],
        description:
            "Displays styled inlay asset A, which doesn't inserts at model request.\n\nUsage:: {{inlayed::inlayName}}",
    })

    registerFunction({
        name: 'inlayeddata',
        hint: 'Displays a styled inlay and adds it to the model request.',
        callback: 'doc_only',
        alias: [],
        description:
            'Displays styled inlay asset A, which inserts at model request.\n\nUsage:: {{inlayeddata::inlayName}}',
    })

    registerFunction({
        name: 'source',
        hint: 'Returns the profile source URL for the user or character.',
        callback: 'doc_only',
        alias: [],
        description:
            'Returns the source URL of user or character\'s profile. argument must be "user" or "char".\n\nUsage:: {{source::user}} or {{source::char}}',
    })

    registerFunction({
        name: '#if',
        hint: 'Runs a conditional block when its condition is truthy.',
        callback: 'doc_only',
        alias: [],
        description:
            'Conditional statement for CBS. 1 and "true" are truty, and otherwise false.\n\nUsage:: {{#if condition}}...{{/if}}.',
        deprecated: {
            message:
                'Due to limitations of adding operators, #if is deprecated and replaced with #when. Use #when instead.',
            replacement: '#when',
        },
    })

    registerFunction({
        name: '#if_pure',
        hint: 'Runs a conditional block while preserving its inner whitespace.',
        callback: 'doc_only',
        alias: [],
        description:
            'Conditional statement for CBS, which has keep whitespace handling. 1 and "true" are truty, and otherwise false.\n\nUsage:: {{#if_pure condition}}...{{/if_pure}}',
        deprecated: {
            message:
                'Due to limitations of adding operators, #if_pure is deprecated and replaced with #when with keep operator. Use #when::keep::condition instead.',
            replacement: '#when',
        },
    })

    registerFunction({
        name: '#when',
        hint: 'Runs a conditional block with logical, comparison, variable, and toggle operators.',
        callback: 'doc_only',
        alias: [],
        preview: 'condition',
        description: `Conditional statement for CBS. 1 and "true" are truty, and otherwise false.

It can add operators to condition:

Basic operators:
{{#when::A::and::B}}...{{/when}} - checks if both conditions are true.
{{#when::A::or::B}}...{{/when}} - checks if at least one condition is true.
{{#when::A::is::B}}...{{/when}} - checks if A is equal to B.
{{#when::A::isnot::B}}...{{/when}} - checks if A is not equal to B.
{{#when::A::>::B}}...{{/when}} - checks if A is greater than B.
{{#when::A::<::B}}...{{/when}} - checks if A is less than B.
{{#when::A::>=::B}}...{{/when}} - checks if A is greater than or equal to B.
{{#when::A::<=::B}}...{{/when}} - checks if A is less than or equal to B.
{{#when::not::A}}...{{/when}} - negates condition, so it will be true if A is false.

Advanced operators:
{{#when::keep::A}}...{{/when}} - keeps whitespace inside the block without trimming.
{{#when::legacy::A}}...{{/when}} - legacy whitespace handling, so it will handle like deprecated #if.
{{#when::var::A}}...{{/when}} - checks if variable A is truthy.
{{#when::A::vis::B}}...{{/when}} - checks if variable A is equal to literal B.
{{#when::A::visnot::B}}...{{/when}} - checks if variable A is not equal to literal B.
{{#when::toggle::togglename}}...{{/when}} - checks if toggle is enabled.
{{#when::A::tis::B}}...{{/when}} - checks if toggle A is equal to literal B.
{{#when::A::tisnot::B}}...{{/when}} - checks if toggle A is not equal to literal B.

operators can be combined like:
{{#when::keep::not::condition}}...{{/when}}
{{#when::keep::condition1::and::condition2}}...{{/when}}

You can use whitespace instead of "::" if there is no operators, like:
{{#when condition}}...{{/when}}

Usage:: {{#when condition}}...{{/when}} or {{#when::not::condition}}...{{/when}}
`,
    })

    registerFunction({
        name: ':else',
        hint: 'Runs the alternate branch of a #when block.',
        callback: 'doc_only',
        alias: [],
        description:
            "Else statement for CBS. Must be used inside {{#when}}. if {{#when}} is multiline, :else must be on line without additional string. if {{#when}} is used with operator 'legacy', it will not work.\n\nUsage:: {{#when condition}}...{{:else}}...{{/when}} or {{#when::not::condition}}...{{:else}}...{{/when}}",
    })

    registerFunction({
        name: '#pure',
        hint: 'Emits block content without CBS parsing.',
        callback: 'doc_only',
        alias: [],
        description:
            'displays content without any CBS processing. Useful for displaying raw HTML or other content without parsing.\n\nUsage:: {{#puredisplay}}...{{/puredisplay}}',
        deprecated: {
            message:
                'Due to reparsing issue, #pure is deprecated and replaced with #puredisplay. Use #puredisplay instead.',
            replacement: '#puredisplay',
        },
    })
    registerFunction({
        name: '#puredisplay',
        hint: 'Emits block content without CBS parsing.',
        callback: 'doc_only',
        alias: [],
        description:
            'displays content without any CBS processing. Useful for displaying raw HTML or other content without parsing.\n\nUsage:: {{#puredisplay}}...{{/puredisplay}}',
    })

    registerFunction({
        name: '#escape',
        hint: 'Emits literal content by escaping CBS syntax.',
        callback: 'doc_only',
        alias: [],
        description: `Escapes curly braces and parentheses, treating content as literal text. Useful for displaying CBS syntax without evaluation.

Operators:
{{#escape::keep}} - keeps whitespace inside the block without trimming.

Usage:: {{#escape}}...{{/escape}}`,
    })

    registerFunction({
        name: '#each',
        hint: 'Iterates over an array, rendering the block for each item.',
        callback: 'doc_only',
        alias: [':each'],
        description: `Iterates over an array.

Operators:
{{#each::keep A as V}} - keeps whitespace inside the block without trimming.

Usage:: {{#each A as V}} ... {{slot::V}} ... {{/each}}`,
    })

    registerFunction({
        name: 'slot',
        hint: 'Returns the current item or property in a slot-aware CBS block.',
        callback: 'doc_only',
        alias: [],
        description:
            'Used in various CBS functions to access specific slots or properties.\n\nUsage:: {{slot::propertyName}} or {{slot}}, depending on context.',
    })

    registerFunction({
        name: 'position',
        hint: 'Names a position for features such as prompt decorators.',
        callback: 'doc_only',
        alias: [],
        description:
            'Defines the position which can be used in various features such as @@position <positionName> decorator.\n\nUsage:: {{position::positionName}}',
    })
}
