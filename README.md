# 映屿 · 本地私人影院（Yingyu Local Cinema）

面向桌面浏览器、手机浏览器与 Android TV 的开源局域网本地视频播放器。视频文件始终保留在电脑原目录，不上传、不依赖外部数据库，通过本地 Node.js 服务完成目录索引、原画直放与按需 HLS 兼容转封装。

## 功能特性

- **零数据库目录直扫**：自动递归扫描本地视频目录，支持单影片目录自动折叠、多版本片源归组、系列合集与剧集按季整理。
- **海报与元数据识别**：自动读取本地 `poster.jpg` / `folder.jpg` / `<片名>-poster.*` 与 `.nfo`（`<title>` / `<year>`）；剧季支持同目录下单张 `poster.jpg` 共用给整季所有单集。
- **剧场式书架与追剧进度**：
  - 首页按系列与剧集横向展示，同一电影系列自动按发行年份从早到晚排序；
  - 剧季卡片支持直接展示 `已看完` 或当前季已看集数进度，进入单季列表后在剧集海报上方以大号字清晰标注集数；
  - 支持全局搜索（`/` 快捷键）、`最近观看` 历史续播与原生目录树 `文件夹` 浏览模式。
- **原画优先与全格式兼容**：
  - 浏览器原生兼容格式（如 MP4 H.264/AAC）直接走 HTTP Range 原码直放；
  - MKV、TS 或浏览器不支持的音轨（TrueHD、DTS-HD、AC3 等）自动由 `FFmpeg` 无损复制视频流（`copy`）并重编码 AAC 音轨为 HLS 分片流；
  - 遇到手机浏览器或特殊编码无法原画播放时，支持一键切换 H.264 兼容转码流，HDR 片源自动完成 BT.709 色调映射。
- **完整字幕与播控体验**：
  - 支持同目录外挂 `.srt` / `.ass` 与内封文本/PGS 图像字幕独立渲染（无字幕轨道时自动隐藏字幕按钮）；
  - 支持 `0.5×`～`5.0×` 共 12 档倍速播放、全屏时钟显示、全屏鼠标滚轮调节音量，以及桌面/手机端响应式极光玻璃界面。
- **局域网与 Android TV**：
  - 内置手机局域网访问地址与扫码弹窗；
  - `tv/` 目录包含原生 Android TV 客户端源码（支持 UDP `9526` 局域网自动发现服务）。

## 快速开始

### 运行环境要求

- **Windows x64**：本仓库已在 `runtime/` 内置 **`ffmpeg.exe`** 与 **`ffprobe.exe`**，且前端静态依赖（`hls.js`、`qrcode.mjs`）均已离线打包在 `public/vendor/` 中，克隆仓库后仅需系统已安装 **Node.js 22 及以上版本**，**无需执行 `npm install`** 即可直接启动。
- 仅运行测试、代码格式化或从源码重新获取媒体工具时可使用 `npm`。

### 克隆并启动

```powershell
git clone https://github.com/CedarXB/yingyu-local-cinema.git
cd yingyu-local-cinema
```

1. **启动服务**：双击根目录的 `启动播放器.exe`（无黑框且带应用图标，可直接右键创建桌面快捷方式；也保留了 `启动播放器.bat` 或 `npm start` 作为备用），服务就绪后自动打开浏览器 `http://localhost:9527`（默认端口 `9527`）。
2. **设置片库目录**：点击右上角“影院设置”，填入电脑上的本地视频目录（如 `D:\Movies`），保存后即开始扫描。
3. **局域网手机观看**：确保手机与电脑处于同一局域网，点击顶部“手机访问”扫码或在手机浏览器输入页面显示的局域网 IP 地址即可访问。
4. **停止服务**：关闭浏览器标签页后服务仍在后台运行，双击 `停止播放器.bat`（或在命令行按 `Ctrl + C`）即可安全保存进度并退出。

## 播放页快捷键与操作

| 按键 / 操作 | 说明 |
| :--- | :--- |
| `Space` | 播放 / 暂停 |
| `←` / `→` | 快退 / 快进 10 秒 |
| `↑` / `↓` | 增大 / 减小音量 |
| 全屏鼠标滚轮 | 调节音量（不依赖当前按钮焦点） |
| `F` | 进入 / 退出播放器全屏 |
| `M` | 静音 / 取消静音 |
| `/` | 在首页快速聚焦搜索框 |
| `Esc` | 关闭设置/分享弹窗与菜单，或退出全屏 |

## 项目结构

```text
public/                   前端页面、极光玻璃样式、字幕渲染与离线 vendor 库
server/                   Node.js HTTP 服务、目录解析、FFmpeg/HLS 媒体管线与测试
runtime/                  内置 Windows x64 FFmpeg / FFprobe 运行工具与开源许可声明
scripts/                  Windows 绿色免安装版打包脚本（package-release.ps1）与发布校验
tv/                       原生 Android TV 客户端 Gradle 工程源码与说明（见 tv/README.md）
启动播放器.exe            Windows 原生无黑框启动器（带应用图标，方便创建快捷方式）
启动播放器.bat            Windows 批处理备用启动脚本
停止播放器.bat            Windows 优雅停止本地服务实例
```

## 开发、测试与打包

```powershell
# 运行全量单元测试
npm test

# 运行全部 JS/MJS 语法检查
npm run check
```

如需构建自带便携版 `Node.js`、`ffmpeg.exe` 与 `ffprobe.exe` 的 Windows x64 免安装压缩包（输出至 `dist/`）：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/package-release.ps1
```

## 运行数据说明

首次运行后会在本地自动生成以下目录（已在 `.gitignore` 中排除，不会随仓库分发）：

- `config/settings.json`：服务端口、视频目录与缓存开关设置；
- `cache/progress.json`：开启缓存时的本地观看进度记录。

## 更新日志

查看版本变更记录：[`CHANGELOG.md`](CHANGELOG.md)。

## 第三方许可声明

- `FFmpeg` / `FFprobe`：遵循 GPLv3 及相关构建许可，详情与源码来源见 [`runtime/README.md`](runtime/README.md) 与 [`runtime/COPYING.GPLv3.txt`](runtime/COPYING.GPLv3.txt)；
- `Node.js` 许可说明见 [`runtime/NODE-LICENSE.txt`](runtime/NODE-LICENSE.txt)；
- 前端离线库 `hls.js` 与 `qrcode-generator` 声明见 [`public/vendor/NOTICE.md`](public/vendor/NOTICE.md) 与 [`public/vendor/HLS-LICENSE.txt`](public/vendor/HLS-LICENSE.txt)。
