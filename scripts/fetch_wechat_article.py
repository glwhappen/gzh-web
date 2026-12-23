#!/usr/bin/env python3
"""
Fetch a WeChat article URL and return the fields this project stores:

  {
    "content": "<cleaned html>",
    "metadata": {
      "author": "...",
      "digest": "...",
      "cover": "...",
      "copyrightStat": 11,
      "sourceUrl": "..."
    }
  }

Usage:
  python3 scripts/fetch_wechat_article.py 'https://mp.weixin.qq.com/s/xxxx'

Optional dependencies:
  pip install requests beautifulsoup4
"""

from __future__ import annotations

import argparse
import html
import json
import re
import sys
import urllib.parse
import urllib.request
from typing import Any

try:
    from bs4 import BeautifulSoup
except ImportError:
    BeautifulSoup = None


HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (iPhone; CPU iPhone OS 16_0 like Mac OS X) "
        "AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.0 "
        "Mobile/15E148 Safari/604.1"
    ),
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
}

ANTI_CRAWL_KEYWORDS = [
    "环境异常",
    "去验证",
    "访问频繁",
    "系统检测到异常",
    "请完成安全验证",
    "操作频繁",
    "扫码登录",
]

DELETED_KEYWORDS = [
    "未知错误，请稍后再试",
    "失效的验证页面",
    "你暂无权限查看此页面",
    "该内容已被发布者删除",
    "该公众号已迁移",
]


def fetch_html(url: str) -> str:
    req = urllib.request.Request(url, headers=HEADERS)
    with urllib.request.urlopen(req, timeout=20) as resp:
        charset = resp.headers.get_content_charset() or "utf-8"
        return resp.read().decode(charset, errors="replace")


def first_match(patterns: list[str], text: str, flags: int = 0) -> str | None:
    for pattern in patterns:
        match = re.search(pattern, text, flags)
        if match:
            return html.unescape(match.group(1)).strip()
    return None


def extract_metadata(raw_html: str) -> dict[str, Any]:
    copyright_stat = first_match([r"var copyright_stat\s*=\s*(\d+)"], raw_html)
    return {
        "author": first_match(
            [
                r"var author\s*=\s*['\"]([^'\"]+)['\"]",
                r"var nickname\s*=\s*['\"]([^'\"]+)['\"]",
                r"window\.nickname\s*=\s*['\"]([^'\"]+)['\"]",
                r'"author"\s*:\s*"([^"]+)"',
            ],
            raw_html,
        ),
        "digest": first_match(
            [
                r"var msg_desc\s*=\s*['\"]([^'\"]+)['\"]",
                r"window\.msg_desc\s*=\s*['\"]([^'\"]+)['\"]",
                r'<meta[^>]+property=["\']og:description["\'][^>]+content=["\']([^"\']+)["\']',
                r'"desc"\s*:\s*"([^"]+)"',
            ],
            raw_html,
            re.I,
        ),
        "cover": first_match(
            [
                r"var msg_cdn_url\s*=\s*['\"]([^'\"]+)['\"]",
                r"window\.msg_cdn_url\s*=\s*['\"]([^'\"]+)['\"]",
                r'<meta[^>]+property=["\']og:image["\'][^>]+content=["\']([^"\']+)["\']',
                r'"cdn_url"\s*:\s*"([^"]+)"',
            ],
            raw_html,
            re.I,
        ),
        "copyrightStat": int(copyright_stat) if copyright_stat else None,
        "sourceUrl": first_match([r"var source_url\s*=\s*['\"]([^'\"]+)['\"]"], raw_html),
    }


def proxy_image_url(url: str, proxy_prefix: str | None) -> str:
    if not proxy_prefix:
        return url
    return f"{proxy_prefix}{urllib.parse.quote(url, safe='')}"


def process_images(content: str, proxy_prefix: str | None) -> str:
    if BeautifulSoup is None:
        return content

    soup = BeautifulSoup(content, "html.parser")
    for img in soup.find_all("img"):
        img_url = img.get("data-src") or img.get("src")
        if img_url and "qpic.cn" in img_url:
            proxied = proxy_image_url(img_url, proxy_prefix)
            img["src"] = proxied
            img["data-src"] = proxied
            img.attrs.pop("data-imgfileid", None)

    for tag in soup.find_all(style=True):
        style = tag.get("style", "")

        def replace_url(match: re.Match[str]) -> str:
            url = html.unescape(match.group(2)).strip()
            if "qpic.cn" not in url:
                return match.group(0)
            return f'url("{proxy_image_url(url, proxy_prefix)}")'

        tag["style"] = re.sub(r"url\(\s*(['\"]|&quot;)?([^)'\"]+?)\1\s*\)", replace_url, style, flags=re.I)

    return str(soup)


