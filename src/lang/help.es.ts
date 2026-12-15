export const helpEs = {
    tempature:
        'Valores más bajos hacen que el personaje siga los prompts de cerca, pero es más probable que responda como una máquina.\nValores más altos resultarán en un comportamiento creativo, pero la respuesta del personaje puede descomponerse más fácilmente.',
    frequencyPenalty:
        'Valores más altos evitan el uso de palabras duplicadas en la respuesta, pero la respuesta del personaje puede descomponerse más fácilmente.',
    presensePenalty:
        'Valores más altos evitan el uso de palabras duplicadas en todo el contexto, pero la respuesta del personaje puede descomponerse más fácilmente.',
    sdProvider: 'Proveedor para generación de imágenes.',
    charDesc: 'Breve descripción del personaje. Esto afecta las respuestas del personaje.',
    charFirstMessage: 'Primer mensaje del personaje. Esto afecta altamente las respuestas del personaje.',
    lorebook:
        'El Libro de Lore es un diccionario creado por el usuario para la IA. La IA solo lo ve cuando hay una clave de activación en el contexto.',
    loreName: 'Nombre del lore. No afecta a la IA.',
    loreActivationKey:
        'Si una de las claves de activación existe en el contexto, el lore se activará y el prompt se insertará. Separado por comas.',
    loreorder:
        'Si el Orden de Inserción es más alto, afectará más al modelo, y será menos probable que se corte cuando haya muchos lores activados.',
    regexScript:
        'El Script Regex es un script personalizado que reemplaza la cadena que coincide de IN a OUT.\n\nHay cuatro opciones de tipo.\n\n- **Modificar Entrada (Input)** modifica la entrada del usuario\n\n- **Modificar Salida (Output)** modifica la respuesta del personaje\n\n- **Modificar Datos de Solicitud** modifica los datos actuales del chat cuando se envía.\n\n- **Modificar Visualización** solo modifica el texto cuando se muestra sin modificar los datos del chat.\n\nIN debe ser un regex sin Flags y sin barras en el inicio y el final.\n\nOUT es una cadena que puede incluir patrones de reemplazo. Estos son los patrones:\n\n- $$\n\n    - inserta $\n\n- $&\n\n    - inserta la subcadena coincidente.\n\n- $`\n\n    - inserta la porción de la cadena que precede a la subcadena coincidente.\n\n- $1\n\n    - inserta el primer grupo coincidente. Funciona con otros números como 2, 3...\n\n- $(nombre)\n\n    - inserta el grupo nombrado',
    exampleMessage:
        'Conversaciones de ejemplo que afectan la respuesta del personaje. No usa tokens permanentemente.\n\nFormato de ejemplo de conversaciones:\n\n```\n<START>\n{{usuario}}: hola\n{{char}}: hola\n<START>\n{{usuario}}: hola\nHaruhi: hola\n```\n\n```<START>``` Marca el comienzo de una nueva conversación.',
    creatorQuotes:
        'Nota que aparece en la parte superior del primer mensaje. Se utiliza para informar a los usuarios sobre este personaje. No va en el prompt.',
    systemPrompt: 'Un prompt que reemplaza el prompt principal en la configuración si no está en blanco.',
    chatNote:
        'Una nota que afecta fuertemente el comportamiento del modelo. Embebida en el chat actual. También conocida como memoria o ujb.',
    personality:
        'Una breve descripción sobre la personalidad del personaje. \n\n**No se recomienda usar esta opción. Descríbelo en la descripción del personaje en su lugar.**',
    scenario:
        'Una breve descripción sobre el escenario del personaje. \n\n**No se recomienda usar esta opción. Descríbelo en la descripción del personaje en su lugar.**',
    utilityBot:
        'Cuando está activado, ignora el prompt principal, jailbreak y otros prompts. Se utiliza para bots diseñados para utilidades, no para juegos de rol.',
    loreSelective:
        'Si el modo Selectivo está activado, tanto la Clave de Activación como la Clave Secundaria deben coincidir para activar el lore.',
    replaceGlobalNote: 'Si no está en blanco, reemplaza la nota global actual con esta.',
    backgroundHTML:
        'Datos de Markdown/HTML que se inyectarán en el fondo de la pantalla de chat.\n\n También puedes usar activos adicionales. por ejemplo, puedes usar `{{audio::<nombre del activo}}` para música de fondo.\n\n Además, puedes usar estos con activos adicionales:\n - `{{bg::<nombre del activo>}}`: inyecta el fondo como activo',
    additionalText:
        'El texto que se agregará a la Descripción del Personaje solo cuando la IA crea que es necesario, por lo que puedes poner textos largos aquí. Sepáralo con doble salto de línea.',
    topP: 'Top P es un umbral de probabilidad para el muestreo de núcleo. El modelo considera los resultados de los tokens con la masa de probabilidad top_p.',
    sayNothing: "Si está habilitado, ingresará 'no decir nada' cuando no se haya ingresado ninguna cadena.",
    ccv3Format: 'Para la mayoría de las exportaciones, usa CHARX-JPEG o CHARX.',
    imageCompression:
        'Si está habilitado, comprimirá las imágenes al exportar el personaje. Si las imágenes animadas no funcionan, intenta desactivar esta opción.',
    gptVisionQuality:
        'Controla el nivel de detalle o la resolución multimedia de las imágenes de entrada. Una calidad mayor reconoce detalles más finos, pero usa más tokens de entrada y puede aumentar la latencia.',
    genTimes:
        'Número total de generaciones de la respuesta principal. Después de la primera respuesta, la acción normal de regenerar se ejecuta automática y secuencialmente. Si una generación llama a una herramienta, se detienen las regeneraciones automáticas restantes; tampoco se reproduce TTS en ellas. Los valores más altos aumentan las solicitudes y el coste.',
    requestretrys:
        'Esta opción se utiliza para establecer el número de reintentos de solicitud cuando la solicitud falla.',
    triggerScript:
        'Trigger Script es un script personalizado que se ejecuta cuando se cumple una condición. Se puede usar para modificar los datos del chat, ejecutar un comando, cambiar variables, etc. El tipo depende de cuándo se activa. También puede ejecutarse mediante botones, que se pueden usar con {{button::Display::TriggerName}}, o botones HTML con el atributo `risu-trigger="<TriggerName>"`.',
    combineTranslation:
        'Si está habilitado, el texto que es una oración pero está separado por etiquetas HTML se combinará y se traducirá, luego se volverá a aplicar el script de Modificar Visualización a la respuesta traducida.\nEsto ayuda al traductor a realizar la traducción correcta.\nSi la interfaz de usuario se vuelve extraña cuando activas esta opción, desactiva la opción e informa sobre el problema.',
    nickname:
        'El apodo se utilizaría en {{char}} o <char> en el chat en lugar del nombre del personaje si está configurado.',
    useRegexLorebook:
        'Si está habilitado, usará regex para la búsqueda en el lorebook, en lugar de coincidencia de cadenas. Usa el formato /regex/flags.',
    customPromptTemplateToggle:
        'Aquí puedes definir tus propios interruptores de prompt. Usa el formato `<variable del interruptor>=<nombre del interruptor>`, separado por nueva línea. Por ejemplo, `cot=Toggle COT`. Puedes usar estos interruptores en el prompt usando `{{getglobalvar::toggle_<variable del interruptor>}}`. Como `{{getglobalvar::toggle_cot}}`.',
    defaultVariables:
        'Aquí puedes definir tus propias variables predeterminadas. Usa el formato `<nombre de la variable>=<valor de la variable>`, separado por nueva línea. Por ejemplo, `name=PocketRisu Kei`, que luego se puede usar con scripts de activación y variables CBS como `{{getvar::A}}`, `{{setvar::A::B}}` o `{{? $A + 1}}`. Si la variable predeterminada del template del prompt y la variable predeterminada del personaje tienen el mismo nombre, se usará la variable predeterminada del personaje.',
    lowLevelAccess:
        'Si está habilitado, permitirá el acceso a funciones que requieren altas potencias de computación y ejecutar el modelo de IA a través de activadores en el personaje. No habilites esto a menos que realmente necesites estas características.',
    v2GetAlertSelect: 'Las opciones se separan por el carácter | (barra vertical).',
    v2RegexTest: 'Devuelve 1 si la expresión regular coincide, 0 si no coincide.',
    v2Calculate:
        'Evalúa expresiones matemáticas con soporte para aritmética básica (+, -, *, /, %, ^), operadores de comparación (<, >, <=, >=, =, !=), operadores lógicos (&&, ||, !), paréntesis para precedencia y sustitución de variables usando el formato $nombreVariable. Las variables se convierten automáticamente a números (predeterminado a 0 si es inválido).',
    namespace:
        'Namespace es un identificador único para el módulo. Se utiliza para prevenir conflictos entre módulos y para la interacción de presets, otros módulos, etc. Si no estás seguro de qué poner, déjalo en blanco.',
    moduleIntergration:
        'Puedes habilitar módulos poniendo el namespace del módulo en las secciones de integración de módulos. Si deseas habilitar múltiples módulos, puedes separarlos por comas. Por ejemplo, `modulo1,modulo2,modulo3`. Esto es para usuarios avanzados que desean variar el uso de módulos por presets.',
    customCSS:
        'CSS personalizado para estilos. También puedes desactivarlo/activarlo presionando (Ctrl + .) si algo sale mal.',
    returnCSSError:
        'Si el CSS personalizado contiene un error, muestra los detalles en la ubicación correspondiente del estilo.',
    jsonSchema:
        'Este es un esquema JSON que se enviará al modelo de IA si el modelo admite JSON Schema.\n\nSin embargo, dado que JSON Schema es difícil de aprender, en PocketRisu Kei puedes usar un subconjunto de la interfaz TypeScript en lugar de JSON Schema. PocketRisu Kei lo convertirá en tiempo de ejecución. Por ejemplo, si quieres enviar un JSON como este:\n\n```js\n{\n  "name": "PocketRisu Kei", //name must be PocketRisu Kei,\n  "age": 1, //age must be number,\n  "icon": "slim", //icon must be \'slim\' or \'rounded\'\n  "thoughts": ["Good View!", "Lorem"] //thoughts must be array of strings\n}\n```\n\nPuedes poner esta interfaz TypeScript:\n\n```typescript\ninterface Schema {\n  name: string;\n  age: number;\n  icon: \'slim\'|\'rounded\'\n  thoughts: string[]\n}\n```\n\nEl nombre de la interfaz no importa. Para más información, consulta la documentación de TypeScript (https://www.typescriptlang.org/docs/handbook/interfaces.html), y para verificar qué subconjunto de TypeScript es compatible, consulta a continuación.<details><summary>Subconjunto de TypeScript Compatible</summary>\n\nLos tipos compatibles son `boolean`, `number`, `string`, `Array`. Tipos avanzados como tipos unitarios, tipos de intersección, tipos de unión, opcionales, tipos literales, etc., no son compatibles excepto en estos casos:\n\n        - Array de tipos primitivos: (ej. `string[]`, `Array<boolean>)`\n        - Tipos unitarios entre cadenas: (ej. `\'slim\'|\'rounded\'`).\n\n        Las propiedades deben estar una por línea. Si hay múltiples propiedades en una línea, arrojará un error. Las propiedades y el nombre de la interfaz deben estar solo en caracteres latinos, en el rango ASCII. El nombre de las propiedades no debe estar entre comillas o comillas dobles. No se admite anidamiento dentro de la interfaz. No se permite poner `{` o `}` en la línea donde se definen las propiedades. Si deseas usar tipos más avanzados, usa JSON Schema en su lugar.\n        </details>',
    strictJsonSchema:
        'Si está habilitado, seguirá estrictamente el esquema proporcionado para JSON en algunos modelos. Si está deshabilitado, puede ignorar el esquema JSON.',
    extractJson:
        'Si no está en blanco, extraerá datos JSON específicos de la respuesta. Por ejemplo, si deseas extraer `response.text[0]` en la respuesta `{"response": {"text": ["hello"]}}`, puedes poner `response.text.0`.',
    translatorNote:
        'Aquí puedes agregar un prompt de traducción único para cada personaje. Esta opción solo se aplica al usar el modelo Ax. para traducción. Para aplicarlo, incluye `{{slot::tnote}}` en la configuración de idioma. No funciona en chats grupales.',
    chatHTML:
        'Un HTML que se insertará como cada chat.\n\nPuedes usar CBS y etiquetas especiales.\n- `<risutextbox>`: un cuadro de texto que se usaría para renderizar texto\n- `<risuicon>`: un icono para usuario o asistente\n- `<risubuttons>`: botones de icono para editar chat, traducciones, etc.\n- `<risugeninfo>`: botón de información de generación.',
    systemContentReplacement:
        'El formato de prompt que reemplaza el prompt del sistema si el modelo no admite prompt del sistema.',
    systemRoleReplacement: 'El rol que reemplaza el rol del sistema si el modelo no admite rol del sistema.',
    summarizationPrompt:
        'El prompt que se utiliza para resumir. Si está en blanco, utilizará el prompt predeterminado. También puedes usar el formato ChatML con {{slot}} para los datos del chat.',
    translatorPrompt:
        'El prompt que se utiliza para la traducción. Si está en blanco, utilizará el prompt predeterminado. También puedes usar el formato ChatML con {{slot}} para el idioma de destino, {{solt::content}} para el contenido y {{slot::tnote}} para la nota del traductor.',
    translateBeforeHTMLFormatting:
        'Si está habilitado, traducirá el texto antes de los scripts Regex y el formateo HTML. Esto podría reducir los tokens pero podría romper el formateo.',
    autoTranslateCachedOnly:
        'Si está habilitado con la opción de Traducción Automática activada, traducirá automáticamente solo los mensajes que el usuario haya traducido previamente.',
    comfyWorkflow:
        "Pon el flujo de trabajo API de ComfyUI. Puedes obtener tu flujo de trabajo API en ComfyUI presionando el botón 'Workflow > Export (API)'. También debes poner {{risu_prompt}} en tu texto de flujo de trabajo. El {{risu_prompt}} será reemplazado por el prompt proporcionado por Risu.",
    automaticCachePoint:
        'Si no se configura explícitamente un punto de caché, añade automáticamente puntos de caché a un máximo de 3 mensajes recientes del usuario.',
    promptInfoInsideChatDesc:
        'Cuando está habilitado, almacena información del preset de prompt en los metadatos del chat. Los datos almacenados incluyen el nombre del preset, los interruptores activos y el texto del prompt. Esto puede aumentar ligeramente el tiempo de procesamiento y el uso de almacenamiento.',
    settingsCloseButtonSize:
        'Ajusta el tamaño del botón de cerrar (X) en la esquina superior derecha de la ventana de configuración. El valor predeterminado es 24.',
    hideAllImagesDesc: 'Oculta los iconos de bots, recursos de imágenes de bots y portadas de RisuRealm.',
    embedding:
        "El modelo de incrustación (embedding) se utiliza para la búsqueda de similitud en múltiples características:\n\n- **Memoria a Largo Plazo**: HypaV3 (con HypaMemory habilitado)\n- **Texto Adicional**: Coincidencia de información adicional del personaje basada en el contexto\n- **Activos Dinámicos**: Encontrar nombres de activos similares cuando no se encuentra una coincidencia exacta\n- **Imágenes de Emoción**: Cuando el método de Emoción está configurado en 'embedding'\n- **Scripts de Activación**: Condiciones de similitud en scripts de activación\n- **Archivos Adjuntos**: Búsqueda dentro de archivos adjuntos PDF/TXT/XML",
    trashDesc:
        'Los personajes eliminados se mueven a la papelera. Puedes restaurarlos o eliminarlos permanentemente. Los personajes eliminados se purgan automáticamente después de 3 días.',
    popularityLevelDesc:
        'La popularidad aumenta con las descargas, etc. Para estimar, 3.7 de popularidad equivale a aproximadamente 1 descarga.',
    font: 'Muestra la interfaz con la fuente seleccionada.',
    customFont:
        'Coloca archivos de fuentes en la carpeta public/assets/fonts para mostrar la interfaz con esa fuente en todos los dispositivos.',
    hideRealm:
        'Inicia contraída la sección de nuevos personajes de RisuRealm en la pantalla de inicio para acelerar la carga inicial.',
    useAdditionalAssetsPreview:
        'Muestra vistas previas al mostrar la lista de recursos adicionales del personaje (imágenes/vídeos/audio).',
    unformatQuotes:
        'Aplica formato, como cursiva y colores, al contenido entre comillas. Los colores se pueden configurar en la paleta de colores.',
    blockquoteStyling: 'Muestra el contenido entre comillas con un estilo decorativo.',
    cornerBracketStyling:
        'Muestra con un estilo decorativo el contenido entre comillas japonesas y otros signos de puntuación japoneses.',
    customQuotes:
        'Sustituye las comillas por otros caracteres. Útil para forzar caracteres concretos, como las comillas japonesas o coreanas.',
    customQuotesDoubleLeading: 'Carácter que se usa al inicio de las comillas dobles. Ejemplos: ", “, 「, «',
    customQuotesDoubleTrailing: 'Carácter que se usa al final de las comillas dobles. Ejemplos: ", ”, `」`, »',
    customQuotesSingleLeading: "Carácter que se usa al inicio de las comillas simples. Ejemplos: ', ‘, 『",
    customQuotesSingleTrailing: "Carácter que se usa al final de las comillas simples. Ejemplos: ', ’, 』",
    modelPresetToolUseHelp:
        'Permite que este modelo invoque herramientas (MCP). El streaming se desactiva durante la ejecución de herramientas.',
    chatLoadInitialPages:
        'Cantidad de mensajes recientes que se renderizan al abrir una pantalla de chat. Los valores más altos muestran más historial de inmediato, pero pueden hacer más pesada la apertura de chats largos.',
    chatLoadAdditionalPages:
        'Cantidad de mensajes antiguos que se renderizan cada vez que te desplazas hasta arriba. Los valores más altos reducen las cargas repetidas, pero pueden hacer más pesada cada carga.',
}
