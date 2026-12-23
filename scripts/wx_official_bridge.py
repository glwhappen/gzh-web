#!/usr/bin/env python3
"""用途：只读扫描微信采集库中显式允许的公众号，把标准文章卡片推送给 gzh。
用法：python3 scripts/wx_official_bridge.py --db /path/monitor_data.db
      --allowlist /path/accounts.json --state /path/bridge.sqlite --since UNIX_SEC
      [--endpoint http://gzh.internal/api/internal/wx-official-ingest] [--dry-run | --loop]
入参：allowlist 是 {"gh_012345abcdef":"公众号昵称"}；令牌从 WX_OFFICIAL_INGEST_TOKEN 读取。
      --since 是包含端点的 Unix 秒；--scan-limit 是每轮每个账号最多读取的行数（1–50）。
      每账号按正整数 local_id 升序读取，仅接受接收的应用消息（local_type 低 32 位为 49）、
      '[链接] 标题' 开头且以长格式微信文章 URL 结尾的卡片，可追加末行 [公众号图文组:v1] 单行 JSON（2–8 篇）。
      消息上限 16 KiB；组内首篇须匹配兼容卡片，否则只导入合法首篇。只接受并移除精确的 #rd 片段。
      不读 sessions，不发简介或封面，不展开 XML、短链或转发详情。不访问原文。
      请将 endpoint 配置为可信内网地址，优先用 HTTPS。
出参：只打印计数和固定诊断；单轮失败退出 1，配置无效退出 2。dry-run 仅预览一轮，不发网、不写状态。
      每轮每账号一页。--loop 有满页时继续扫描，否则等待 --interval 秒；失败后也按此间隔重试。
      循环首个空轮立即记录，连续空轮每 15 分钟最多再记录一次；扫描到行或失败立即记录。
      每批最多 50 篇，全页回执通过才在同一事务保存该页去重键和游标；失败重发整页，依赖服务端按文章身份幂等。
      状态库绑定源路径和 --since。修改白名单后需重启循环进程；新增账号从起点扫描，移除后保留游标，重新加入会继续。
      改昵称只影响未来发送。旧行更新、低 local_id 补录、换源或改起点需用新的 --state 重扫；
      此时本地去重重建，依赖服务端返回 existing。生产常规跑用同一状态库，不要并行启动回填。
      起点之前的旧行仍会按索引分页跳过，以避免依赖采集库有时间索引或改写该库。
      源库始终用 SQLite mode=ro 打开；WAL 模式仍需要正常的 SQLite 共享内存协调。
依赖：Python 3.10+ 标准库，SQLite 3.35+，采集库的 (username, local_id) 主键。
关键词：微信、公众号、只读 SQLite、白名单、断点续传、回填。
更新：2026-11-30，兼容 #rd 和 v1 图文组。
"""

import argparse
import base64
from contextlib import closing
from dataclasses import dataclass
import hashlib
import html
from http.client import HTTPException
import json
import os
from pathlib import Path
import re
import signal
import sqlite3
import sys
import time
import unicodedata
from urllib.error import URLError
from urllib.parse import parse_qsl, urlencode, urlsplit
from urllib.request import HTTPRedirectHandler, ProxyHandler, Request, build_opener


INGEST_PATH = "/api/internal/wx-official-ingest"
ARTICLE_HOST = "mp.weixin.qq.com"
STATE_ID = 0x57584231
BODY_LIMIT = 65536
CARD_LIMIT = 16 * 1024
BATCH_LIMIT = 50
GROUP_MARKER = "\n[公众号图文组:v1] "
GROUP_LIMIT = 8
EMPTY_LOG_INTERVAL = 15 * 60
MAX_TIMESTAMP = 253402300799
IDENTITY = re.compile(r"gh_[0-9a-f]{12}")
URL_LINE = re.compile(r"https?://", re.IGNORECASE)
XML_MARKUP = re.compile(r"<[/!?a-zA-Z]")
TEMPLATE_MARKUP = re.compile(r"\{\{[^{}]+\}\}")
PARAMETERS = {
    "__biz": re.compile(r"[A-Za-z0-9+/]{2,100}={0,2}"),
    "mid": re.compile(r"[1-9][0-9]{0,19}"),
    "idx": re.compile(r"[1-9][0-9]{0,3}"),
    "sn": re.compile(r"[0-9a-fA-F]{32}"),
    "chksm": re.compile(r"[0-9a-fA-F]{8,128}"),
}
SCAN_SQL = f"""
    WITH page AS MATERIALIZED (
        SELECT local_id, local_type, create_time, is_sender
        FROM messages WHERE username = ? AND username COLLATE BINARY = ? AND local_id > ?
        ORDER BY local_id LIMIT ?
    )
    SELECT page.local_id, page.create_time, CASE WHEN
        typeof(page.create_time) = 'integer' AND page.create_time BETWEEN ? AND ?
        AND page.is_sender = 0 AND (page.local_type & 4294967295) = 49
        THEN (SELECT content FROM messages
              WHERE username = ? AND local_id = page.local_id
                AND typeof(content) = 'text' AND length(CAST(content AS BLOB)) <= {CARD_LIMIT})
        END
    FROM page ORDER BY page.local_id
"""


