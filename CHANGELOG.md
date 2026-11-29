# 更新日志（Changelog）

本项目遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/) 规范，并采用 [语义化版本（Semantic Versioning）](https://semver.org/lang/zh-CN/) 记录每个版本的变更内容。

## [Unreleased]

- 暂无未发布变更。

## [0.1.1] - 2026-11-29

### 新增（Added）
- **Windows 原生无黑框启动器**：新增 `启动播放器.exe`（源码 `scripts/YingyuLauncher.cs`、图标与构建脚本 `scripts/build-launcher.ps1` / `scripts/yingyu.ico`），启动时不再弹出黑色命令行窗口，内嵌多尺寸应用图标方便直接创建桌面快捷方式，并提供友好的中文错误提示弹窗；同时保留 `启动播放器.bat` 与 `停止播放器.bat`。
- **更新日志**：新增 [`CHANGELOG.md`](CHANGELOG.md)，记录各版本变更内容。

### 变更（Changed）
- **界面架构与视觉体验升级**：重构品牌标识（中文`映屿 · 私人影院`）与极简侧边栏/顶栏（去除冗余状态框、英文口号、右上角头像、手动刷新按钮与技术白皮书式设置文案）；移除“全部系列”悬浮弹窗，将原网格/列表二连切换升级为包含平铺图标（“所有视频按年份倒序”）的三联分段控制按钮；剧集单集卡片保留大号居中“第 X 集”与底部进度高亮标识并在平铺/横幅视图自动补全剧集与季名，优化播放页一屏信息密度、元信息展示及移动端布局。
- **可控首页横幅与宽屏背景图**：桌面 Web 端首页横幅改为宽屏影院级高度比例，支持自动识别并缓存 `backdrop`/`background`/`fanart`/`banner`/`thumb` 横向剧照缩略图（`1280px`）；在“影院设置”中新增默认关闭且严格互斥的两项横幅开关——“精选推荐横幅”（多片轮播）与“上次播放横幅”（固定展示最近一次观看的视频、不轮换）。
- **海报与图片缓存优化**：为 `/api/artwork/` 增加文件版本指纹、`ETag`/`304` 协商缓存与浏览器强缓存，无论是否开启观看记录缓存都会自动在 `cache/artwork/` 生成轻量缩略图缓存（不改原盘文件），主动点击“清理缓存”时仅清理对应源图片或视频已不存在的失效缩略图；前端同步优先加载首屏海报。
- **Windows 路径大小写兼容**：修复 `server/launch.mjs` 与 `server/stop.mjs` 在 Windows 盘符大小写不一致时无法复用或关闭运行中实例的问题。
- **发布打包与文档**：更新 `scripts/package-release.ps1`、`scripts/portable-readme.txt` 与 [`README.md`](README.md)，将 `启动播放器.exe` 纳入 Windows 便携发行包并补充快捷方式与更新日志说明。

## [0.1.0] - 2026-11-29

### 新增（Added）
- **完整本地影视库与剧场界面**：支持零数据库本地目录递归直扫、单影片目录折叠、多版本归组、电影系列按发行年份排序、剧集按季整理与共用季海报（`poster.jpg`），以及全局搜索（`/`）、`最近观看` 续播和 `文件夹` 原生目录视图。
- **原画直放与 HLS 转封装管线**：内置 Windows x64 `runtime/ffmpeg.exe` 与 `runtime/ffprobe.exe`，支持 MP4 Range 原画直放、MKV/TS 及特殊音轨的无损视频流拷贝（`copy`）转封装、手机端 H.264 兼容转码与 HDR → BT.709 色调映射。
- **独立字幕与播控体验**：支持外挂 `.srt`/`.ass` 与内封文本/PGS 图像字幕独立渲染、`0.5×`～`5.0×` 倍速控制、全屏时钟及全屏滚轮调音量。
- **局域网手机访问与 Android TV 客户端源码**：提供局域网扫码访问、`tv/` 目录原生 Android TV 客户端源码（UDP `9526` 自动发现）以及 Windows 便携版打包脚本 `scripts/package-release.ps1`。
