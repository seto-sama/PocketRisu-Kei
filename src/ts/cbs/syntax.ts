import type { CBSCommand, CBSRegistry } from '../cbs.ts'

export function registerSyntaxCommands({ registerFunction }: CBSRegistry) {
  function documentSyntax(definition: Omit<CBSCommand, 'callback'>) {
    registerFunction({ ...definition, callback: 'doc_only' })
  }
  documentSyntax({
    name: 'asset',
    hint: 'Displays an additional asset using its configured element type.',
    description: 'Displays additional asset A as appropriate element type.\n\nUsage:: {{asset::assetName}}',
  })
  documentSyntax({
    name: 'emotion',
    hint: 'Legacy alias of img; displays an additional asset as an image.',
    description:
      'Legacy alias of {{img}}. Displays additional asset A as image element.\n\nUsage:: {{emotion::assetName}}',
  })
  documentSyntax({
    name: 'audio',
    hint: 'Displays an audio asset with a player.',
    description: 'Displays audio asset A as audio element.\n\nUsage:: {{audio::audioName}}',
  })
  documentSyntax({
    name: 'bg',
    hint: 'Displays a background image as a background element.',
    description: 'Displays background image A as background image element.\n\nUsage:: {{bg::backgroundName}}',
  })
  documentSyntax({
    name: 'bgm',
    hint: 'Displays an audio asset with a player.',
    description: 'Alias of audio. Displays an audio player for asset A.\n\nUsage:: {{bgm::musicName}}',
  })
  documentSyntax({
    name: 'video',
    hint: 'Displays a video asset.',
    description: 'Displays video asset A as video element.\n\nUsage:: {{video::videoName}}',
  })
  documentSyntax({
    name: 'video-img',
    hint: 'Displays a video asset as an image-like element.',
    description: 'Displays video asset A as image-like element.\n\nUsage:: {{video-img::videoName}}',
  })
  documentSyntax({
    name: 'image',
    hint: 'Displays an image asset.',
    description: 'Displays image asset A as image element.\n\nUsage:: {{image::imageName}}',
  })
  documentSyntax({
    name: 'img',
    hint: 'Displays an unstyled image asset.',
    description: 'Displays A as unstyled image element.\n\nUsage:: {{img::imageName}}',
  })
  documentSyntax({
    name: 'path',
    hint: 'Returns the path data for an additional asset.',
    alias: ['raw'],
    description: "Returns additional asset A's path data.\n\nUsage:: {{path::assetName}}",
  })
  documentSyntax({
    name: 'inlay',
    hint: 'Legacy alias for displaying a styled inlay without sending it to the model.',
    description:
      'Legacy alias of inlayed. Displays a styled inlay asset without inserting it into the model request.\n\nUsage:: {{inlay::inlayName}}',
  })
  documentSyntax({
    name: 'inlayed',
    hint: 'Displays a styled inlay without adding it to the model request.',
    description:
      "Displays styled inlay asset A, which doesn't inserts at model request.\n\nUsage:: {{inlayed::inlayName}}",
  })
  documentSyntax({
    name: 'inlayeddata',
    hint: 'Displays a styled inlay and adds it to the model request.',
    description: 'Displays styled inlay asset A, which inserts at model request.\n\nUsage:: {{inlayeddata::inlayName}}',
  })
  documentSyntax({
    name: 'source',
    hint: 'Returns the profile source URL for the user or character.',
    description:
      'Returns the source URL of user or character\'s profile. argument must be "user" or "char".\n\nUsage:: {{source::user}} or {{source::char}}',
  })
  documentSyntax({
    name: '#if',
    hint: 'Runs a conditional block when its condition is truthy.',
    description:
      'Conditional statement for CBS. 1 and "true" are truty, and otherwise false.\n\nUsage:: {{#if condition}}...{{/if}}.',
    deprecated: {
      message: 'Due to limitations of adding operators, #if is deprecated and replaced with #when. Use #when instead.',
      replacement: '#when',
    },
  })
  documentSyntax({
    name: '#if_pure',
    hint: 'Runs a conditional block while preserving its inner whitespace.',
    description:
      'Conditional statement for CBS, which has keep whitespace handling. 1 and "true" are truty, and otherwise false.\n\nUsage:: {{#if_pure condition}}...{{/if_pure}}',
    deprecated: {
      message:
        'Due to limitations of adding operators, #if_pure is deprecated and replaced with #when with keep operator. Use #when::keep::condition instead.',
      replacement: '#when',
    },
  })
  documentSyntax({
    name: '#when',
    hint: 'Runs a conditional block with logical, comparison, variable, and toggle operators.',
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
  documentSyntax({
    name: ':else',
    hint: 'Runs the alternate branch of a #when block.',
    description:
      "Else statement for CBS. Must be used inside {{#when}}. if {{#when}} is multiline, :else must be on line without additional string. if {{#when}} is used with operator 'legacy', it will not work.\n\nUsage:: {{#when condition}}...{{:else}}...{{/when}} or {{#when::not::condition}}...{{:else}}...{{/when}}",
  })
  documentSyntax({
    name: '#pure',
    hint: 'Emits block content without CBS parsing.',
    description:
      'displays content without any CBS processing. Useful for displaying raw HTML or other content without parsing.\n\nUsage:: {{#puredisplay}}...{{/puredisplay}}',
    deprecated: {
      message: 'Due to reparsing issue, #pure is deprecated and replaced with #puredisplay. Use #puredisplay instead.',
      replacement: '#puredisplay',
    },
  })
  documentSyntax({
    name: '#puredisplay',
    hint: 'Emits block content without CBS parsing.',
    description:
      'displays content without any CBS processing. Useful for displaying raw HTML or other content without parsing.\n\nUsage:: {{#puredisplay}}...{{/puredisplay}}',
  })
  documentSyntax({
    name: '#escape',
    hint: 'Emits literal content by escaping CBS syntax.',
    description: `Escapes curly braces and parentheses, treating content as literal text. Useful for displaying CBS syntax without evaluation.

Operators:
{{#escape::keep}} - keeps whitespace inside the block without trimming.

Usage:: {{#escape}}...{{/escape}}`,
  })
  documentSyntax({
    name: '#each',
    hint: 'Iterates over an array, rendering the block for each item.',
    alias: [':each'],
    description: `Iterates over an array.

Operators:
{{#each::keep A as V}} - keeps whitespace inside the block without trimming.

Usage:: {{#each A as V}} ... {{slot::V}} ... {{/each}}`,
  })
  documentSyntax({
    name: 'slot',
    hint: 'Returns the current item or property in a slot-aware CBS block.',
    description:
      'Used in various CBS functions to access specific slots or properties.\n\nUsage:: {{slot::propertyName}} or {{slot}}, depending on context.',
  })
  documentSyntax({
    name: 'position',
    hint: 'Names a position for features such as prompt decorators.',
    description:
      'Defines the position which can be used in various features such as @@position <positionName> decorator.\n\nUsage:: {{position::positionName}}',
  })
}
