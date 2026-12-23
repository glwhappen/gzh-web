"""用途：验证公众号桥的解析、范围限制、交付重试和断点恢复。
用法：python3 -B -m unittest discover -s scripts -p test_wx_official_bridge.py -v
入参：无；仅使用临时 SQLite、临时白名单和本地 HTTP 假端点。
出参：unittest 测试结果与退出码；不访问生产或原文。
依赖：Python 3.10+ 标准库，SQLite 3.35+。
关键词：公众号、桥接、临时数据库、假端点、回归测试。
更新：2026-11-30，增加 v1 图文组和多批重放覆盖。
"""

from contextlib import closing, redirect_stderr, redirect_stdout
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from io import StringIO
import json
import os
from pathlib import Path
import signal
import sqlite3
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from unittest.mock import patch

import wx_official_bridge as bridge


ACCOUNT = "gh_123456abcdef"
SECOND = "gh_abcdef123456"
TOKEN = "local-test-token"
SINCE = 1760000000
URL = "http://mp.weixin.qq.com/s?__biz=MzIxMjM%3D&mid=2247000001&idx=1&sn=" + "e" * 32


def card(url=URL, title="测试标题"):
    return f"[链接] {title}\n内部简介不发送\n{url}"


def group_items(count, local_id=1):
    url = URL.replace("2247000001", str(2247000000 + local_id))
    return [{"title": f"文章 {local_id}-{index}", "url": url.replace("idx=1", f"idx={index}")}
            for index in range(1, count + 1)]


def group_card(items):
    head = items[0]
    return f"[链接] {head['title']}\n{head['url']}\n[公众号图文组:v1] " + json.dumps(items, ensure_ascii=False)


class FakeIngest(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_POST(self):
        data = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        self.server.requests.append((self.path, self.headers.get("Authorization"), data))
        status, headers, result = self.server.respond(data["articles"])
        body = result if isinstance(result, bytes) else json.dumps(result).encode()
        try:
            self.send_response(status)
            for key, value in headers.items():
                self.send_header(key, value)
            if "Content-Length" not in headers:
                self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError):
            pass

    do_GET = do_POST


def receipt(articles, inserted=True):
    return {"ok": True, "inserted": len(articles) if inserted else 0,
            "existing": 0 if inserted else len(articles),
            "articles": [{"appmsgid": str(index), "inserted": inserted} for index in range(len(articles))]}


class BridgeTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        root = Path(directory.name)
        self.db = root / "monitor db?#.sqlite"
        self.state = root / "bridge.sqlite"
        self.allowlist = root / "accounts.json"
        self.configure({ACCOUNT: "配置昵称"})
        with closing(sqlite3.connect(self.db)) as conn, conn:
            conn.execute("CREATE TABLE messages (username TEXT, local_id INTEGER, local_type INTEGER, "
                         "create_time INTEGER, is_sender INTEGER, content TEXT, PRIMARY KEY(username,local_id))")
            conn.execute("CREATE TABLE sessions (username TEXT, display TEXT)")
            conn.execute("INSERT INTO sessions VALUES (?, '备注昵称')", (ACCOUNT,))
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), FakeIngest)
        self.server.requests = []
        self.server.respond = lambda articles: (200, {}, receipt(articles))
        thread = threading.Thread(target=self.server.serve_forever, kwargs={"poll_interval": 0.02})
        thread.start()
        self.addCleanup(thread.join)
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)
        self.endpoint = f"http://127.0.0.1:{self.server.server_port}{bridge.INGEST_PATH}"

    def configure(self, entries):
        self.allowlist.write_text(json.dumps(entries), encoding="utf-8")

    def add_row(self, local_id, content, username=ACCOUNT, timestamp=SINCE, kind=49, sender=0):
        with closing(sqlite3.connect(self.db)) as conn, conn:
            conn.execute("INSERT INTO messages VALUES (?,?,?,?,?,?)",
                         (username, local_id, kind, timestamp, sender, content))

    def command(self, *extra, dry=False, state=None, since=SINCE):
        mode = ["--dry-run"] if dry else ["--endpoint", self.endpoint]
        return [sys.executable, "-B", bridge.__file__, "--db", str(self.db), "--allowlist", str(self.allowlist),
                "--state", str(state or self.state), "--since", str(since), *mode, *extra]

    def run_bridge(self, *extra, dry=False, state=None, since=SINCE):
        return subprocess.run(self.command(*extra, dry=dry, state=state, since=since),
                              env={**os.environ, "WX_OFFICIAL_INGEST_TOKEN": "" if dry else TOKEN},
                              text=True, capture_output=True, timeout=8)

    def cursors(self):
        with closing(sqlite3.connect(self.state)) as conn:
            return dict(conn.execute("SELECT username, local_id FROM cursors"))

    def test_payload_is_allowlisted_and_sanitized(self):
        self.add_row(1, card(URL.replace("&", "&amp;") + "&amp;chksm=1234deadbeef&amp;xtrack=private&amp;scene=4#rd",
                             "标题 &amp; 文章"), kind=(7 << 32) | 49)
        self.add_row(2, card(URL.replace("mid=2247000001", "mid=2247000002")), sender=1)
        self.add_row(3, card(), kind=1)
        self.add_row(4, card(), timestamp=SINCE - 1)
        self.add_row(5, card(), username="someone@chatroom")
        self.add_row(5, card(), username="private_user")
        self.add_row(5, card(), username=SECOND)
        self.add_row(6, card() + "\n" + card(URL.replace("idx=1", "idx=2")))
        self.add_row(7, '<msg><appmsg><title>模板通知</title></appmsg></msg>')
        self.add_row(8, card(title="{{first.DATA}}"))
        result = self.run_bridge()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("scanned=7 matched=1", result.stdout)
        self.assertEqual(self.server.requests, [(bridge.INGEST_PATH, f"Bearer {TOKEN}", {"articles": [{
            "username": ACCOUNT, "nickname": "配置昵称", "title": "标题 & 文章", "publishedAt": SINCE,
            "url": URL.replace("http:", "https:") + "&chksm=1234deadbeef",
        }]})])
        logs = result.stdout + result.stderr
        for secret in ("internal", "xtrack", "private", TOKEN, "标题", "https://", ACCOUNT, "内部简介"):
            self.assertNotIn(secret, logs)

    def test_malformed_or_nonarticle_urls_rejected(self):
        for bad in (URL.replace("mp.weixin.qq.com", "mp.weixin.qq.com.evil.invalid"),
                    URL.replace("mp.weixin.qq.com", "evil@mp.weixin.qq.com"),
                    URL.replace("mp.weixin.qq.com", "mp.weixin.qq.com:443"),
                    URL.replace("/s?", "/mp/template?"), URL.replace("/s?", "/s/short?"),
                    URL.replace("/s?", "/%73?"), URL.replace("http:", "file:"),
                    URL + "&idx=2", URL + "#fragment", URL + "#", URL + "#RD", URL + "#%72d",
                    URL + "#rd#rd", URL + "#rd?x=1", URL + " trailing text", URL[:URL.index("&sn")],
                    URL.replace("idx=1", "idx=0"), URL.replace("mid=2247000001", "mid=001"),
                    URL.replace("__biz=MzIxMjM%3D", "__biz=%0a"), URL.replace("__biz=MzIxMjM%3D", "__biz=abcdx"),
                    URL.replace("sn=", "sn=xyz")):
            with self.subTest(url=bad):
                self.assertIsNone(bridge.parse_article(ACCOUNT, "昵称", SINCE, card(bad)))
        _, article = bridge.parse_article(ACCOUNT, "昵称", SINCE, card(URL.replace("MzIxMjM%3D", "+w==")))
        self.assertIn("__biz=%2Bw%3D%3D", article["url"])
        self.assertIsNone(bridge.parse_article(ACCOUNT, "昵称", SINCE, card(title="a" * 501)))

    def test_dry_run_does_not_write_or_send_and_no_match_is_reported(self):
        self.add_row(1, card(), username=SECOND)
        before = self.db.read_bytes()
        result = self.run_bridge(dry=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("检查白名单是否匹配", result.stdout)
        self.assertEqual(self.db.read_bytes(), before)
        self.add_row(1, card())
        before = self.db.read_bytes()
        result = self.run_bridge(dry=True)
        self.assertIn("ready=1", result.stdout)
        self.assertFalse(self.state.exists())
        self.assertEqual(self.server.requests, [])
        self.assertEqual(self.db.read_bytes(), before)
        self.assertEqual(self.run_bridge().returncode, 0)
        self.assertEqual(self.db.read_bytes(), before)
        self.add_row(2, card(URL.replace("idx=1", "idx=2")))
        before = self.db.read_bytes()
        state_before = self.state.read_bytes()
        self.assertIn("ready=1", self.run_bridge(dry=True).stdout)
        self.assertEqual(self.state.read_bytes(), state_before)
        self.assertEqual(len(self.server.requests), 1)
        self.assertEqual(self.db.read_bytes(), before)
        self.assertEqual(list(self.db.parent.glob("*-journal")), [])

    def test_loop_throttles_empty_passes_but_logs_activity_and_failures(self):
        elapsed = 0
        handlers = {}
        log = StringIO()
        errors = StringIO()

        def tick(_seconds):
            nonlocal elapsed
            elapsed += 20

        def simulate_pass(*args):
            if elapsed == 920:
                return bridge.Counts(scanned=1, matched=1, ready=1, inserted=1)
            if elapsed == 980:
                return bridge.Counts(failed=1)
            if elapsed == 1000:
                handlers[signal.SIGTERM](signal.SIGTERM, None)
                return bridge.Counts(scanned=2)
            return bridge.Counts()

        with (patch.dict(os.environ, {"WX_OFFICIAL_INGEST_TOKEN": TOKEN}),
              patch.object(bridge.os, "umask"), patch.object(bridge.signal, "signal", handlers.__setitem__),
              patch.object(bridge.time, "monotonic", lambda: elapsed), patch.object(bridge.time, "sleep", tick),
              patch.object(bridge, "run_pass", side_effect=simulate_pass) as run_pass,
              redirect_stdout(log), redirect_stderr(errors)):
            self.assertEqual(bridge.main(self.command("--loop", "--interval", "20")[3:]), 0)
        self.assertEqual(run_pass.call_count, 51)
        lines = log.getvalue().splitlines()
        stats = [line for line in lines if line.startswith("scanned=")]
        self.assertEqual(len(stats), 6)
        self.assertEqual(sum(line.startswith("scanned=0") and " failed=0 " in line for line in stats), 3)
        self.assertRegex(stats[2], r"(^| )inserted=[1-9]")
        self.assertIn(" failed=1 ", stats[4])
        self.assertTrue(stats[5].startswith("scanned=2 "))
        self.assertEqual(sum("游标是否已追平" in line for line in lines), 4)
        self.assertIn("失败页未确认", errors.getvalue())

    def test_dedup_persists_and_multi_article_identity_keeps_idx(self):
        self.add_row(1, card())
        self.add_row(2, card(URL.replace("%3D", "") + "&xtrack=ignored#rd"))
        self.add_row(3, card(URL.replace("idx=1", "idx=2")))
        self.assertIn("inserted=1", self.run_bridge("--scan-limit", "1").stdout)
        self.assertIn("duplicates=1 ready=1", self.run_bridge().stdout)
        self.assertEqual(self.cursors(), {ACCOUNT: 3})
        self.assertIn("scanned=0", self.run_bridge().stdout)
        self.assertEqual(len(self.server.requests), 2)
        self.assertIn("idx=2", self.server.requests[-1][2]["articles"][0]["url"])

    def test_group_sends_unique_items_in_order_with_message_time(self):
        items = group_items(3)
        self.add_row(1, card(**items[0]), timestamp=SINCE)
        items[1]["url"] += "&xtrack=private&scene=4#rd"
        content = group_card(items)
        content = content.replace(items[0]["url"] + "\n", items[0]["url"].replace("&", "&amp;") + "#rd\n", 1)
        self.add_row(2, content, timestamp=SINCE + 10)

        preview = self.run_bridge(dry=True)
        self.assertEqual(preview.returncode, 0, preview.stderr)
        self.assertIn("scanned=2 matched=2 duplicates=1 ready=3", preview.stdout)
        self.assertEqual(self.server.requests, [])
        self.assertFalse(self.state.exists())
        self.assertIn("inserted=1", self.run_bridge("--scan-limit", "1").stdout)
        result = self.run_bridge()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("scanned=1 matched=1 duplicates=1 ready=2 inserted=2", result.stdout)
        outgoing = self.server.requests[1][2]["articles"]
        self.assertEqual(outgoing, [{"username": ACCOUNT, "nickname": "配置昵称", "title": item["title"],
                                     "url": item["url"].split("&xtrack=")[0].replace("http:", "https:"),
                                     "publishedAt": SINCE + 10} for item in items[1:]])
        self.assertNotIn("xtrack", result.stdout + result.stderr)
        self.assertEqual(self.cursors(), {ACCOUNT: 2})

    def test_malformed_groups_only_allow_valid_legacy_head(self):
        items = group_items(3)
        head = f"[链接] {items[0]['title']}\n{items[0]['url']}"
        good = json.dumps(items)
        head_json = json.dumps(items[0])
        invalid = {
            "duplicate first identity": json.dumps([items[0], items[1], {**items[0], "url": items[0]["url"] + "#rd"}]),
            "duplicate key": good.replace(head_json, head_json[:-1] + ', "title": "duplicate"}', 1),
            "wrong first order": json.dumps([items[1], items[0], items[2]]),
            "wrong first title": json.dumps([{**items[0], "title": "另一个标题"}, *items[1:]]),
            "wrong first sn": good.replace("e" * 32, "d" * 32, 1),
            "extra field": json.dumps([*items[:2], {**items[2], "digest": "never send"}]),
            "wrong field type": json.dumps([*items[:2], {**items[2], "title": 123}]),
            "bad tail URL": json.dumps([*items[:2], {**items[2], "url": "https://untrusted.invalid/s"}]),
            "bad tail title": json.dumps([*items[:2], {**items[2], "title": "<msg>原始 XML</msg>"}]),
            "long title": json.dumps([*items[:2], {**items[2], "title": "a" * 501}]),
            "too many items": json.dumps(group_items(9)),
            "only one item": json.dumps(items[:1]),
            "non-array": json.dumps(items[0]),
            "bad JSON": good[:-1],
            "multiline": good.replace(", ", ",\n", 1),
            "not last line": good + "\n追踪信息",
            "second marker": good + "\n[公众号图文组:v1] " + good,
            "oversized envelope": good + " " * 16384,
        }
        legacy = [bridge.parse_article(ACCOUNT, "昵称", SINCE, head)]
        for reason, payload in invalid.items():
            with self.subTest(reason=reason):
                self.assertEqual(bridge.parse_articles(ACCOUNT, "昵称", SINCE,
                                                       head + "\n[公众号图文组:v1] " + payload), legacy)
        self.assertEqual(bridge.parse_articles(ACCOUNT, "昵称", SINCE,
                                               "<msg>XML</msg>\n[公众号图文组:v1] " + good), [])

    def test_expanded_page_batches_in_order_and_advances_by_message(self):
        for local_id in range(1, 53):
            self.add_row(local_id, group_card(group_items(2, local_id)))
        result = self.run_bridge()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("scanned=50 matched=50 duplicates=0 ready=100 inserted=100", result.stdout)
        self.assertEqual(self.cursors(), {ACCOUNT: 50})
        result = self.run_bridge()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("scanned=2 matched=2 duplicates=0 ready=4 inserted=4", result.stdout)
        batches = [request[2]["articles"] for request in self.server.requests]
        self.assertEqual([len(batch) for batch in batches], [50, 50, 4])
        self.assertEqual([article["title"] for batch in batches for article in batch],
                         [item["title"] for local_id in range(1, 53) for item in group_items(2, local_id)])
        self.assertEqual(self.cursors(), {ACCOUNT: 52})

    def test_later_batch_failure_replays_whole_page(self):
        for local_id in range(1, 8):
            self.add_row(local_id, group_card(group_items(8, local_id)))

        def respond(articles):
            call = len(self.server.requests)
            if call == 2:
                return 503, {}, {"ok": False}
            return 200, {}, receipt(articles, inserted=call != 3)

        self.server.respond = respond
        result = self.run_bridge()
        self.assertEqual(result.returncode, 1, result.stdout)
        self.assertIn("ready=56 inserted=0 existing=0 failed=1", result.stdout)
        self.assertEqual(self.cursors(), {})
        with closing(sqlite3.connect(self.state)) as conn:
            self.assertEqual(conn.execute("SELECT count(*) FROM sent").fetchone(), (0,))
        result = self.run_bridge()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("ready=56 inserted=6 existing=50 failed=0", result.stdout)
        self.assertEqual([len(request[2]["articles"]) for request in self.server.requests], [50, 6, 50, 6])
        self.assertEqual(self.server.requests[:2], self.server.requests[2:])
        self.assertEqual(self.cursors(), {ACCOUNT: 7})
        with closing(sqlite3.connect(self.state)) as conn:
            self.assertEqual(conn.execute("SELECT count(*) FROM sent").fetchone(), (56,))

    def test_batch_and_indexed_page_limits(self):
        for local_id in range(1, 52):
            self.add_row(local_id, card(URL.replace("2247000001", str(2247000000 + local_id))))
        self.assertIn("scanned=50", self.run_bridge().stdout)
        self.assertEqual(self.cursors(), {ACCOUNT: 50})
        self.assertIn("scanned=1", self.run_bridge().stdout)
        self.assertEqual([len(request[2]["articles"]) for request in self.server.requests], [50, 1])
        with closing(bridge.read_only(self.db)) as conn:
            plan = conn.execute("EXPLAIN QUERY PLAN " + bridge.SCAN_SQL,
                                (ACCOUNT, ACCOUNT, 0, 50, SINCE, bridge.MAX_TIMESTAMP, ACCOUNT)).fetchall()
            self.assertEqual(sum("SEARCH messages USING INDEX" in row[3] for row in plan), 2, plan)
            with self.assertRaises(sqlite3.OperationalError):
                conn.execute("DELETE FROM messages")

    def test_invalid_receipts_retry_same_page(self):
        self.add_row(1, card())
        malformed = [b"not json", b'{"ok":true,"ok":false}', {"ok": False},
                     {"ok": True, "inserted": 1, "existing": 0, "articles": []},
                     {"ok": True, "inserted": True, "existing": 0, "articles": [{"appmsgid": "1", "inserted": True}]},
                     {"ok": True, "inserted": 1, "existing": 0, "articles": [{"appmsgid": "1", "inserted": False}]},
                     {"ok": True, "inserted": 1, "existing": 0, "articles": [{"appmsgid": "", "inserted": True}]},
                     b"x" * (bridge.BODY_LIMIT + 1)]
        for outcome in malformed:
            self.server.respond = lambda articles: (200, {}, outcome)
            result = self.run_bridge()
            self.assertEqual(result.returncode, 1, result.stdout)
            self.assertIn("failed=1", result.stdout)
            self.assertEqual(self.cursors(), {})
        self.server.respond = lambda articles: (200, {"Content-Length": "999"}, receipt(articles))
        self.assertEqual(self.run_bridge().returncode, 1)
        self.assertEqual(self.cursors(), {})
        self.server.respond = lambda articles: (200, {}, receipt(articles, inserted=False))
        self.assertIn("inserted=0 existing=1 failed=0", self.run_bridge().stdout)
        self.assertEqual(self.cursors(), {ACCOUNT: 1})
        self.assertTrue(all(request == self.server.requests[0] for request in self.server.requests))

    def test_timeout_and_redirect_never_confirm(self):
        self.add_row(1, card())

        def slow_response(articles):
            time.sleep(1.3)
            return 200, {}, receipt(articles)

        self.server.respond = slow_response
        result = self.run_bridge("--timeout", "1")
        self.assertEqual(result.returncode, 1, result.stdout)
        self.assertEqual(self.cursors(), {})
        for status in (302, 307, 308):
            self.server.respond = lambda articles: (status, {"Location": "/should-not-follow"}, {})
            self.assertEqual(self.run_bridge().returncode, 1)
        self.assertEqual(self.cursors(), {})
        self.assertEqual([request[0] for request in self.server.requests], [bridge.INGEST_PATH] * 4)

    def test_signal_between_post_and_receipt_preserves_acknowledged_page(self):
        self.add_row(1, card())
        self.add_row(2, card(URL.replace("idx=1", "idx=2")))
        received = threading.Event()
        release = threading.Event()

        def delayed_response(articles):
            received.set()
            release.wait(5)
            return 200, {}, receipt(articles)

        self.server.respond = delayed_response
        with subprocess.Popen(self.command("--loop", "--scan-limit", "1"), stdout=subprocess.PIPE,
                              stderr=subprocess.PIPE, text=True,
                              env={**os.environ, "WX_OFFICIAL_INGEST_TOKEN": TOKEN}) as process:
            try:
                self.assertTrue(received.wait(3))
                process.send_signal(signal.SIGTERM)
                release.set()
                stdout, stderr = process.communicate(timeout=5)
                self.assertEqual(process.returncode, 0, stderr)
                self.assertIn("inserted=1", stdout)
            finally:
                release.set()
                if process.poll() is None:
                    process.kill()
        self.assertEqual(self.cursors(), {ACCOUNT: 1})
        self.assertEqual(len(self.server.requests), 1)
        self.assertIn("inserted=1", self.run_bridge().stdout)
        self.assertEqual(self.cursors(), {ACCOUNT: 2})

    def test_forced_exit_before_ack_retries(self):
        self.add_row(1, card())
        received = threading.Event()
        release = threading.Event()

        def block_response(articles):
            received.set()
            release.wait(5)
            return 200, {}, receipt(articles)

        self.server.respond = block_response
        with subprocess.Popen(self.command(), stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
                              env={**os.environ, "WX_OFFICIAL_INGEST_TOKEN": TOKEN}) as process:
            try:
                self.assertTrue(received.wait(3))
            finally:
                process.kill()
                process.communicate(timeout=5)
                release.set()
        self.assertEqual(self.cursors(), {})
        self.server.respond = lambda articles: (200, {}, receipt(articles, inserted=False))
        self.assertIn("existing=1", self.run_bridge().stdout)
        self.assertEqual(self.cursors(), {ACCOUNT: 1})
        self.assertEqual(self.server.requests[0], self.server.requests[1])

    def test_new_allowlist_and_backfill(self):
        self.add_row(1, "待补全的旧行")
        self.add_row(2, card(), username=SECOND)
        self.assertIn("ready=0", self.run_bridge().stdout)
        with closing(sqlite3.connect(self.db)) as conn, conn:
            conn.execute("UPDATE messages SET content=? WHERE username=? AND local_id=1",
                         (card(URL.replace("idx=1", "idx=2")), ACCOUNT))
        self.configure({ACCOUNT: "配置昵称", SECOND: "第二个配置昵称"})
        self.assertIn("ready=1", self.run_bridge().stdout)
        self.assertEqual(self.server.requests[-1][2]["articles"][0]["username"], SECOND)
        self.assertEqual(self.run_bridge(since=SINCE - 1).returncode, 2)
        self.assertIn("ready=2", self.run_bridge(state=self.state.with_name("backfill.sqlite"), since=SINCE - 1).stdout)

    def test_invalid_config_does_not_access_source_or_endpoint(self):
        for entries in ({}, {"friend": "不是公众号"}, {ACCOUNT: "bad\nname"}):
            self.configure(entries)
            result = self.run_bridge()
            self.assertEqual(result.returncode, 2)
            self.assertFalse(self.state.exists())
        self.configure({ACCOUNT: "配置昵称"})
        self.assertEqual(self.run_bridge(state=self.db).returncode, 2)
        self.assertEqual(self.run_bridge(state=Path(f"{self.db}-wal")).returncode, 2)
        self.assertEqual(self.run_bridge("--endpoint", self.endpoint + "?secret=no").returncode, 2)
        with patch.dict(os.environ, {"WX_OFFICIAL_INGEST_TOKEN": ""}):
            result = subprocess.run(self.command(), text=True, capture_output=True, timeout=8)
        self.assertEqual(result.returncode, 2)
        self.assertFalse(self.state.exists())
        self.assertEqual(self.server.requests, [])


if __name__ == "__main__":
    unittest.main()
