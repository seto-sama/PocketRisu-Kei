<p align="center">
  <img src="../../assets/pocketrisu-banner.svg" alt="PocketRisu Kei" width="900" />
</p>

<h1 align="center">PocketRisu Kei</h1>

<p align="center">
  Un frontend autoalojado de chat de roleplay con IA basado en PocketRisu, ampliado con funciones adicionales y mejoras de usabilidad
</p>

<p align="center">
  <a href="../../README.md">English</a> | <a href="../ko/README.md">한국어</a> | <a href="../de/README.md">Deutsch</a> | <a href="../cn/README.md">简体中文</a> | <strong>Español</strong> | <a href="../vi/README.md">Tiếng Việt</a> | <a href="../zh-Hant/README.md">繁體中文</a>
</p>

> [!NOTE]
> Este README se ha traducido mediante traducción automática. Para obtener la información más precisa, consulta la versión en [inglés](../../README.md) o [coreano](../ko/README.md).

> [!CAUTION]
> **Este proyecto es una compilación nightly.** Las funciones y las estructuras de datos pueden cambiar sin previo aviso, y algunas funciones podrían no operar correctamente. Crea siempre una copia de seguridad antes de actualizar.

PocketRisu Kei es una modificación personal basada en [PocketRisu](https://github.com/PocketRisu/PocketRisu) `v1.8.1` / `63832a13`. No está concebida como una versión estable ni ofrece soporte oficial.

Enlaces del proyecto: [Repositorio](https://github.com/seto-sama/PocketRisu-Kei) · [Versiones](https://github.com/seto-sama/PocketRisu-Kei/releases) · [Issues](https://github.com/seto-sama/PocketRisu-Kei/issues)

## Funciones principales

- Compatibilidad con listas y filtros de `models.dev` y con modelos de plugins en presets de modelos.
- Presets y módulos organizados con etiquetas. Cada elemento puede tener varias etiquetas.
- Activación de módulos según la persona y ajustes de HypaMemory vinculados a presets de prompts.
- La generación de respuestas con presets de modelos normales se ejecuta en el servidor y continúa tras perder la conexión.
- Opción para detectar y detener respuestas repetitivas durante el streaming.
- Selección de mensajes y resumen manual en HypaMemory, además de búsqueda y edición de recuerdos guardados.
- Diálogo de generación de imágenes con NAI V5, ComfyUI, autocompletado de etiquetas, presets de estilo e imágenes de referencia, y prompts y posiciones por personaje.
- Importación de presets para módulos de ilustración y de presets de SD Studio, y registro de las imágenes generadas como recursos de personaje. Las imágenes de emociones se convierten en recursos.
- Diálogo para traducir el texto de entrada y gestión de la caché de traducción. Excluir las regiones `translate="no"` permite reutilizar la caché.
- Server Drive permite guardar, previsualizar y descargar archivos, e importar personajes, módulos y presets entre dispositivos.
- Privacy Guard oculta carpetas seleccionadas de personajes y chats, sus inlays y la carpeta privada de Server Drive.
- KeiBoard es un portapapeles interno con historial de copias y elementos fijados.
- Editor emergente de CBS con resaltado anidado, autocompletado y búsqueda y reemplazo, además de controles reorganizados para editar y activar regex.
- Detalles del origen de los prompts en las vistas previas de solicitudes e inspección de lorebooks activos desde la barra lateral.
- Listas de personajes y pantallas de ajustes reorganizadas, con opciones para mostrar y ordenar elementos de la barra lateral y ordenar menús de ajustes.
- Marcadores entre personajes y chats, cambios de rol de los mensajes y visualización de la incorporación inicial.
- Edición parcial de mensajes y desplazamiento mejorados para conservar mejor la posición al cambiar traducciones o editar respuestas.
- CSS global, fuentes personalizadas alojadas en el servidor y edición de paletas.
- Ajustes individuales para activar atajos y configurar gestos de varios dedos y sacudida en móviles.
- Algunas eliminaciones y cambios de ajustes se pueden deshacer.
- Opciones para resolver conflictos de guardado entre dispositivos, snapshots, copias de seguridad automáticas y recuperación de recursos ausentes.
- Estructura de almacenamiento, procesamiento del servidor y código de UI compartido reorganizados; se eliminaron funciones sin uso como los modelos heredados y el playground.
- Para otras funciones, consulta [PocketRisu](https://github.com/PocketRisu/PocketRisu).

## Documentación

- [Guía de instalación](./install.md)
- [Guía de migración desde RisuAI](./migration.md)
- [Guía de acceso remoto](./remote.md)
- [Guía de instalación de Termux en Android](./termux.md)

## Compatibilidad con RisuAI

PocketRisu Kei mantiene la compatibilidad con el ecosistema RisuAI. Es posible importar o exportar datos existentes de RisuAI, tarjetas de personajes, módulos, lorebooks, presets y archivos de copia de seguridad. Consulta la [guía de migración](./migration.md) para obtener más información.

## Licencia

[GPL-3.0](../../LICENSE)
