#!/usr/bin/env python3
"""
X/Twitter video downloader CLI.

This is a small wrapper around yt-dlp with friendlier defaults for X links.
"""

from __future__ import annotations

import argparse
import shutil
import sys
from pathlib import Path
from typing import Any
from urllib.parse import urlparse, urlunparse


DEFAULT_TEMPLATE = "%(uploader|x)s_%(id)s_%(title).120B.%(ext)s"


def configure_text_output() -> None:
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8", errors="replace")


def normalize_x_url(raw_url: str) -> str:
    """Accept copied Markdown-escaped X links and normalize the host."""
    url = raw_url.strip().replace("\\_", "_")
    parsed = urlparse(url)
    if parsed.netloc.lower() in {"x.com", "www.x.com"}:
        parsed = parsed._replace(netloc="twitter.com")
    return urlunparse(parsed)


def parse_browser_cookie(value: str) -> tuple[str, ...]:
    parts = tuple(part.strip() for part in value.split(":") if part.strip())
    if not parts:
        raise argparse.ArgumentTypeError("browser cookie value cannot be empty")
    return parts


def build_ydl_options(args: argparse.Namespace) -> dict[str, Any]:
    output_dir = Path(args.output).expanduser().resolve()
    output_dir.mkdir(parents=True, exist_ok=True)

    if args.best_quality:
        preferred_format = "bv*+ba/b"
    else:
        preferred_format = "best[ext=mp4]/best"

    options: dict[str, Any] = {
        "format": args.format or preferred_format,
        "outtmpl": str(output_dir / args.template),
        "noplaylist": True,
        "quiet": args.quiet,
        "no_warnings": args.quiet,
        "ignoreerrors": False,
        "restrictfilenames": args.ascii_filenames,
        "windowsfilenames": True,
        "merge_output_format": "mp4",
        "retries": args.retries,
        "fragment_retries": args.fragment_retries,
        "concurrent_fragment_downloads": args.concurrent_fragments,
    }

    if args.dry_run:
        options.update(
            {
                "skip_download": True,
                "simulate": True,
            }
        )

    if args.cookies:
        options["cookiefile"] = str(Path(args.cookies).expanduser().resolve())

    if args.cookies_from_browser:
        options["cookiesfrombrowser"] = args.cookies_from_browser

    if args.proxy:
        options["proxy"] = args.proxy

    if args.user_agent:
        options["user_agent"] = args.user_agent

    if args.best_quality and not shutil.which("ffmpeg"):
        print(
            "提示：没有检测到 ffmpeg。若 yt-dlp 下载到分离的音视频流，合并 mp4 会失败；"
            "可以安装 ffmpeg，或去掉 --best-quality 使用单文件 mp4。",
            file=sys.stderr,
        )

    return options


def import_ytdlp() -> Any:
    try:
        import yt_dlp
    except ModuleNotFoundError:
        print(
            "缺少依赖 yt-dlp。请先运行：python -m pip install -r requirements.txt",
            file=sys.stderr,
        )
        raise SystemExit(2)
    return yt_dlp


def download(args: argparse.Namespace) -> int:
    yt_dlp = import_ytdlp()
    urls = [normalize_x_url(url) for url in args.urls]
    options = build_ydl_options(args)

    try:
        with yt_dlp.YoutubeDL(options) as ydl:
            if args.dry_run:
                for url in urls:
                    info = ydl.extract_info(url, download=False)
                    if info:
                        title = info.get("title") or "(no title)"
                        media_id = info.get("id") or "(no id)"
                        duration = info.get("duration")
                        suffix = f", {duration}s" if duration else ""
                        print(f"{media_id}: {title}{suffix}")
            else:
                ydl.download(urls)
    except KeyboardInterrupt:
        print("已取消。", file=sys.stderr)
        return 130
    except Exception as exc:
        print(f"下载失败：{exc}", file=sys.stderr)
        return 1

    return 0


def make_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Download videos from X/Twitter status URLs.",
        epilog=(
            "示例：python x_video_download_to_gif.py "
            "https://x.com/example/status/1234567890123456789/video/1 "
            "--cookies-from-browser chrome"
        ),
    )
    parser.add_argument("urls", nargs="+", help="X/Twitter 视频链接，可一次传多个")
    parser.add_argument(
        "-o",
        "--output",
        default="downloads",
        help="下载目录，默认：downloads",
    )
    parser.add_argument(
        "--template",
        default=DEFAULT_TEMPLATE,
        help=f"yt-dlp 文件名模板，默认：{DEFAULT_TEMPLATE.replace('%', '%%')}",
    )
    parser.add_argument(
        "-f",
        "--format",
        help="自定义 yt-dlp format selector，例如 best[ext=mp4]/best",
    )
    parser.add_argument(
        "--best-quality",
        action="store_true",
        help="优先下载最高质量；可能需要 ffmpeg 合并音视频",
    )
    parser.add_argument("--cookies", help="Netscape cookies.txt 文件路径")
    parser.add_argument(
        "--cookies-from-browser",
        type=parse_browser_cookie,
        metavar="BROWSER[:PROFILE]",
        help="从浏览器读取 cookies，例如 chrome、edge、firefox 或 chrome:Default",
    )
    parser.add_argument("--proxy", help="代理地址，例如 http://127.0.0.1:7890")
    parser.add_argument("--user-agent", help="自定义 User-Agent")
    parser.add_argument("--dry-run", action="store_true", help="只解析信息，不下载")
    parser.add_argument("--quiet", action="store_true", help="减少输出")
    parser.add_argument(
        "--ascii-filenames",
        action="store_true",
        help="使用 ASCII 安全文件名，适合兼容老工具",
    )
    parser.add_argument("--retries", type=int, default=10, help="重试次数，默认：10")
    parser.add_argument(
        "--fragment-retries",
        type=int,
        default=10,
        help="分片重试次数，默认：10",
    )
    parser.add_argument(
        "--concurrent-fragments",
        type=int,
        default=4,
        help="并发下载分片数，默认：4",
    )
    return parser


def main(argv: list[str] | None = None) -> int:
    configure_text_output()
    parser = make_parser()
    args = parser.parse_args(argv)
    return download(args)


if __name__ == "__main__":
    raise SystemExit(main())
