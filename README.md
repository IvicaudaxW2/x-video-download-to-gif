# LoopPerch · X 视频转 GIF | X Video to GIF

**想把视频里的那几秒发给朋友？** 在 X（Twitter）视频上右键，选择「转为 GIF」。可以截取最长 30 秒，整个转换在 Chrome 本机完成，无需上传视频。

Right-click an X video and choose **Convert to GIF**. Pick up to 30 seconds and turn the clip into a GIF in Chrome, without uploading the video.

**[从 Chrome 应用商店安装 · Add to Chrome](https://chromewebstore.google.com/detail/loopperch/ekfmhmcefdbbapkgfnnjchkcicmkdfoc)** · **[GitHub 下载 0.6.0 · Download](https://github.com/IvicaudaxW2/x-video-download-to-gif/releases/tag/loopperch-v0.6.0)** · [使用说明 · Guide](chrome-extension/README.md) · [隐私政策 · Privacy](docs/loopperch-privacy.md)

![LoopPerch 小黄鸟演示在 X 播放器右键选择「转为 GIF」 · Right-click an X video to convert it to GIF](docs/screenshots/loopperch-video-to-gif.png)

## 截取 GIF 和视频片段 · Trim a GIF or video

右键动图，选「截取 GIF…」。右键短视频，选「截取并转为 GIF…」。拖动两端的黄色手柄，循环预览选中的片段，再点「下载 GIF」。想保存整张动图，直接选「下载 GIF」即可。

Right-click a GIF and choose **Trim GIF…** or choose **Trim to GIF…** on a short video. Drag the yellow handles to preview your selection on a loop, then click **Download GIF**. For the entire animation, use **Download GIF** directly from the menu.

![LoopPerch 截取窗口，选中第 0.5 到 1.5 秒 · LoopPerch clip preview from 0.5 to 1.5 seconds](docs/screenshots/loopperch-trim.png)

## 第一次使用 · Quick start

安装后刷新已打开的 X 页面。选一个视频试试右键菜单，同一条帖子里的图片、动图和视频也可以单独勾选或一起下载。

Refresh open X tabs after installing. Right-click a video to try the menu. For a post with several photos, GIFs or videos, use **Choose media…** to pick files or **Download all post media** to save them all.

| 视频右键菜单 · Video menu | 批量保存结果 · Saved GIFs |
| --- | --- |
| ![视频右键菜单，包含 Convert to GIF、Download MP4 和 Choose media](docs/screenshots/right-click-menu.png) | ![LoopPerch 下载面板显示四个 GIF 已保存](docs/screenshots/saved-gifs.png) |

菜单和下载结果使用合成测试素材演示。

### 从 GitHub 手动安装 · Install from GitHub

截取窗口从 0.6.0 起提供。商店和 GitHub 的版本可能不同，请只启用一个版本。

The clip editor requires version 0.6.0 or later. Store updates can arrive later than GitHub releases.

1. 在 [Release](https://github.com/IvicaudaxW2/x-video-download-to-gif/releases/tag/loopperch-v0.6.0) 下载并解压 `loopperch-chrome.zip`。可用同页的 `loopperch-SHA256SUMS.txt` 核对 SHA-256。
2. 打开 `chrome://extensions`，开启「开发者模式」，点击「加载未打包的扩展程序」。
3. 选择包含 `manifest.json` 的文件夹，然后刷新 X 页面。更新时用新版文件替换原目录中的文件，点击「重新加载」并刷新 X。

Unzip `loopperch-chrome.zip`. Enable **Developer mode** at `chrome://extensions`, click **Load unpacked** and select the folder containing `manifest.json`. To update, replace the files and reload the extension. Refresh X and keep only one copy enabled.

![Chrome 扩展页面已开启开发者模式，左上角显示加载未打包的扩展程序按钮](docs/screenshots/load-unpacked.png)

### 调整 GIF 大小和画质 · GIF settings

- 如果聊天软件限制附件大小，可以设置 GIF 目标大小。LoopPerch 会尝试降低分辨率和帧率，保留你选中的时间段。
- 想同时留一份原视频，可以在设置里勾选保存完整 MP4。关掉弹窗后，转换会继续。
- 扩展界面提供简体中文、繁体中文、英文等 13 种语言和地区版本。

Set a target GIF size and optionally keep the full original MP4. LoopPerch can reduce dimensions and frame rate while keeping your selected time range. The interface supports 13 locales.

<details>
<summary>查看下载位置、大小限制和保留 MP4 的设置 · View settings</summary>

![LoopPerch 设置示例，自定义 GIF 体积目标并同时保存原始 MP4](docs/screenshots/settings.png)

</details>

请仅下载和转换你有权使用的媒体，并遵守 X 的条款。本项目为独立工具，与 X Corp 无隶属关系。项目源码采用 [MIT 许可证](LICENSE)。

## Windows GUI 和 Python CLI

仓库也提供独立的 Windows 图形界面和 Python 命令行工具。两者基于 `yt-dlp`，会把 `x.com` 链接转换成 `twitter.com`，并处理 Markdown 中的下划线转义。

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