class ConfigError(Exception):
    pass


class DeliveryError(Exception):
    pass


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


class ArgumentParser(argparse.ArgumentParser):
    def error(self, message):
        raise ConfigError("启动参数无效；用 --help 查看用法。")


@dataclass
class Counts:
    scanned: int = 0
    matched: int = 0
    duplicates: int = 0
    ready: int = 0
    inserted: int = 0
    existing: int = 0
    failed: int = 0
    full_pages: int = 0


def text_field(value, max_length):
    return (isinstance(value, str) and 0 < len(value) <= max_length
            and not any(unicodedata.category(char) in {"Cc", "Cf", "Cs"} for char in value))


def unique_pairs(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError("duplicate JSON key")
        result[key] = value
    return result


def load_allowlist(path):
    with path.open("rb") as handle:
        data = handle.read(BODY_LIMIT + 1)
    if len(data) > BODY_LIMIT:
        raise ConfigError("白名单文件过大。")
    allowlist = json.loads(data.decode("utf-8"), object_pairs_hook=unique_pairs)
    if not isinstance(allowlist, dict) or not 1 <= len(allowlist) <= 100:
        raise ConfigError("白名单必须是包含 1–100 个公众号的 JSON 对象。")
    if any(not IDENTITY.fullmatch(username) or not text_field(nickname, 200)
           or not nickname.strip() for username, nickname in allowlist.items()):
        raise ConfigError("白名单账号身份或昵称无效。")
    return {username: nickname.strip() for username, nickname in allowlist.items()}


def parse_article(username, nickname, timestamp, content):
    if not isinstance(content, str):
        return None
    lines = content.strip().splitlines()
    if len(lines) < 2 or not lines[0].startswith("[链接] "):
        return None
    for line in lines[1:-1]:
        detail = html.unescape(line).lstrip()
        if (detail.startswith("[链接]") or URL_LINE.match(detail) or XML_MARKUP.search(detail)
                or TEMPLATE_MARKUP.search(detail)):
            return None
    return normalize_article(username, nickname, timestamp, lines[0][len("[链接] "):], lines[-1].strip())


def normalize_article(username, nickname, timestamp, raw_title, raw_url):
    title = html.unescape(raw_title).strip()
    if not text_field(title, 500) or URL_LINE.search(title) or XML_MARKUP.search(title) or TEMPLATE_MARKUP.search(title):
        return None
    raw_url = re.sub(r"&(?:amp|#38|#x26);", "&", raw_url, flags=re.IGNORECASE)
    if len(raw_url) > 4096 or any(char.isspace() or not 33 <= ord(char) <= 126 for char in raw_url):
        return None
    raw_url = raw_url.removesuffix("#rd")
    try:
        parts = urlsplit(raw_url)
        if (parts.scheme not in {"http", "https"} or parts.netloc.lower() != ARTICLE_HOST
                or parts.path != "/s" or "#" in raw_url or "\\" in raw_url):
            return None
        kept = {}
        for key, value in parse_qsl(parts.query.replace("+", "%2B"), keep_blank_values=True, max_num_fields=64):
            if key in PARAMETERS:
                if key in kept or not PARAMETERS[key].fullmatch(value):
                    return None
                kept[key] = value
        if not {"__biz", "mid", "idx", "sn"}.issubset(kept):
            return None
        biz = kept["__biz"]
        unpadded = biz.rstrip("=")
        canonical_biz = base64.b64encode(base64.b64decode(unpadded + "=" * (-len(unpadded) % 4),
                                                        validate=True)).decode("ascii")
        if len(canonical_biz) > 100 or biz not in {canonical_biz, canonical_biz.rstrip("=")}:
            return None
        kept["__biz"] = canonical_biz
    except ValueError:
        return None
    identity = urlencode([(key, kept[key]) for key in ("__biz", "mid", "idx")])
    dedup_key = hashlib.sha256(identity.encode("ascii")).digest()
    query = urlencode([(key, kept[key]) for key in PARAMETERS if key in kept])
    return dedup_key, {"username": username, "nickname": nickname, "title": title,
                       "url": f"https://{ARTICLE_HOST}/s?{query}", "publishedAt": timestamp}


def parse_articles(username, nickname, timestamp, content):
    if not isinstance(content, str):
        return []
    legacy, marker, payload = content.partition(GROUP_MARKER)
    first = parse_article(username, nickname, timestamp, legacy)
    if first is None:
        return []
    fallback = [first]
    if not marker or payload.splitlines() != [payload]:
        return fallback
    try:
        if len(content.encode("utf-8")) > CARD_LIMIT:
            return fallback
        items = json.loads(payload, object_pairs_hook=unique_pairs)
    except (ValueError, RecursionError):
        return fallback
    if not isinstance(items, list) or not 2 <= len(items) <= GROUP_LIMIT:
        return fallback
    articles = []
    identities = set()
    for item in items:
        if (not isinstance(item, dict) or item.keys() != {"title", "url"}
                or not text_field(item["title"], 500) or not text_field(item["url"], 4096)):
            return fallback
        article = normalize_article(username, nickname, timestamp, item["title"], item["url"])
        if article is None or article[0] in identities or (not articles and article != first):
            return fallback
        identities.add(article[0])
        articles.append(article)
    return articles


def validate_endpoint(endpoint):
    if endpoint is None or not endpoint.isascii() or any(ord(char) <= 32 or ord(char) == 127 for char in endpoint):
        raise ConfigError("必须显式配置可信内网 endpoint。")
    try:
        parts = urlsplit(endpoint)
        port = parts.port
    except ValueError:
        raise ConfigError("endpoint 格式无效。") from None
    if (parts.scheme not in {"http", "https"} or not parts.hostname or parts.path != INGEST_PATH
            or any(char in endpoint for char in "@?#\\%") or port == 0):
        raise ConfigError("endpoint 必须是固定的内网 HTTP(S) 接收路径，不带查询参数或凭据。")


class IngestClient:
    def __init__(self, endpoint, token, timeout):
        validate_endpoint(endpoint)
        if not token or "," in token or not re.fullmatch(r"[!-~]{1,4096}", token):
            raise ConfigError("WX_OFFICIAL_INGEST_TOKEN 缺失或无效。")
        self.endpoint = endpoint
        self.token = token
        self.timeout = timeout
        self.opener = build_opener(ProxyHandler({}), NoRedirect())

    def send(self, articles):
        request = Request(self.endpoint, json.dumps({"articles": articles}, ensure_ascii=False).encode("utf-8"),
                          {"Authorization": f"Bearer {self.token}", "Content-Type": "application/json"},
                          method="POST")
        try:
            with self.opener.open(request, timeout=self.timeout) as response:
                body = response.read(BODY_LIMIT + 1)
                if response.length not in (None, 0):
                    raise DeliveryError
        except (OSError, ValueError, HTTPException) as error:
            if isinstance(error, URLError) and hasattr(error, "close"):
                error.close()
            raise DeliveryError from None
        if len(body) > BODY_LIMIT:
            raise DeliveryError
        try:
            result = json.loads(body.decode("utf-8"), object_pairs_hook=unique_pairs)
        except (ValueError, RecursionError):
            raise DeliveryError from None
        if not isinstance(result, dict) or result.get("ok") is not True:
            raise DeliveryError
        inserted, existing, returned = (result.get(key) for key in ("inserted", "existing", "articles"))
        if (type(inserted) is not int or type(existing) is not int or inserted < 0 or existing < 0
                or inserted + existing != len(articles) or not isinstance(returned, list)
                or len(returned) != len(articles)):
            raise DeliveryError
        for article in returned:
            if (not isinstance(article, dict) or not text_field(article.get("appmsgid"), 50)
                    or not article["appmsgid"].strip() or type(article.get("inserted")) is not bool):
                raise DeliveryError
        if sum(article["inserted"] for article in returned) != inserted:
            raise DeliveryError
        if len({article["appmsgid"] for article in returned}) != len(articles):
            raise DeliveryError
        return inserted, existing


def read_only(path):
    connection = sqlite3.connect(f"{path.as_uri()}?mode=ro", uri=True, isolation_level=None)
    connection.execute("PRAGMA query_only=ON")
    connection.execute("PRAGMA trusted_schema=OFF")
    return connection


def open_state(path, source_path, since, dry_run):
    if dry_run and not path.exists():
        return None
    connection = read_only(path) if dry_run else sqlite3.connect(path, isolation_level=None)
    try:
        state_id = connection.execute("PRAGMA application_id").fetchone()[0]
        if state_id == 0 and not dry_run:
            with connection:
                connection.execute("BEGIN IMMEDIATE")
                state_id = connection.execute("PRAGMA application_id").fetchone()[0]
                if state_id == 0 and not connection.execute("SELECT 1 FROM sqlite_schema LIMIT 1").fetchone():
                    connection.execute("CREATE TABLE config (source TEXT NOT NULL, since INTEGER NOT NULL)")
                    connection.execute("CREATE TABLE cursors (username TEXT PRIMARY KEY, local_id INTEGER NOT NULL)")
                    connection.execute("CREATE TABLE sent (identity BLOB PRIMARY KEY) WITHOUT ROWID")
                    connection.execute("INSERT INTO config VALUES (?, ?)", (str(source_path), since))
                    connection.execute(f"PRAGMA application_id={STATE_ID}")
                    state_id = STATE_ID
        if (state_id != STATE_ID or connection.execute("SELECT source, since FROM config").fetchall()
                != [(str(source_path), since)]):
            raise ConfigError("状态库格式、源路径或 --since 不匹配；回填请使用新的状态路径。")
    except BaseException:
        connection.close()
        raise
    return connection


def scan_page(source, state, client, username, nickname, since, limit, counts, previewed):
    cursor = state.execute("SELECT local_id FROM cursors WHERE username = ?", (username,)).fetchone() if state else None
    rows = source.execute(SCAN_SQL, (username, username, cursor[0] if cursor else 0, limit, since,
                                    MAX_TIMESTAMP, username)).fetchall()
    counts.scanned += len(rows)
    counts.full_pages += len(rows) == limit
    chosen = {}
    for local_id, timestamp, content in rows:
        articles = parse_articles(username, nickname, timestamp, content)
        if not articles:
            continue
        counts.matched += 1
        for key, article in articles:
            if key in chosen or key in previewed or (state and state.execute("SELECT 1 FROM sent WHERE identity = ?", (key,)).fetchone()):
                counts.duplicates += 1
            else:
                chosen[key] = article
    counts.ready += len(chosen)
    if client is None:
        previewed.update(chosen)
        return 0, 0
    if not rows:
        return 0, 0
    inserted = existing = 0
    batch = list(chosen.values())
    for offset in range(0, len(batch), BATCH_LIMIT):
        batch_inserted, batch_existing = client.send(batch[offset:offset + BATCH_LIMIT])
        inserted += batch_inserted
        existing += batch_existing
    state.executemany("INSERT INTO sent VALUES (?)", ((key,) for key in chosen))
    state.execute("INSERT INTO cursors VALUES (?, ?) ON CONFLICT(username) DO UPDATE SET local_id=excluded.local_id",
                  (username, rows[-1][0]))
    return inserted, existing


def run_pass(source, state, client, allowlist, since, limit, stopping):
    counts = Counts()
    previewed = set()
    for username, nickname in allowlist.items():
        if stopping():
            break
        try:
            if client is None:
                inserted, existing = scan_page(source, state, client, username, nickname, since, limit, counts, previewed)
            else:
                with state:
                    state.execute("BEGIN IMMEDIATE")
                    inserted, existing = scan_page(source, state, client, username, nickname, since, limit, counts, previewed)
        except DeliveryError:
            counts.failed += 1
        else:
            counts.inserted += inserted
            counts.existing += existing
    return counts


def arguments(argv):
    parser = ArgumentParser(description="从显式白名单公众号同步文章；只读源库。")
    parser.add_argument("--db", type=Path, required=True)
    parser.add_argument("--allowlist", type=Path, required=True)
    parser.add_argument("--state", type=Path, required=True)
    parser.add_argument("--since", type=int, required=True, help="包含端点的 Unix 秒")
    parser.add_argument("--endpoint", help=f"内网 HTTP(S) URL，路径必须为 {INGEST_PATH}")
    parser.add_argument("--scan-limit", type=int, default=50, help="每账号每轮读取行数，默认 50")
    parser.add_argument("--timeout", type=int, default=10, help="网络阻塞超时秒数，默认 10")
    parser.add_argument("--interval", type=int, default=60, help="循环空闲或失败时等待秒数，默认 60")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--dry-run", action="store_true")
    mode.add_argument("--loop", action="store_true")
    args = parser.parse_args(argv)
    if not (0 <= args.since <= MAX_TIMESTAMP and 1 <= args.scan_limit <= 50
            and 1 <= args.timeout <= 120 and 1 <= args.interval <= 86400):
        raise ConfigError("时间、扫描上限、超时或循环间隔超出范围。")
    return args


def main(argv=None):
    try:
        args = arguments(argv)
        db_path, state_path, list_path = (path.resolve() for path in (args.db, args.state, args.allowlist))
        suffixes = ("-journal", "-wal", "-shm")
        protected_paths = [db_path, list_path, *(Path(f"{db_path}{suffix}").resolve() for suffix in suffixes)]
        state_paths = [state_path, *(Path(f"{state_path}{suffix}").resolve() for suffix in suffixes)]
        if any(candidate == path or (candidate.exists() and path.exists() and candidate.samefile(path))
               for candidate in state_paths for path in protected_paths):
            raise ConfigError("状态库路径必须独立于源库、其辅助文件和白名单。")
        allowlist = load_allowlist(list_path)
        client = None if args.dry_run else IngestClient(args.endpoint, os.environ.get("WX_OFFICIAL_INGEST_TOKEN"), args.timeout)
    except ConfigError as error:
        print(error, file=sys.stderr)
        return 2
    except (OSError, ValueError, RuntimeError):
        print("无法读取配置；检查路径、权限和 JSON 格式。", file=sys.stderr)
        return 2

    stop_requested = False

    def request_stop(signum, frame):
        nonlocal stop_requested
        stop_requested = True

    def stopping():
        return stop_requested

    signal.signal(signal.SIGINT, request_stop)
    signal.signal(signal.SIGTERM, request_stop)
    os.umask(0o077)
    state = None
    try:
        with closing(read_only(db_path)) as source:
            primary_key = {column[1]: column[5] for column in source.execute("PRAGMA table_info(messages)") if column[5]}
            if primary_key != {"username": 1, "local_id": 2}:
                raise ConfigError("采集库必须有 (username, local_id) 主键，避免全库扫描。")
            state = open_state(state_path, db_path, args.since, args.dry_run)
            last_empty_log = None
            while not stopping():
                counts = run_pass(source, state, client, allowlist, args.since, args.scan_limit, stopping)
                should_log = True
                if counts.scanned or counts.failed:
                    last_empty_log = None
                elif args.loop:
                    now = time.monotonic()
                    should_log = last_empty_log is None or now - last_empty_log >= EMPTY_LOG_INTERVAL
                    if should_log:
                        last_empty_log = now
                if should_log:
                    print(" ".join(f"{name}={value}" for name, value in vars(counts).items()), flush=True)
                    if not counts.scanned and not stopping():
                        print("未读到新增白名单记录；检查白名单是否匹配，或游标是否已追平。", flush=True)
                    elif counts.scanned and not counts.matched:
                        print("本轮白名单记录无符合要求的文章卡片。", flush=True)
                if counts.failed:
                    print("接收端请求或回执校验失败；失败页未确认，将从原游标重试。", file=sys.stderr, flush=True)
                if not args.loop:
                    return int(counts.failed > 0)
                if counts.failed or not counts.full_pages:
                    deadline = time.monotonic() + args.interval
                    while not stopping() and (remaining := deadline - time.monotonic()) > 0:
                        time.sleep(min(remaining, 0.25))
    except ConfigError as error:
        print(error, file=sys.stderr)
        return 2
    except (sqlite3.Error, OSError, ValueError):
        print("无法处理本地 SQLite；检查表结构、状态路径和权限。", file=sys.stderr)
        return 1
    finally:
        if state is not None:
            state.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
