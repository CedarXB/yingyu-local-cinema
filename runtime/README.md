# 媒体运行工具

本目录用于保存本地媒体处理工具，原视频始终留在用户配置的根目录。

- `ffmpeg.exe`：`eugeneware/ffmpeg-static` 的 `b6.1.1` 发布资源 `ffmpeg-win32-x64.gz`。下载后按发布资源提供的 SHA-256 摘要校验，再解压至本目录。
- `ffprobe.exe`：npm `@ffprobe-installer/win32-x64@5.1.0` 的 Windows 二进制；工具报告版本为 `2023-02-13-git-2296078397-essentials_build-www.gyan.dev`。
- 工具发行包与实际构建参数决定许可证；此处保留 GPLv3 许可文本。对外重新分发时需同时遵守 FFmpeg 及构建所含依赖的许可要求。

校验记录：压缩资源 SHA-256 为 `8883a3dffbd0a16cf4ef95206ea05283f78908dbfb118f73c83f4951dcc06d77`（与发布资源摘要一致）；解压后的 `ffmpeg.exe` 为 `04e1307997530f9cf2fe35cba2ca7e8875ca91da02f89d6c7243df819c94ad00`。两者分别针对压缩包和可执行文件。

来源与源码：

- https://github.com/eugeneware/ffmpeg-static/releases/tag/b6.1.1
- https://github.com/ffprobe-installer/ffprobe-installer
- https://ffmpeg.org/download.html
- https://ffmpeg.org/releases/ffmpeg-6.1.1.tar.xz
- https://www.gyan.dev/ffmpeg/builds/

程序优先使用本目录内的工具，也支持 `FFMPEG_PATH`、`FFPROBE_PATH` 或对应 npm 运行包。源码运行需准备 Node.js 22 或以上；Windows x64 便携包已附带 `node.exe`，对应许可证和第三方声明保留在包内的 `NODE-LICENSE.txt`。启动与停止入口优先使用此便携环境。

便携包中的 Node.js 为本机已有的 Windows x64 v22.20.0；许可及完整第三方声明取自该版本官方源码：https://github.com/nodejs/node/blob/v22.20.0/LICENSE 。各可执行文件的 SHA-256 记录在便携包 `release-manifest.json` 中。
