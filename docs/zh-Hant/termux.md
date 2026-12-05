<p align="center">
  <a href="../en/termux.md">English</a> | <a href="../ko/termux.md">한국어</a> | <a href="../de/termux.md">Deutsch</a> | <a href="../cn/termux.md">简体中文</a> | <a href="../es/termux.md">Español</a> | <a href="../vi/termux.md">Tiếng Việt</a> | <strong>繁體中文</strong>
</p>

# Termux 安裝指南

> 🌐 此指南由機器翻譯生成。如需獲取最準確的資訊，請參閱 [English](../en/termux.md) 或 [한국어](../ko/termux.md) 版本。

本指南說明如何透過 Termux 在 Android 手機上直接建置並執行 PocketKei。預期的使用方式是在同一支手機的瀏覽器中開啟 `http://localhost:6001`。

- [1. 準備工作](#1-準備工作) — F-Droid 版 Termux 與系統需求
- [2. 安裝與建置](#2-安裝與建置) — 一行命令自動完成
- [3. 執行與連線](#3-執行與連線) — 使用手機瀏覽器
- [4. 保持執行](#4-保持執行) — 螢幕關閉時仍維持伺服器運作
- [5. 更新](#5-更新) — 取得最新版本
- [6. 限制](#6-限制) — Termux 上無法使用的功能


## 系統需求

| 項目         | 最低           | 建議                        |
| ------------ | -------------- | --------------------------- |
| **Android**  | 7.0 (API 24)   | 10 或更新版本               |
| **CPU 架構** | ARM64          | ARM64                       |
| **記憶體**   | 2 GB           | 4 GB 以上                   |
| **可用空間** | 2 GB           | 4 GB 以上（含建置產物）      |

PocketKei 會在手機上直接建置應用程式，因此建置時間取決於手機效能。


---

## 1. 準備工作

本指南使用 F-Droid 或 GitHub Releases 版本的 Termux。不同安裝來源的差異請參閱 [Termux 官方安裝指南](https://github.com/termux/termux-app#installation)。

請從以下任一來源下載 Termux：

- **F-Droid（建議）**：https://f-droid.org/packages/com.termux/
- **GitHub Releases**：https://github.com/termux/termux-app/releases

---

## 2. 安裝與建置

開啟 Termux，然後執行以下命令：

```bash
pkg install -y git && \
  git clone https://github.com/seto-sama/PocketRisu-Kei.git && \
  cd PocketRisu-Kei && \
  bash scripts/termux/build.sh
```

此命令會自動完成：

1. 安裝 `git`
2. 下載 PocketKei 原始碼
3. 安裝建置相依套件（`nodejs-lts`、`python`、`make`、`clang`、`pnpm` 等）
4. `pnpm install` — 安裝 JavaScript 相依套件與選用的原生加速模組
5. `pnpm build` — 打包前端

建置完成後會顯示以下訊息：

```
Build OK. Start the server with:
  node server/server.js

Then open this address in the phone's own browser:
  http://localhost:6001
```


---

## 3. 執行與連線

在完成建置的目錄中啟動伺服器：

```bash
node server/server.js
```

伺服器啟動日誌出現後，在手機瀏覽器（Chrome、Firefox 等）中開啟：

```
http://localhost:6001
```

首次執行時，請開啟伺服器日誌中輸出的一次性連結 `http://localhost:6001/#setup=…` 來設定密碼。

PocketKei 介面出現後即表示完成。瀏覽器會自動將 `localhost` 視為 secure context，因此剪貼簿、`crypto.subtle` 等需要 secure context 的功能都能正常使用。

在終端機按 `Ctrl + C` 停止伺服器。


---

## 4. 保持執行

若要在螢幕關閉或切換至其他應用程式時維持伺服器執行，請啟用 Termux 喚醒鎖：

```bash
termux-wake-lock
```

Termux 通知區域會顯示喚醒鎖狀態；即使手機螢幕關閉，伺服器程序仍會持續執行。

解除方式：`termux-wake-unlock`

> 記憶體不足時 Android 仍可能強制終止 Termux。若要長時間穩定執行，建議在手機的電池最佳化設定中排除 Termux。


---

## 5. 更新

先按 `Ctrl + C` 停止執行中的伺服器，然後執行：

```bash
cd ~/PocketRisu-Kei && \
  git pull --ff-only && \
  GYP_DEFINES="android_ndk_path=''" pnpm install --frozen-lockfile && \
  NODE_OPTIONS="--max-old-space-size=2048" pnpm build
```

每個步驟只有在前一步成功後才會執行。如果 `git pull` 失敗，命令會在安裝相依套件或建置前停止，因此不會重新建置舊原始碼。`pnpm install` 必須明確執行，不會由 `pnpm build` 自動執行。每次更新時都請執行。`GYP_DEFINES` 是建置腳本使用的 Termux 設定，編譯 `msgpackr-extract` 等原生模組時需要。建置完成後，使用 `node server/server.js` 重新啟動伺服器。

### 如果 `git pull` 失敗

檢查本機變更：

```bash
cd ~/PocketRisu-Kei
git status
git diff
git diff --cached
```

若要保留尚未提交的變更，請先提交，或在執行上述更新命令前使用 `git stash push` 暫存。若使用 stash，更新後以 `git stash pop` 還原並檢查衝突。如果出現 `Not possible to fast-forward`，請先解決本機分支的分歧；stash 無法解決不同的提交歷史。


---

## 6. 限制

**Quick Tunnel 目前不支援 Termux。**

PocketKei 介面會自動偵測 Termux 環境，在此選單顯示警告並隱藏啟動按鈕。


---

← [返回 README](./README.md)
