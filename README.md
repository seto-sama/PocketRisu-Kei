<p align="center">
  <img src="assets/pocketrisu-banner.svg" alt="PocketRisu Kei" width="900" />
</p>

<h1 align="center">PocketRisu Kei</h1>

<p align="center">
  A self-hosted AI roleplay chat frontend based on PocketRisu, extended with additional features and usability improvements
</p>

<p align="center">
  <strong>English</strong> | <a href="docs/ko/README.md">한국어</a> | <a href="docs/de/README.md">Deutsch</a> | <a href="docs/cn/README.md">简体中文</a> | <a href="docs/es/README.md">Español</a> | <a href="docs/vi/README.md">Tiếng Việt</a> | <a href="docs/zh-Hant/README.md">繁體中文</a>
</p>

> [!CAUTION]
> **This project is a nightly build.** Features and data structures may change without notice, and some functionality may not work correctly. Always create a backup before updating.

PocketRisu Kei is a personal modification based on [PocketRisu](https://github.com/PocketRisu/PocketRisu) `v1.8.1` / `63832a13`. It is not intended to be a stable release or to provide official support.

Project links: [Repository](https://github.com/seto-sama/PocketRisu-Kei) · [Releases](https://github.com/seto-sama/PocketRisu-Kei/releases) · [Issues](https://github.com/seto-sama/PocketRisu-Kei/issues)

## Key features

- `models.dev` listings and filters, and support for plugin models in model presets.
- Tags for organizing presets and modules, with multiple tags per item.
- Persona-based module activation and HypaMemory settings linked to prompt presets.
- Server-side generation for regular model presets, continuing after disconnection.
- Repetition detection and a stop option for streaming responses.
- Message selection, manual summarization, and saved memory search and editing in HypaMemory.
- Dedicated image generation dialog with NAI V5, ComfyUI, tag autocomplete, style and reference image presets, and per-character prompts and positions.
- Preset imports for illustration modules and SD Studio, generated image registration as character assets, and emotion image conversion to assets.
- Input translation dialog and translation cache management. Excluding `translate="no"` regions allows cache reuse.
- Server Drive for storing, previewing and downloading files and importing characters, modules and presets across devices.
- Privacy Guard to hide selected character and chat folders, their inlays, and the private folder in Server Drive.
- KeiBoard internal clipboard with copy history and pinned entries.
- CBS popup editor with nested highlighting, autocomplete and find-and-replace, plus updated regex editing and activation controls.
- Prompt-source details in request previews and active lorebook inspection from the sidebar.
- Reworked character lists and settings screens, with configurable sidebar visibility and ordering and settings menu ordering.
- Bookmarks across characters and chats, message role changes, and onboarding support.
- Partial message editing and scroll handling updates to better preserve the scroll position when switching translations or editing replies.
- Global CSS, server-hosted custom fonts and palette editing.
- Individual shortcut activation settings and configurable multi-finger tap and shake gestures on mobile.
- Undo for some deletions and settings edits.
- Save conflict choices across devices, snapshots, automatic backups and missing asset recovery.
- Reorganized storage, server processing and shared UI code, with unused features such as legacy models and the playground removed.
- For other features, see [PocketRisu](https://github.com/PocketRisu/PocketRisu).

## Documentation

- [Installation guide](docs/en/install.md)
- [RisuAI migration guide](docs/en/migration.md)
- [Remote access guide](docs/en/remote.md)
- [Android Termux installation guide](docs/en/termux.md)

## RisuAI compatibility

PocketRisu Kei maintains compatibility with the RisuAI ecosystem. Existing RisuAI data, character cards, modules, lorebooks, presets, and backup files can be imported or exported. See the [migration guide](docs/en/migration.md) for details.

## License

[GPL-3.0](LICENSE)

Third-party asset license texts are collected in [public/licenses/THIRD_PARTY_NOTICES.txt](public/licenses/THIRD_PARTY_NOTICES.txt).
