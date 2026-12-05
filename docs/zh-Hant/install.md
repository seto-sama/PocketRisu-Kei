<p align="center">
  <a href="../en/install.md">English</a> | <a href="../ko/install.md">한국어</a> | <a href="../de/install.md">Deutsch</a> | <a href="../cn/install.md">简体中文</a> | <a href="../es/install.md">Español</a> | <a href="../vi/install.md">Tiếng Việt</a> | <strong>繁體中文</strong>
</p>

# 安裝指南

> 🌐 此指南由機器翻譯生成。如需獲取最準確的資訊，請參閱 [English](../en/install.md) 或 [한국어](../ko/install.md) 版本。

PocketKei 有兩種安裝方式。

- [1. Docker](#1-docker) — 容器環境。
- [2. Git Clone](#2-git-clone) — 下載原始碼並自行建置。


## 系統需求

| 項目         | 最低                   | 建議                              |
| ------------ | ---------------------- | --------------------------------- |
| **CPU**      | 1 核                   | 2 核以上                          |
| **記憶體**   | 1 GB（僅執行）         | 4 GB 以上（含建置）               |
| **磁碟**     | 1 GB                   | 2 GB 以上                         |
| **Node.js**  | 24.22.1+ (24.x) / 26.12.1+ (26.x) |（Docker 不需要）             |

Docker 不需要建置步驟，可在 1 GB 記憶體下執行。直接建置（Git Clone）會在建置期間使用較多記憶體，建議至少 4 GB。


---

## 1. Docker

在已安裝 Docker 或 Docker Desktop 的系統上執行。

### 安裝 Docker

- **Windows / macOS**：下載並安裝 [Docker Desktop](https://www.docker.com/products/docker-desktop/)。
- **Linux**：
  ```bash
  curl -fsSL https://get.docker.com | sh
  ```

### 執行

```bash
curl -L https://raw.githubusercontent.com/seto-sama/PocketRisu-Kei/main/docker-compose.yml -o docker-compose.yml
docker compose up -d
```

在瀏覽器中開啟 `http://localhost:6001`。

首次執行時伺服器尚未設定密碼。請開啟 `docker compose logs` 中輸出的一次性連結 `http://localhost:6001/#setup=…`，然後設定密碼。

### 更新

```bash
docker compose pull && docker compose up -d
```

### 資料位置

對話、角色等所有資料都儲存在 Docker volume `pocketrisu-kei_save`。更新後資料仍會保留。


---

## 2. Git Clone

下載原始碼並自行建置。

需要 Node.js 24.x（24.22.1 或以上）或 26.x（26.12.1 或以上）：

```bash
node --version
# v24.22.1 或以上（24.x）或 v26.12.1 或以上（26.x）
```

若尚未安裝 Node.js，請從 [Node.js 官方網站](https://nodejs.org/)安裝。

```bash
git clone https://github.com/seto-sama/PocketRisu-Kei.git
cd PocketRisu-Kei
pnpm install
pnpm build
pnpm runserver
```

在瀏覽器中開啟 `http://localhost:6001`。

首次執行時伺服器尚未設定密碼。請開啟伺服器日誌中輸出的一次性連結 `http://localhost:6001/#setup=…`，然後設定密碼。

### 更新

```bash
git pull
pnpm install
pnpm build
# 重啟伺服器
pnpm runserver
```

### 偵錯日誌

執行 `pnpm debug` 取代 `pnpm runserver`，即可開啟伺服器診斷、瀏覽器偵錯日誌和聊天儲存詳細診斷。重新啟動伺服器後，請重新整理瀏覽器。在瀏覽器開發者工具中將 Console 層級設為 **Verbose**，即可查看日誌。偵錯訊息不會儲存在系統日誌資料庫中。

使用 `pnpm dev` 啟動開發模式；若也要查看偵錯日誌，請執行 `pnpm debug dev`。單獨使用開發模式不會啟用偵錯日誌。

這些偵錯指令會設定 Node 的 `NODE_DEBUG=pocketrisu`。也可不重新建置，直接使用 `NODE_DEBUG=pocketrisu pnpm runserver` 為已建置的應用程式啟用日誌。

開發面板需另外啟用。在瀏覽器 console 執行：

```js
localStorage.setItem('risu-dev-panel', '1')
location.reload()
```

### 本機字型

儲存庫不包含字型檔案。若要加入有使用權的字型：

1. 將 `.woff2`、`.woff`、`.ttf` 或 `.otf` 檔案放入 `public/assets/fonts/`。
2. 再次執行 `pnpm build`。
3. 在字型設定中選擇 **Custom**，再從建議清單選擇偵測到的 family。若是 Weight variable 字型，請在名稱後加上 weight 數字，例如 `SUIT Variable 700`。

Weight variable 字型會使用原始 family 名稱和檔案所含的 weight 範圍，因此也能使用 `SUIT Variable 475` 這類中間值。Static 字型則選擇含有 `Regular`、`Thin` 等後綴的原始 family 名稱。`public/assets/fonts/` 下的字型檔案會被 Git 忽略，只會留在該建置環境中。


---

← [返回 README](./README.md)
