# x-video-download-to-gif
A Windows GUI tool for downloading X/Twitter videos and converting them to GIF.
一个 Windows 图形化工具，可下载 X/Twitter 视频并一键转换为 GIF。

这是一个基于 `yt-dlp` 的 X/Twitter 视频下载 CLI。它会把 `x.com` 链接自动转成 `twitter.com`，也会处理 Markdown 里常见的 `\_` 转义。

## 安装

```powershell
python -m pip install -r requirements.txt
```

如果要下载最高画质并合并音视频，请安装 `ffmpeg`，然后使用 `--best-quality`。

## 使用命令行下载

```powershell
python .\x_video_download_to_gif.py "https://x.com/example/status/1234567890123456789/video/1"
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
python .\x_video_download_to_gif.py "https://x.com/example/status/1234567890123456789/video/1" --cookies-from-browser chrome
```

也可以换成：

```powershell
python .\x_video_download_to_gif.py "https://x.com/example/status/1234567890123456789/video/1" --cookies-from-browser edge
```

如果你导出了 `cookies.txt`：

```powershell
python .\x_video_download_to_gif.py "https://x.com/example/status/1234567890123456789/video/1" --cookies cookies.txt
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
