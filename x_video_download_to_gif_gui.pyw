#!/usr/bin/env python3
"""
Double-click GUI for downloading X/Twitter videos and optionally converting to GIF.
"""

from __future__ import annotations

import queue
import shutil
import subprocess
import threading
import traceback
from pathlib import Path
from tkinter import BooleanVar, IntVar, StringVar, Tk, filedialog, messagebox, ttk
from tkinter.scrolledtext import ScrolledText

from x_video_download_to_gif import DEFAULT_TEMPLATE, normalize_x_url


APP_DIR = Path(__file__).resolve().parent
DEFAULT_OUTPUT_DIR = APP_DIR / "downloads"


class QueueLogger:
    def __init__(self, messages: "queue.Queue[tuple[str, object]]") -> None:
        self.messages = messages

    def debug(self, message: str) -> None:
        if message.startswith("[debug]"):
            return
        self.messages.put(("log", message))

    def warning(self, message: str) -> None:
        self.messages.put(("log", f"警告：{message}"))

    def error(self, message: str) -> None:
        self.messages.put(("log", f"错误：{message}"))


def import_ytdlp():
    try:
        import yt_dlp
    except ModuleNotFoundError as exc:
        raise RuntimeError("缺少 yt-dlp，请先运行：python -m pip install -r requirements.txt") from exc
    return yt_dlp


def find_ffmpeg() -> str | None:
    ffmpeg = shutil.which("ffmpeg")
    if ffmpeg:
        return ffmpeg

    try:
        import imageio_ffmpeg
    except ModuleNotFoundError:
        return None

    return imageio_ffmpeg.get_ffmpeg_exe()


def convert_to_gif(
    ffmpeg: str,
    source: Path,
    fps: int,
    width: int,
    messages: "queue.Queue[tuple[str, object]]",
) -> Path:
    gif_path = source.with_suffix(".gif")
    scale = f"scale={width}:-1:flags=lanczos"
    filters = f"fps={fps},{scale},split[s0][s1];[s0]palettegen[p];[s1][p]paletteuse"
    command = [
        ffmpeg,
        "-y",
        "-i",
        str(source),
        "-vf",
        filters,
        "-loop",
        "0",
        str(gif_path),
    ]

    messages.put(("log", f"开始转换 GIF：{gif_path.name}"))
    result = subprocess.run(
        command,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        encoding="utf-8",
        errors="replace",
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
    )

    if result.returncode != 0:
        detail = result.stderr.strip().splitlines()[-1:] or ["未知 ffmpeg 错误"]
        raise RuntimeError(f"GIF 转换失败：{detail[0]}")

    return gif_path


