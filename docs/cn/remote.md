<p align="center">
  <a href="../en/remote.md">English</a> | <a href="../ko/remote.md">한국어</a> | <a href="../de/remote.md">Deutsch</a> | <strong>简体中文</strong> | <a href="../es/remote.md">Español</a> | <a href="../vi/remote.md">Tiếng Việt</a> | <a href="../zh-Hant/remote.md">繁體中文</a>
</p>

# 远程访问指南

可通过两种方式从其他设备（手机、平板或其他 PC）访问在 PC 上运行的 PocketKei。

- [1. Quick Tunnel](#1-quick-tunnel) — 无需额外应用，每次启动时 URL 都会变化。
- [2. Tailscale](#2-tailscale) — 基于私有网络（VPN），URL 保持不变。

## 1. Quick Tunnel

PocketKei 内置的临时远程访问 URL 功能。

1. 在 PC 上打开 PocketKei，选择 设置 > Remote Access > "Open Remote Access"。
2. 用手机摄像头扫描显示的二维码，或在其他设备的浏览器中直接输入 URL。

> 每次开启远程访问时 URL 都会变化。需要固定 URL 时，请使用 [Tailscale](#2-tailscale)。


---

## 2. Tailscale

通过私有网络（VPN）连接同一账户下的设备。服务器重启后 URL 仍保持不变。

### 步骤 1：安装 Tailscale

- PC：[tailscale.com](https://tailscale.com/)
- 手机：在 App Store / Google Play 搜索 "Tailscale"。

### 步骤 2：使用同一账户登录

在作为服务器的 PC 和所有需要连接的设备上，使用同一账户登录 Tailscale 应用。

### 步骤 3：在 PC 上启用 HTTPS 共享

在运行 PocketKei 的 PC 终端中执行一次：

```bash
tailscale serve --bg http://localhost:6001
```

### 步骤 4：从其他设备访问

在浏览器中打开以下格式的地址：

```
https://我的PC名.tail某某.ts.net
```

可在 Tailscale 应用的设备列表中查看 PC 对应的准确地址。将其加入浏览器书签后，以后只需在 PC 上启动服务器即可访问。


← [返回 README](./README.md)
