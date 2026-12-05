<p align="center">
  <img src="../../assets/pocketrisu-banner.svg" alt="PocketRisu Kei" width="900" />
</p>

<h1 align="center">PocketRisu Kei</h1>

<p align="center">
  Ein selbstgehostetes KI-Rollenspiel-Chat-Frontend auf Basis von PocketRisu, erweitert um zusätzliche Funktionen und Verbesserungen der Benutzerfreundlichkeit
</p>

<p align="center">
  <a href="../../README.md">English</a> | <a href="../ko/README.md">한국어</a> | <strong>Deutsch</strong> | <a href="../cn/README.md">简体中文</a> | <a href="../es/README.md">Español</a> | <a href="../vi/README.md">Tiếng Việt</a> | <a href="../zh-Hant/README.md">繁體中文</a>
</p>

> [!NOTE]
> Diese README wurde maschinell übersetzt. Die genauesten Informationen finden Sie in der [englischen](../../README.md) oder [koreanischen](../ko/README.md) Version.

> [!CAUTION]
> **Dieses Projekt ist ein Nightly-Build.** Funktionen und Datenstrukturen können sich ohne Vorankündigung ändern und einzelne Funktionen möglicherweise nicht korrekt arbeiten. Erstellen Sie vor jedem Update unbedingt ein Backup.

PocketRisu Kei ist eine persönliche Modifikation auf Basis von [PocketRisu](https://github.com/PocketRisu/PocketRisu) `v1.8.1` / `63832a13`. Es ist weder als stabile Veröffentlichung noch mit offiziellem Support vorgesehen.

Projektlinks: [Repository](https://github.com/seto-sama/PocketRisu-Kei) · [Veröffentlichungen](https://github.com/seto-sama/PocketRisu-Kei/releases) · [Issues](https://github.com/seto-sama/PocketRisu-Kei/issues)

## Hauptfunktionen

- Unterstützung für Listen und Filter von `models.dev` sowie für Plugin-Modelle in Modell-Presets.
- Presets und Module mit Tags organisiert. Ein Eintrag kann mehrere Tags haben.
- Module lassen sich nach Persona aktivieren; HypaMemory-Einstellungen können mit Prompt-Presets verknüpft werden.
- Die Antwortgenerierung mit regulären Modell-Presets läuft auf dem Server und wird nach einer Verbindungsunterbrechung fortgesetzt.
- Option zum Erkennen und Stoppen wiederholter Streaming-Ausgaben.
- Nachrichtenauswahl und manuelle Zusammenfassungen in HypaMemory sowie Suche und Bearbeitung gespeicherter Erinnerungen.
- Bildgenerierungsdialog mit NAI V5, ComfyUI, Tag-Autovervollständigung, Stil- und Referenzbild-Presets sowie Prompts und Positionen pro Charakter.
- Presets für Illustrationsmodule und SD Studio lassen sich laden; erzeugte Bilder können als Charakter-Assets registriert werden. Emotionsbilder werden in Assets umgewandelt.
- Dialog zur Eingabeübersetzung und Verwaltung des Übersetzungscaches. Bereiche mit `translate="no"` lassen sich von der Übersetzung ausschließen, damit der Cache wiederverwendet werden kann.
- Server Drive zum Speichern, Vorschauen und Herunterladen von Dateien sowie zum Importieren von Charakteren, Modulen und Presets über mehrere Geräte hinweg.
- Privacy Guard blendet ausgewählte Charakter- und Chat-Ordner, zugehörige Inlays und den privaten Ordner in Server Drive aus.
- KeiBoard als interne Zwischenablage mit Kopierverlauf und angehefteten Einträgen.
- CBS-Popup-Editor mit verschachtelten Hervorhebungen, Autovervollständigung, Suchen und Ersetzen sowie überarbeiteten Steuerelementen für Regex-Bearbeitung und Aktivierung.
- Details zur Prompt-Quelle in Anfragevorschauen und Prüfung aktiver Lorebooks über die Seitenleiste.
- Charakterlisten und Einstellungsbildschirme mit Optionen zum Ein- und Ausblenden und Sortieren der Seitenleistenelemente sowie zum Sortieren der Einstellungsmenüs.
- Lesezeichen zwischen Charakteren und Chats, Änderung von Nachrichtensprechern und Anzeige der Einführung.
- Verbesserte Teilbearbeitung von Nachrichten und Scrollverarbeitung; beim Umschalten von Übersetzungen und Bearbeiten von Antworten bleibt die Scrollposition besser erhalten.
- Globales CSS, benutzerdefinierte Schriftarten auf dem Server und Bearbeitung von Farbpaletten.
- Einstellungen zum Aktivieren einzelner Tastenkürzel sowie konfigurierbare Mehrfingertipps und Schüttelgesten auf Mobilgeräten.
- Einige Löschungen und Einstellungsänderungen lassen sich rückgängig machen.
- Auswahlmöglichkeiten bei Speicherkonflikten zwischen Geräten, Snapshots, automatische Backups und Wiederherstellung fehlender Assets.
- Speicherstruktur, Serververarbeitung und gemeinsame UI-Komponenten überarbeitet; nicht verwendete Funktionen wie Legacy-Modelle und Playground entfernt.
- Weitere Funktionen finden Sie bei [PocketRisu](https://github.com/PocketRisu/PocketRisu).

## Dokumentation

- [Installationsanleitung](./install.md)
- [RisuAI-Migrationsleitfaden](./migration.md)
- [Fernzugriffsleitfaden](./remote.md)
- [Android-Termux-Installationsanleitung](./termux.md)

## RisuAI-Kompatibilität

PocketRisu Kei bleibt mit dem RisuAI-Ökosystem kompatibel. Vorhandene RisuAI-Daten, Charakterkarten, Module, Lorebooks, Presets und Backup-Dateien können importiert oder exportiert werden. Details finden Sie im [Migrationsleitfaden](./migration.md).

## Lizenz

[GPL-3.0](../../LICENSE)
