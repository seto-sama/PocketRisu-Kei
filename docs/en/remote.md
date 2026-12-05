<p align="center">
  <strong>English</strong> | <a href="../ko/remote.md">한국어</a> | <a href="../de/remote.md">Deutsch</a> | <a href="../cn/remote.md">简体中文</a> | <a href="../es/remote.md">Español</a> | <a href="../vi/remote.md">Tiếng Việt</a> | <a href="../zh-Hant/remote.md">繁體中文</a>
</p>

# Remote Access Guide

There are two ways to access PocketKei running on your PC from another device (smartphone, tablet, another PC).

- [1. Quick Tunnel](#1-quick-tunnel) — No additional app required. A new URL is generated each time it starts.
- [2. Tailscale](#2-tailscale) — Based on a private network (VPN). Persistent URL.

## 1. Quick Tunnel

A built-in feature of PocketKei that issues a temporary remote access URL.

1. On your PC, open PocketKei, then go to Settings > Remote Access > "Open Remote Access".
2. Scan the displayed QR code with your smartphone camera, or enter the URL directly in another device's browser.

> The URL changes each time you open remote access. For a persistent URL, use [Tailscale](#2-tailscale).


---

## 2. Tailscale

Builds a private network (VPN) accessible only from devices logged in with the same account. The URL persists across server restarts.

### Step 1: Install Tailscale

- PC: [tailscale.com](https://tailscale.com/)
- Smartphone: Search for "Tailscale" in App Store / Google Play

### Step 2: Sign in with the same account

Sign into the Tailscale app with the same account on all devices, including the PC running the server.

### Step 3: Enable HTTPS sharing on the PC

In the terminal on the PC running PocketKei, run once:

```bash
tailscale serve --bg http://localhost:6001
```

### Step 4: Access from another device

Open in a browser using this URL format:

```
https://your-pc-name.tail-something.ts.net
```

Find the exact address from your PC's entry in the Tailscale app's device list. Bookmark it in the browser, and from then on you only need to start the server on the PC to access from any device.


---

← [Back to README](../../README.md)
