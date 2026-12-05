<p align="center">
  <a href="../en/remote.md">English</a> | <a href="../ko/remote.md">한국어</a> | <strong>Deutsch</strong> | <a href="../cn/remote.md">简体中文</a> | <a href="../es/remote.md">Español</a> | <a href="../vi/remote.md">Tiếng Việt</a> | <a href="../zh-Hant/remote.md">繁體中文</a>
</p>

# Fernzugriff-Leitfaden

PocketKei auf einem PC kann auf zwei Arten von anderen Geräten (Smartphone, Tablet oder anderem PC) erreicht werden.

- [1. Quick Tunnel](#1-quick-tunnel) — keine zusätzliche App erforderlich. Die URL ändert sich bei jedem Start.
- [2. Tailscale](#2-tailscale) — privates Netzwerk (VPN). Die URL bleibt gleich.

## 1. Quick Tunnel

In PocketKei integrierte Funktion, die eine temporäre Fernzugriffs-URL bereitstellt.

1. Öffnen Sie PocketKei auf dem PC und wählen Sie Einstellungen > Remote Access > "Open Remote Access".
2. Scannen Sie den angezeigten QR-Code mit der Smartphone-Kamera oder geben Sie die URL im Browser eines anderen Geräts ein.

> Bei jedem Öffnen des Fernzugriffs wird eine neue URL erstellt. Für eine feste URL verwenden Sie [Tailscale](#2-tailscale).


---

## 2. Tailscale

Ein privates Netzwerk (VPN), in dem nur Geräte desselben Kontos aufeinander zugreifen können. Die URL bleibt auch nach einem Neustart des Servers gleich.

### Schritt 1: Tailscale installieren

- PC: [tailscale.com](https://tailscale.com/)
- Smartphone: Suchen Sie im App Store oder bei Google Play nach "Tailscale".

### Schritt 2: Mit demselben Konto anmelden

Melden Sie sich in der Tailscale-App auf dem Server-PC und allen Geräten, die darauf zugreifen sollen, mit demselben Konto an.

### Schritt 3: HTTPS-Freigabe auf dem PC aktivieren

Führen Sie diesen Befehl einmal im Terminal des PCs aus, auf dem PocketKei läuft:

```bash
tailscale serve --bg http://localhost:6001
```

### Schritt 4: Von einem anderen Gerät verbinden

Öffnen Sie im Browser die Adresse in diesem Format:

```
https://ihr-pc-name.tail-irgendetwas.ts.net
```

Die genaue Adresse finden Sie in der Tailscale-Geräteliste beim Namen des PCs. Speichern Sie sie als Lesezeichen, um künftig direkt darauf zuzugreifen, sobald der Server auf dem PC läuft.


← [Zurück zur README](./README.md)