class XVideoDownloadToGifApp:
    def __init__(self, root: Tk) -> None:
        self.root = root
        self.messages: "queue.Queue[tuple[str, object]]" = queue.Queue()
        self.worker: threading.Thread | None = None

        self.url = StringVar()
        self.output_dir = StringVar(value=str(DEFAULT_OUTPUT_DIR))
        self.cookies_browser = StringVar(value="不使用")
        self.convert_gif = BooleanVar(value=False)
        self.gif_fps = IntVar(value=12)
        self.gif_width = IntVar(value=640)
        self.status = StringVar(value="准备就绪")

        self.root.title("x-video-download-to-gif")
        self.root.geometry("780x560")
        self.root.minsize(680, 500)
        self.root.columnconfigure(0, weight=1)
        self.root.rowconfigure(4, weight=1)

        self.build_ui()
        self.root.after(100, self.drain_messages)

    def build_ui(self) -> None:
        padding = {"padx": 14, "pady": 8}

        header = ttk.Frame(self.root)
        header.grid(row=0, column=0, sticky="ew", **padding)
        header.columnconfigure(0, weight=1)

        title = ttk.Label(header, text="X 视频下载工具", font=("", 16, "bold"))
        title.grid(row=0, column=0, sticky="w")
        self.ffmpeg_label = ttk.Label(header, text=self.ffmpeg_status_text())
        self.ffmpeg_label.grid(row=0, column=1, sticky="e")

        url_frame = ttk.LabelFrame(self.root, text="视频链接")
        url_frame.grid(row=1, column=0, sticky="ew", **padding)
        url_frame.columnconfigure(0, weight=1)
        ttk.Entry(url_frame, textvariable=self.url).grid(row=0, column=0, sticky="ew", padx=10, pady=10)
        ttk.Button(url_frame, text="粘贴", command=self.paste_url).grid(row=0, column=1, padx=(0, 10), pady=10)

        output_frame = ttk.LabelFrame(self.root, text="保存位置")
        output_frame.grid(row=2, column=0, sticky="ew", **padding)
        output_frame.columnconfigure(0, weight=1)
        ttk.Entry(output_frame, textvariable=self.output_dir).grid(row=0, column=0, sticky="ew", padx=10, pady=10)
        ttk.Button(output_frame, text="选择", command=self.choose_output_dir).grid(row=0, column=1, padx=(0, 10), pady=10)

        options = ttk.LabelFrame(self.root, text="选项")
        options.grid(row=3, column=0, sticky="ew", **padding)
        for index in range(6):
            options.columnconfigure(index, weight=1 if index in {1, 5} else 0)

        ttk.Label(options, text="Cookies").grid(row=0, column=0, sticky="w", padx=(10, 6), pady=10)
        ttk.Combobox(
            options,
            textvariable=self.cookies_browser,
            values=("不使用", "chrome", "edge", "firefox"),
            width=12,
            state="readonly",
        ).grid(row=0, column=1, sticky="w", pady=10)

        ttk.Checkbutton(
            options,
            text="同时转为 GIF",
            variable=self.convert_gif,
            command=self.update_gif_controls,
        ).grid(row=0, column=2, sticky="w", padx=(12, 8), pady=10)

        ttk.Label(options, text="FPS").grid(row=0, column=3, sticky="e", padx=(8, 4), pady=10)
        self.fps_spin = ttk.Spinbox(options, from_=5, to=30, textvariable=self.gif_fps, width=5)
        self.fps_spin.grid(row=0, column=4, sticky="w", pady=10)

        ttk.Label(options, text="宽度").grid(row=0, column=5, sticky="e", padx=(8, 4), pady=10)
        self.width_combo = ttk.Combobox(
            options,
            textvariable=self.gif_width,
            values=(360, 480, 640, 720, 960),
            width=7,
            state="readonly",
        )
        self.width_combo.grid(row=0, column=6, sticky="w", padx=(0, 10), pady=10)

        log_frame = ttk.LabelFrame(self.root, text="日志")
        log_frame.grid(row=4, column=0, sticky="nsew", **padding)
        log_frame.columnconfigure(0, weight=1)
        log_frame.rowconfigure(0, weight=1)
        self.log = ScrolledText(log_frame, height=12, wrap="word")
        self.log.grid(row=0, column=0, sticky="nsew", padx=10, pady=10)

        footer = ttk.Frame(self.root)
        footer.grid(row=5, column=0, sticky="ew", padx=14, pady=(2, 14))
        footer.columnconfigure(0, weight=1)
        ttk.Label(footer, textvariable=self.status).grid(row=0, column=0, sticky="w")
        self.download_button = ttk.Button(footer, text="开始下载", command=self.start_download)
        self.download_button.grid(row=0, column=1, sticky="e")

        self.update_gif_controls()

    def ffmpeg_status_text(self) -> str:
        return "GIF 可用" if find_ffmpeg() else "未检测到 ffmpeg，GIF 转换不可用"

    def update_gif_controls(self) -> None:
        enabled = self.convert_gif.get()
        state = "normal" if enabled else "disabled"
        readonly_state = "readonly" if enabled else "disabled"
        self.fps_spin.configure(state=state)
        self.width_combo.configure(state=readonly_state)

    def paste_url(self) -> None:
        try:
            self.url.set(self.root.clipboard_get().strip())
        except Exception:
            messagebox.showwarning("无法粘贴", "剪贴板里没有可用文本。")

    def choose_output_dir(self) -> None:
        directory = filedialog.askdirectory(initialdir=self.output_dir.get() or str(APP_DIR))
        if directory:
            self.output_dir.set(directory)

    def start_download(self) -> None:
        if self.worker and self.worker.is_alive():
            return

        url = self.url.get().strip()
        if not url:
            messagebox.showwarning("缺少链接", "请先粘贴 X/Twitter 视频链接。")
            return

        if self.convert_gif.get() and not find_ffmpeg():
            messagebox.showerror(
                "缺少 ffmpeg",
                "没有检测到 ffmpeg。请运行依赖安装命令，或单独安装 ffmpeg 后再转 GIF。",
            )
            return

        self.download_button.configure(state="disabled")
        self.status.set("下载中...")
        self.write_log("开始处理链接。")

        self.worker = threading.Thread(target=self.download_worker, args=(url,), daemon=True)
        self.worker.start()

    def download_worker(self, raw_url: str) -> None:
        try:
            video_path = self.download_video(raw_url)
            self.messages.put(("log", f"视频已保存：{video_path}"))

            if self.convert_gif.get():
                ffmpeg = find_ffmpeg()
                if not ffmpeg:
                    raise RuntimeError("没有检测到 ffmpeg，无法转换 GIF。")
                gif_path = convert_to_gif(
                    ffmpeg,
                    video_path,
                    int(self.gif_fps.get()),
                    int(self.gif_width.get()),
                    self.messages,
                )
                self.messages.put(("done", f"完成：视频和 GIF 已保存。\n\nGIF：{gif_path}"))
            else:
                self.messages.put(("done", f"完成：视频已保存。\n\n{video_path}"))
        except Exception as exc:
            self.messages.put(("error", f"{exc}\n\n{traceback.format_exc()}"))

    def download_video(self, raw_url: str) -> Path:
        yt_dlp = import_ytdlp()
        output_dir = Path(self.output_dir.get()).expanduser().resolve()
        output_dir.mkdir(parents=True, exist_ok=True)

        last_filename: list[str] = []

        def progress_hook(data: dict) -> None:
            status = data.get("status")
            filename = data.get("filename")
            if filename:
                last_filename[:] = [filename]
            if status == "downloading":
                percent = data.get("_percent_str", "").strip()
                speed = data.get("_speed_str", "").strip()
                eta = data.get("_eta_str", "").strip()
                self.messages.put(("status", f"下载中 {percent} {speed} ETA {eta}".strip()))
            elif status == "finished":
                self.messages.put(("status", "下载完成，正在收尾..."))

        options = {
            "format": "best[ext=mp4]/best",
            "outtmpl": str(output_dir / DEFAULT_TEMPLATE),
            "noplaylist": True,
            "quiet": True,
            "no_warnings": False,
            "ignoreerrors": False,
            "windowsfilenames": True,
            "merge_output_format": "mp4",
            "retries": 10,
            "fragment_retries": 10,
            "concurrent_fragment_downloads": 4,
            "logger": QueueLogger(self.messages),
            "progress_hooks": [progress_hook],
        }

        browser = self.cookies_browser.get()
        if browser != "不使用":
            options["cookiesfrombrowser"] = (browser,)

        url = normalize_x_url(raw_url)
        self.messages.put(("log", f"解析：{url}"))
        with yt_dlp.YoutubeDL(options) as ydl:
            info = ydl.extract_info(url, download=False)
            if not info:
                raise RuntimeError("没有解析到视频信息。")
            expected_path = Path(ydl.prepare_filename(info))
            ydl.process_info(info)

        candidates = [Path(name) for name in last_filename]
        candidates.append(expected_path)
        for candidate in candidates:
            if candidate.exists():
                return candidate.resolve()

        mp4_candidates = sorted(output_dir.glob("*.mp4"), key=lambda path: path.stat().st_mtime, reverse=True)
        if mp4_candidates:
            return mp4_candidates[0].resolve()

        raise RuntimeError("下载完成，但没有找到输出文件。")

    def drain_messages(self) -> None:
        while True:
            try:
                kind, payload = self.messages.get_nowait()
            except queue.Empty:
                break

            if kind == "log":
                self.write_log(str(payload))
            elif kind == "status":
                self.status.set(str(payload))
            elif kind == "done":
                self.status.set("完成")
                self.write_log(str(payload))
                self.download_button.configure(state="normal")
                messagebox.showinfo("完成", str(payload))
            elif kind == "error":
                self.status.set("失败")
                self.write_log(str(payload))
                self.download_button.configure(state="normal")
                messagebox.showerror("失败", str(payload).splitlines()[0])

        self.root.after(100, self.drain_messages)

    def write_log(self, message: str) -> None:
        self.log.insert("end", message + "\n")
        self.log.see("end")


def main() -> None:
    root = Tk()
    XVideoDownloadToGifApp(root)
    root.mainloop()


if __name__ == "__main__":
    main()
