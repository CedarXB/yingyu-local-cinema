# 更新日志（Changelog）

本项目遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/) 规范，并采用 [语义化版本（Semantic Versioning）](https://semver.org/lang/zh-CN/) 记录每个版本的变更内容。

## [Unreleased]

- 暂无未发布变更。

## [0.1.1] - 2026-11-29

### 新增（Added）
- **Windows 原生无黑框启动器**：新增 `启动播放器.exe`（源码 `scripts/YingyuLauncher.cs`、图标与构建脚本 `scripts/build-launcher.ps1` / `scripts/yingyu.ico`），启动时不再弹出黑色命令行窗口，内嵌多尺寸应用图标方便直接创建桌面快捷方式，并提供友好的中文错误提示弹窗；同时保留 `启动播放器.bat` 与 `停止播放器.bat`。
- **更新日志**：新增 [`CHANGELOG.md`](CHANGELOG.md)，记录各版本变更内容。

### 变更（Changed）
- **发布打包与文档**：更新 `scripts/package-release.ps1`、`scripts/portable-readme.txt` 与 [`README.md`](README.md)，将 `启动播放器.exe` 纳入 Windows 便携发行包并补充快捷方式与更新日志说明。

## [0.1.0] - 2026-11-29

首个对外发布版本（由开发期内部包 `0.4.2` 统一规范版本号后归档发布）。

### 新增（Added）
- **完整本地影视库与剧场界面**：支持零数据库本地目录递归直扫、单影片目录折叠、多版本归组、电影系列按发行年份排序、剧集按季整理与共用季海报（`poster.jpg`），以及全局搜索（`/`）、`最近观看` 续播和 `文件夹` 原生目录视图。
- **原画直放与 HLS 转封装管线**：内置 Windows x64 `runtime/ffmpeg.exe` 与 `runtime/ffprobe.exe`，支持 MP4 Range 原画直放、MKV/TS 及特殊音轨的无损视频流拷贝（`copy`）转封装、手机端 H.264 兼容转码与 HDR → BT.709 色调映射。
- **独立字幕与播控体验**：支持外挂 `.srt`/`.ass` 与内封文本/PGS 图像字幕独立渲染、`0.5×`～`5.0×` 倍速控制、全屏时钟及全屏滚轮调音量。
- **局域网手机访问与 Android TV 客户端源码**：提供局域网扫码访问、`tv/` 目录原生 Android TV 客户端源码（UDP `9526` 自动发现）以及 Windows 便携版打包脚本 `scripts/package-release.ps1`。
