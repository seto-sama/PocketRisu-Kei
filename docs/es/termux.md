<p align="center">
  <a href="../en/termux.md">English</a> | <a href="../ko/termux.md">한국어</a> | <a href="../de/termux.md">Deutsch</a> | <a href="../cn/termux.md">简体中文</a> | <strong>Español</strong> | <a href="../vi/termux.md">Tiếng Việt</a> | <a href="../zh-Hant/termux.md">繁體中文</a>
</p>

# Guía de instalación de Termux

> 🌐 Esta guía está traducida por máquina. Para obtener la información más precisa, consulte la versión en [inglés](../en/termux.md) o [coreano](../ko/termux.md).

Esta guía explica cómo compilar y ejecutar PocketRisu directamente en un teléfono Android usando Termux. El patrón de uso previsto es abrir `http://localhost:6001` en el navegador del propio teléfono.

- [1. Requisitos previos](#1-requisitos-previos) — Termux de F-Droid y requisitos del sistema
- [2. Instalación y compilación](#2-instalación-y-compilación) — configuración con un solo comando
- [3. Ejecución y conexión](#3-ejecución-y-conexión) — abrir desde el navegador del teléfono
- [4. Mantener en ejecución](#4-mantener-en-ejecución) — sobrevivir con la pantalla apagada
- [5. Actualización](#5-actualización) — obtener la última versión
- [6. Limitaciones](#6-limitaciones) — funciones que no funcionan en Termux


## Requisitos del sistema

| Elemento              | Mínimo        | Recomendado                            |
| --------------------- | ------------- | -------------------------------------- |
| **Android**           | 7.0 (API 24)  | 10 o más reciente                      |
| **CPU**               | ARM64         | ARM64                                  |
| **RAM**               | 2 GB          | 4 GB o más                             |
| **Espacio libre**     | 2 GB          | 4 GB o más (incluida la compilación)   |

PocketRisu compila la aplicación localmente en el teléfono, por lo que el tiempo de compilación depende de su rendimiento.


---

## 1. Requisitos previos

### Utilice la versión de Termux de F-Droid o GitHub Releases

> ⚠️ **La versión de Termux de Play Store no se puede utilizar.**
> Los mantenedores de Termux dejaron de actualizar la versión de Play Store en 2020, y ya no puede instalar los paquetes recientes que PocketRisu necesita (Node.js 24.22.1+ (24.x) / 26.12.1+ (26.x)).

Instale Termux desde una de las siguientes fuentes:

- **F-Droid (recomendado)**: https://f-droid.org/packages/com.termux/
- **GitHub Releases**: https://github.com/termux/termux-app/releases

Si ya tiene la versión de Play Store instalada, desinstálela primero e instálela desde una de las fuentes anteriores.


---

## 2. Instalación y compilación

Abra Termux y ejecute este único comando:

```bash
pkg install -y git && \
  git clone https://github.com/seto-sama/PocketRisu-Kei.git && \
  cd PocketRisu-Kei && \
  bash scripts/termux/build.sh
```

El comando se encarga de:

1. Instalar `git`
2. Clonar el repositorio de PocketRisu
3. Instalar las dependencias de compilación (`nodejs-lts`, `python`, `make`, `clang`, `pnpm`, etc.)
4. `pnpm install` — dependencias de JavaScript y aceleración nativa opcional
5. `pnpm build` — empaquetado del frontend

Cuando termine la compilación, verá:

```
Build OK. Start the server with:
  node server/server.js

Then open this address in the phone's own browser:
  http://localhost:6001
```


---

## 3. Ejecución y conexión

Desde el mismo directorio, inicie el servidor:

```bash
node server/server.js
```

Una vez que aparezca el registro de arranque del servidor, abra el navegador del teléfono (Chrome, Firefox, etc.) y navegue a:

```
http://localhost:6001
```

En el primer inicio, abre en su lugar el enlace de un solo uso `http://localhost:6001/#setup=…` que aparece en el registro del servidor y establece una contraseña.

La interfaz de PocketRisu debería cargarse. El navegador trata automáticamente a `localhost` como contexto seguro, por lo que el portapapeles, `crypto.subtle` y otras API que requieren contexto seguro funcionan con normalidad.

Detenga el servidor con `Ctrl + C`.


---

## 4. Mantener en ejecución

Para mantener el servidor activo cuando la pantalla se apaga o cambia a otras aplicaciones, active el bloqueo de activación (wake lock) de Termux:

```bash
termux-wake-lock
```

La notificación de Termux mostrará el indicador de wake lock, y el servidor continuará ejecutándose incluso con la pantalla apagada.

Libere con: `termux-wake-unlock`

> Android aún puede terminar Termux bajo presión de memoria. Para uso prolongado, excluya Termux de la configuración de optimización de batería de su teléfono.


---

## 5. Actualización

Detenga el servidor en ejecución con `Ctrl + C` y luego ejecute:

```bash
cd ~/PocketRisu-Kei && \
  git pull --ff-only && \
  GYP_DEFINES="android_ndk_path=''" pnpm install --frozen-lockfile && \
  NODE_OPTIONS="--max-old-space-size=2048" pnpm build
```

Cada paso solo se ejecuta si el anterior tuvo éxito. Si `git pull` falla, el comando se detiene antes de instalar dependencias o compilar, así que no volverá a compilar el código antiguo. `pnpm install` es un paso explícito; no se ejecuta automáticamente como parte de `pnpm build`. Ejecútelo en cada actualización. `GYP_DEFINES` es el ajuste de Termux que usa el script de compilación y se necesita al compilar módulos nativos como `msgpackr-extract`. Al terminar, reinicie el servidor con `node server/server.js`.

### Si `git pull` falla

Revise los cambios locales:

```bash
cd ~/PocketRisu-Kei
git status
git diff
git diff --cached
```

Si quiere conservar los cambios sin confirmar, confírmelos o guárdelos temporalmente con `git stash push` antes de ejecutar el comando de actualización anterior. Si usa stash, restáurelo después con `git stash pop` y revise si hay conflictos. Si aparece `Not possible to fast-forward`, primero resuelva la divergencia de la rama local; stash no resuelve divergencias entre commits.


---

## 6. Limitaciones

**Quick Tunnel (túnel automático de Cloudflare) no funciona en Termux.** El binario `cloudflared` no es compatible con el entorno DNS y TLS de Termux.

PocketRisu detecta automáticamente el entorno Termux y muestra una advertencia en el menú de Acceso Remoto, ocultando el botón de inicio.


---

← [Volver al README](../../i18n/README.es.md)
