<p align="center">
  <img src="../../assets/pocketrisu-banner.svg" alt="PocketRisu Kei" width="900" />
</p>

<h1 align="center">PocketRisu Kei</h1>

<p align="center">
  基於 PocketRisu，並擴充功能與易用性的自架 AI 角色扮演聊天前端
</p>

<p align="center">
  <a href="../../README.md">English</a> | <a href="../ko/README.md">한국어</a> | <a href="../de/README.md">Deutsch</a> | <a href="../cn/README.md">简体中文</a> | <a href="../es/README.md">Español</a> | <a href="../vi/README.md">Tiếng Việt</a> | <strong>繁體中文</strong>
</p>

> [!NOTE]
> 此 README 由機器翻譯產生。如需最準確的資訊，請參閱[英文](../../README.md)或[韓文](../ko/README.md)版本。

> [!CAUTION]
> **本專案為 nightly 建置。** 功能與資料結構可能在沒有預告的情況下變更，部分功能也可能無法正常運作。更新前請務必建立備份。

PocketRisu Kei 是基於 [PocketRisu](https://github.com/PocketRisu/PocketRisu) `v1.8.1` / `63832a13` 開始的個人修改版。本專案不以穩定版本或官方支援為目標。

專案連結：[程式碼儲存庫](https://github.com/seto-sama/PocketRisu-Kei) · [發行版本](https://github.com/seto-sama/PocketRisu-Kei/releases) · [問題回報](https://github.com/seto-sama/PocketRisu-Kei/issues)

## 主要功能

- 支援 `models.dev` 清單與篩選，並可在模型預設中登錄外掛模型。
- 以標籤分類預設與模組；每個項目可設定多個標籤。
- 可依 persona 啟用模組，並將提示詞預設與 HypaMemory 設定連動。
- 使用一般模型預設生成的回覆會交由伺服器處理，即使連線中斷仍可繼續生成。
- 可偵測並停止串流回覆中的重複內容。
- 在 HypaMemory 中選取訊息並手動摘要，也可搜尋及編輯已儲存的記憶。
- 專用圖片生成視窗支援 NAI V5、ComfyUI、標籤自動完成、畫風與參考圖片預設，以及各角色的提示詞與位置。
- 匯入插畫模組用預設與 SD Studio 預設，將生成圖片登錄為角色資源，並將情緒圖片轉為資源。
- 輸入翻譯視窗與翻譯快取管理；排除 `translate="no"` 區域以重用快取。
- Server Drive 可儲存、預覽和下載檔案，也可在裝置間匯入角色、模組與預設。
- Privacy Guard 可隱藏選定的角色與聊天資料夾、相關 inlay，以及 Server Drive 中的私人資料夾。
- KeiBoard 內建剪貼簿，保留複製記錄並支援釘選項目。
- CBS 彈出式編輯器支援巢狀醒目提示、自動完成與尋找取代，並整理 regex 編輯與啟用介面。
- 在請求預覽中顯示提示詞來源，並可從側邊欄檢視目前啟用的世界書。
- 改進角色列表與設定畫面，可調整側邊欄項目的顯示與順序，以及設定選單順序。
- 支援在角色與聊天間使用書籤、變更訊息角色及顯示初始引導。
- 改進訊息局部編輯與捲動處理，切換翻譯或編輯回覆時更能保留捲動位置。
- 全域 CSS、儲存在伺服器上的自訂字型與調色盤編輯。
- 可個別啟用快速鍵，並設定行動裝置多指觸控與搖晃手勢。
- 可復原部分刪除操作與設定變更。
- 多裝置儲存衝突時提供選擇介面，並支援快照、自動備份與缺少資源復原。
- 整理儲存結構、伺服器處理與共用 UI 程式碼，移除舊版模型、playground 等未使用功能。
- 其他功能請參閱 [PocketRisu](https://github.com/PocketRisu/PocketRisu)。

## 文件

- [安裝指南](./install.md)
- [RisuAI 遷移指南](./migration.md)
- [遠端存取指南](./remote.md)
- [Android Termux 安裝指南](./termux.md)

## RisuAI 相容性

PocketRisu Kei 維持與 RisuAI 生態系統的相容性。可以匯入或匯出既有的 RisuAI 資料、角色卡、模組、世界書、預設與備份檔案。詳情請參閱[遷移指南](./migration.md)。

## 授權條款

[GPL-3.0](../../LICENSE)
