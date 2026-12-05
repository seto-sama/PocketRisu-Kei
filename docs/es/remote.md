<p align="center">
  <a href="../en/remote.md">English</a> | <a href="../ko/remote.md">한국어</a> | <a href="../de/remote.md">Deutsch</a> | <a href="../cn/remote.md">简体中文</a> | <strong>Español</strong> | <a href="../vi/remote.md">Tiếng Việt</a> | <a href="../zh-Hant/remote.md">繁體中文</a>
</p>

# Guía de acceso remoto

Hay dos formas de acceder desde otro dispositivo (smartphone, tablet u otro PC) a PocketKei en ejecución en un PC.

- [1. Quick Tunnel](#1-quick-tunnel) — no requiere otra app; la URL cambia cada vez que se inicia.
- [2. Tailscale](#2-tailscale) — red privada (VPN); la URL permanece fija.

## 1. Quick Tunnel

Función integrada en PocketKei que proporciona una URL temporal de acceso remoto.

1. Abre PocketKei en el PC y selecciona Configuración > Remote Access > "Open Remote Access".
2. Escanea el código QR que aparece con la cámara del smartphone o escribe la URL en el navegador de otro dispositivo.

> La URL cambia cada vez que se abre el acceso remoto. Para tener una URL fija, usa [Tailscale](#2-tailscale).


---

## 2. Tailscale

Configura una red privada (VPN) en la que solo pueden conectarse entre sí los dispositivos de una misma cuenta. La URL permanece igual después de reiniciar el servidor.

### Paso 1: Instalar Tailscale

- PC: [tailscale.com](https://tailscale.com/)
- Smartphone: Busca "Tailscale" en App Store / Google Play.

### Paso 2: Iniciar sesión con la misma cuenta

Inicia sesión en la app de Tailscale con la misma cuenta en el PC servidor y en todos los dispositivos que se conectarán.

### Paso 3: Activar el uso compartido HTTPS en el PC

Ejecuta una vez este comando en el terminal del PC donde se ejecuta PocketKei:

```bash
tailscale serve --bg http://localhost:6001
```

### Paso 4: Acceder desde otro dispositivo

Abre en el navegador una dirección con este formato:

```
https://nombre-de-mi-pc.tail-algo.ts.net
```

La dirección exacta aparece junto al nombre del PC en la lista de dispositivos de Tailscale. Guárdala en los marcadores del navegador para acceder cuando el servidor esté en marcha.


← [Volver al README](./README.md)
