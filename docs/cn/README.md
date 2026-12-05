<p align="center">
  <img src="../../assets/pocketrisu-banner.svg" alt="PocketRisu Kei" width="900" />
</p>

<h1 align="center">PocketRisu Kei</h1>

<p align="center">
  基于 PocketRisu，并扩展了功能与易用性的自托管 AI 角色扮演聊天前端
</p>

<p align="center">
  <a href="../../README.md">English</a> | <a href="../ko/README.md">한국어</a> | <a href="../de/README.md">Deutsch</a> | <strong>简体中文</strong> | <a href="../es/README.md">Español</a> | <a href="../vi/README.md">Tiếng Việt</a> | <a href="../zh-Hant/README.md">繁體中文</a>
</p>

> [!NOTE]
> 此 README 由机器翻译生成。如需最准确的信息，请参阅[英文](../../README.md)或[韩文](../ko/README.md)版本。

> [!CAUTION]
> **本项目为 nightly 构建。** 功能和数据结构可能会在没有预告的情况下发生变化，部分功能也可能无法正常工作。更新前请务必创建备份。

PocketRisu Kei 是基于 [PocketRisu](https://github.com/PocketRisu/PocketRisu) `v1.8.1` / `63832a13` 开始的个人修改版。本项目不以稳定版本或官方支持为目标。

项目链接：[代码仓库](https://github.com/seto-sama/PocketRisu-Kei) · [发布版本](https://github.com/seto-sama/PocketRisu-Kei/releases) · [问题反馈](https://github.com/seto-sama/PocketRisu-Kei/issues)

## 主要功能

- 支持使用 `models.dev` 模型列表与筛选，并在模型预设中使用插件模型。
- 预设和模块使用标签分类，每个项目可设置多个标签。
- 支持按 Persona 启用模块，并将 HypaMemory 设置关联到提示词预设。
- 普通模型预设的回复在服务器上生成，断开连接后也会继续。
- 支持检测并停止流式输出中的重复内容。
- 支持在 HypaMemory 中选择消息并手动生成摘要，以及搜索和编辑已保存的记忆。
- 图片生成弹窗支持 NAI V5、ComfyUI、标签自动补全、画风与参考图预设，以及角色专属提示词和位置。
- 支持导入插画模块用预设与 SD Studio 预设，并将生成的图片登记为角色资源；导入的情绪图会转换为资源。
- 提供输入翻译弹窗和翻译缓存管理。将 `translate="no"` 区域排除在翻译外，可重复使用缓存。
- Server Drive 支持存储、预览和下载文件，并在设备间导入角色、模块和预设。
- Privacy Guard 可隐藏选定的角色与聊天文件夹、相关 inlays，以及 Server Drive 中的私密文件夹。
- KeiBoard 是内部剪贴板，支持查看复制记录和固定条目。
- CBS 弹窗编辑器支持嵌套高亮、自动补全和查找替换，并调整了正则表达式的编辑与启用控件。
- 支持在请求预览中查看提示词来源详情，并从侧边栏检查当前启用的世界书。
- 重整角色列表和设置界面，可配置侧边栏项目的显示与顺序，以及设置菜单顺序。
- 支持跨角色和聊天的书签、消息角色更改及引导页面显示。
- 改进消息局部编辑和滚动处理，在切换翻译或编辑回复时更好地保留滚动位置。
- 支持全局 CSS、服务器托管的自定义字体和调色盘编辑。
- 支持单独启用快捷键，并配置移动端多指点击和摇晃手势。
- 部分删除操作和设置修改可以撤销。
- 提供多设备存档冲突处理选项、快照、自动备份和缺失资源恢复。
- 整理存储结构、服务器处理和共享 UI 代码，并移除旧版模型和 playground 等未使用功能。
- 其他功能请参阅 [PocketRisu](https://github.com/PocketRisu/PocketRisu)。

## 文档

- [安装指南](./install.md)
- [RisuAI 迁移指南](./migration.md)
- [远程访问指南](./remote.md)
- [Android Termux 安装指南](./termux.md)

## RisuAI 兼容性

PocketRisu Kei 保持与 RisuAI 生态系统的兼容性。可以导入或导出现有的 RisuAI 数据、角色卡、模块、世界书、预设和备份文件。详情请参阅[迁移指南](./migration.md)。

## 许可证

[GPL-3.0](../../LICENSE)