def clean_content(content: str) -> str:
    if BeautifulSoup is None:
        return content

    soup = BeautifulSoup(content, "html.parser")
    for selector in [
        "mp-common-profile",
        ".weui-dialog",
        ".weui-toast",
        ".weui-btn",
        ".wx_stream_article_slide_tip",
        ".comment_primary_emotion",
        ".wx_network_msg",
        ".wx_stream",
        ".wx_expand_article",
        ".qr_code",
        "div.rich_pages",
        "section.rich_pages",
    ]:
        for tag in soup.select(selector):
            tag.decompose()

    for tag in soup.find_all(attrs={"data-pm-slice": True}):
        del tag["data-pm-slice"]

    for tag in soup.find_all(["div", "section", "span", "p"]):
        if not tag.get_text(strip=True) and not tag.find(["img", "video", "audio", "iframe"]):
            tag.decompose()

    return str(soup)


def extract_js_content(raw_html: str) -> str | None:
    if BeautifulSoup is None:
        match = re.search(r'<div[^>]+id=["\']js_content["\'][^>]*>([\s\S]*?)</div>\s*</div>', raw_html, re.I)
        return match.group(1) if match else None

    soup = BeautifulSoup(raw_html, "html.parser")
    node = soup.select_one("#js_content")
    return node.decode_contents() if node else None


def decode_js_text(text: str) -> str:
    def repl_hex(match: re.Match[str]) -> str:
        return chr(int(match.group(1), 16))

    text = re.sub(r"\\x([0-9a-fA-F]{2})", repl_hex, text)
    return text.replace(r"\n", "\n").replace(r"\t", "\t").replace(r"\r", "\r")


def extract_content_noencode(raw_html: str) -> str | None:
    match = re.search(r"content_noencode:\s*JsDecode\(['\"]([\s\S]*?)['\"]\)", raw_html)
    if not match:
        return None

    text = decode_js_text(match.group(1))
    parts = [p.strip() for p in re.split(r"\n+", text) if p.strip()]
    content = "".join(f"<p>{html.escape(p)}</p>" for p in parts)

    images = []
    for img_match in re.finditer(r"cdn_url:\s*JsDecode\(['\"]([^'\"]+)['\"]\)", raw_html):
        url = img_match.group(1)
        if url.startswith("http"):
            images.append(url)

    content += "".join(
        f'<img src="{html.escape(url)}" alt="图片" style="max-width: 100%; height: auto; display: block; margin: 10px 0;" />'
        for url in images
    )
    return content or None


def fetch_article(url: str, proxy_prefix: str | None) -> dict[str, Any]:
    raw_html = fetch_html(url)

    if any(keyword in raw_html for keyword in DELETED_KEYWORDS):
        raise RuntimeError("文章已失效或被删除")
    if any(keyword in raw_html for keyword in ANTI_CRAWL_KEYWORDS):
        raise RuntimeError("命中微信反爬/验证页面")

    metadata = extract_metadata(raw_html)
    content = extract_js_content(raw_html) or extract_content_noencode(raw_html)
    if content:
        content = clean_content(process_images(content, proxy_prefix))

    return {
        "url": url,
        "content": content,
        "hasContent": bool(content),
        "metadata": metadata,
    }


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("url", help="WeChat article URL, e.g. https://mp.weixin.qq.com/s/xxxx")
    parser.add_argument(
        "--proxy-prefix",
        default="/api/image-proxy?url=",
        help="image proxy prefix; set to empty string to keep original image URLs",
    )
    args = parser.parse_args()

    proxy_prefix = args.proxy_prefix or None
    result = fetch_article(args.url, proxy_prefix)
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception as exc:
        print(json.dumps({"error": str(exc)}, ensure_ascii=False), file=sys.stderr)
        raise SystemExit(1)
