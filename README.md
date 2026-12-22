# x-video-download-to-gif

**在 X 视频播放器上右键，直接转为 GIF。** LoopPerch 是一个 Chrome 扩展，转换在本机完成。仓库也包含 Windows 图形界面和 Python 命令行工具。

**English** · Right-click an X video to turn a short clip into a GIF on your device. Pick the time range and adjust the width and frame rate.

## LoopPerch · X 视频转 GIF 和媒体下载

**[从 Chrome 应用商店安装 LoopPerch · Add to Chrome](https://chromewebstore.google.com/detail/loopperch/ekfmhmcefdbbapkgfnnjchkcicmkdfoc)**

安装后刷新已打开的 X 页面，在视频上点右键，选择「转为 GIF」。如果已加载 GitHub 版，请先停用它，避免出现重复菜单。

[GitHub 下载 0.5.0](https://github.com/IvicaudaxW2/x-video-download-to-gif/releases/tag/loopperch-v0.5.0) · [扩展源码和设置说明](chrome-extension/README.md) · [隐私政策](docs/loopperch-privacy.md)

**0.5.0** 可以从一条帖子里勾选想保存的媒体，给 GIF 设置目标大小，也能在导出动图时保留完整 MP4。商店版与 GitHub 版的发布时间可能不同。手动更新时，解压新版替换原扩展目录，在 `chrome://extensions` 重新加载并刷新 X 页面。

**LoopPerch 0.5.0** · Right-click an X (Twitter) video to turn up to 30 seconds into a GIF. Select individual attachments, set a target GIF size and optionally keep the full MP4. Store availability may differ from GitHub. To update an unpacked copy, replace its files, reload it in `chrome://extensions` and refresh X.

| 视频右键菜单 | 批量保存结果 |
| --- | --- |
| ![黑色右键菜单，包含 Convert to GIF、Download MP4 和 Download all post media](docs/screenshots/right-click-menu.png) | ![LoopPerch 下载面板显示四个 GIF 已保存](docs/screenshots/saved-gifs.png) |

右键菜单和下载结果使用合成测试素材演示。

### 从 GitHub 手动安装（可选）

1. 下载 Release 中的 `loopperch-chrome.zip`，可与同页的 `loopperch-SHA256SUMS.txt` 核对 SHA-256 后解压。
2. 打开 `chrome://extensions`，开启「开发者模式」。
3. 点击「加载未打包的扩展程序」，选择包含 `manifest.json` 的文件夹，然后刷新 X 页面。

![Chrome 扩展页面已开启开发者模式，左上角显示加载未打包的扩展程序按钮](docs/screenshots/load-unpacked.png)

### 把 X 短视频片段转成 GIF

- **从播放器右键直接发起**。在 X 视频上点击「转为 GIF」，短视频可以直接在本机转换并保存。
- **只截想分享的几秒**。长视频可选取最长 30 秒的片段，调整宽度和帧率来控制 GIF 的清晰度、流畅度和体积。
- **在本机完成转换**。关闭弹窗后仍可继续处理，完成后保存到指定文件夹。

扩展也支持保存原生动图、图片和 MP4，以及批量保存单帖媒体。界面支持包括简体中文、繁体中文和英文在内的 13 种语言和地区版本。

<details>
<summary>查看下载和 GIF 设置</summary>

![LoopPerch 设置页，包含下载位置、文件大小上限、图片尺寸、GIF 宽度和帧率](docs/screenshots/settings.png)

</details>

请仅下载和转换你有权使用的媒体，并遵守 X 的条款。本项目为独立工具，与 X Corp 无隶属关系。项目源码采用 [MIT 许可证](LICENSE)。

## Windows GUI 和 Python CLI

原有的 Windows 和 Python 工具基于 `yt-dlp`，会把 `x.com` 链接转换成 `twitter.com`，并处理 Markdown 中的下划线转义。

### 安装

```powershell
python -m pip install -r requirements.txt
```

如果要下载最高画质并合并音视频，请安装 `ffmpeg`，然后使用 `--best-quality`。

## 使用命令行下载

```powershell
python .\x_video_download_to_gif.py "POST_URL"
```

下载结果默认保存在 `downloads` 目录。

## 双击打开 GUI

双击 `open_x_video_download_to_gif.bat`，粘贴视频链接，选择保存目录，然后点击“开始下载”。

如果需要 GIF，勾选“同时转为 GIF”。工具会优先使用系统里的 `ffmpeg`；如果系统没有安装，会使用 `imageio-ffmpeg` 依赖提供的 ffmpeg。

## 打包 Windows 程序

在项目目录运行：

```powershell
.\build_windows.ps1
```

打包完成后会生成：

```text
release\x-video-download-to-gif-windows.zip
```

压缩包里的 `x-video-download-to-gif.exe` 可以直接双击运行。

## X 要求登录时

如果链接需要登录态，优先从浏览器读取 cookies：

```powershell
python .\x_video_download_to_gif.py "POST_URL" --cookies-from-browser chrome
```

也可以换成：

```powershell
python .\x_video_download_to_gif.py "POST_URL" --cookies-from-browser edge
```

如果你导出了 `cookies.txt`：

```powershell
python .\x_video_download_to_gif.py "POST_URL" --cookies cookies.txt
```

## 常用参数

```powershell
# 只解析视频信息，不下载
python .\x_video_download_to_gif.py "URL" --dry-run

# 指定下载目录
python .\x_video_download_to_gif.py "URL" -o D:\Videos\x

# 最高质量，可能需要 ffmpeg
python .\x_video_download_to_gif.py "URL" --best-quality

# 使用代理
python .\x_video_download_to_gif.py "URL" --proxy http://127.0.0.1:7890

# 一次下载多个链接
python .\x_video_download_to_gif.py "URL1" "URL2" "URL3"
```

## 说明

公开视频通常可以直接下载；受限、年龄限制、私密账号或地区限制的视频，需要提供能访问该视频的账号 cookies。

## 社区友链

[LINUX DO](https://linux.do/)
