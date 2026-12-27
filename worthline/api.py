"""Local-only HTTP API and the packaged React client."""

from __future__ import annotations

import os
import sys
from contextlib import asynccontextmanager, contextmanager
from decimal import DecimalException
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from starlette.concurrency import run_in_threadpool

from . import (
    VERSION,
    ai_provider,
    ai_reports,
    ai_settings,
    backup_status,
    books,
    card_budget,
    checklist,
    crypto_ledger,
    crypto_sheet,
    crypto_table,
    currencies,
    current_sheet,
    evidence,
    exports,
    insights,
    ledger,
    locations,
    messages,
    migration,
    pricing,
    reports,
    risk,
    scenarios,
    sheet_labels,
    sheets,
    specials,
    timeline,
)
from .commands import BookCommands
from .common import Issue, check, day, dec, today
from .runtime import IDLE, Runtime, settings
from .store import MAX_SIZE, login_name

UPLOAD_LIMITS = {
    "/api/restore": MAX_SIZE + 4096,
    "/api/mutate/evidence": 6 * 1024 * 1024,
    "/api/import": sheets.LIMIT,
    "/api/crypto/preview": sheets.LIMIT,
}


def token(request):
    return request.headers.get("authorization", "").removeprefix("Bearer ")


def json_error(req, msg, code=422):
    return JSONResponse(
        {"error": messages.english(msg) if messages.requested(req) else msg}, status_code=code
    )


def payload(data, filename, kind="application/octet-stream"):
    return Response(
        data, media_type=kind, headers={"Content-Disposition": f'attachment; filename="{filename}"'}
    )


def app_root():
    return Path(os.environ.get("LOCALAPPDATA") or Path.home() / ".local" / "share") / "Worthline"


def stats(book):
    return {"counts": book.counts(), "reports": reports.catalog(book)[:3], "rev": book.rev}


def create_app(root=None, *, offline=False, dist=None, port=8765, dev=False):
    runtime = Runtime(Path(root) if root else app_root(), offline=offline)
    commands = BookCommands(runtime)

    @asynccontextmanager
    async def lifespan(app):
        runtime.start()
        try:
            yield
        finally:
            runtime.shutdown()

    app = FastAPI(
        title="Worthline",
        version=VERSION,
        lifespan=lifespan,
        docs_url=None,
        redoc_url=None,
        openapi_url=None,
    )
    app.state.runtime = runtime
    app.state.exit_launcher = None
    app.state.build = ""
    app.state.pages = None
    hosts = {f"127.0.0.1:{port}", f"localhost:{port}"}
    if dev:
        hosts.add("127.0.0.1:5173")

    @app.middleware("http")
    async def local(req, call):
        host = req.headers.get("host", "")
        if host not in hosts or (req.headers.get("origin") and req.headers["origin"] != "http://" + host):
            return json_error(req, "只接受本机同源访问", 403)
        if req.url.path.startswith("/api/") and req.headers.get("x-worthline") != "local":
            return json_error(req, "请从 Worthline 打开账本", 403)
        if req.method not in ("GET", "HEAD"):
            limit = UPLOAD_LIMITS.get(req.url.path, 1024 * 1024)
            size = req.headers.get("content-length", "")
            if (
                not size.isdigit()
                or len(size) > 10
                or int(size) > limit
                or "transfer-encoding" in req.headers
            ):
                return json_error(req, "请求内容过大或不完整", 413)
        response = await call(req)
        response.headers.update(
            {
                "Cache-Control": "no-store",
                "X-Content-Type-Options": "nosniff",
                "Referrer-Policy": "no-referrer",
                "X-Frame-Options": "DENY",
                "Cross-Origin-Resource-Policy": "same-origin",
                "Content-Security-Policy": "default-src 'self'; connect-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:",
            }
        )
        return response

    @app.exception_handler(Issue)
    async def issue(req, exc):
        return json_error(req, exc.message, exc.status)

    @app.exception_handler(RequestValidationError)
    async def invalid(req, exc):
        return json_error(req, "请求格式不正确")

    async def invalid_type(req, exc):
        return json_error(req, "请检查输入字段、日期或数据类型")

    for kind in (ValueError, KeyError, TypeError, AttributeError, DecimalException):
        app.add_exception_handler(kind, invalid_type)

    @app.exception_handler(OSError)
    async def storage_error(req, exc):
        return json_error(req, "本机文件读写失败，请检查目录权限和磁盘空间", 507)

    @contextmanager
    def session(request):
        with runtime.lock:
            v = runtime.require(token(request))
            yield v, v.ledger

    @app.get("/api/status")
    def status(request: Request):
        with runtime.lock:
            runtime.expire()
            unlocked = bool(runtime.token and token(request) == runtime.token)
            return {
                "version": VERSION,
                "build": app.state.build,
                "exists": bool(runtime.storage_error or runtime.has_book),
                "storageError": runtime.storage_error,
                "needsAccount": runtime.needs_account,
                "canAddAccount": bool(runtime.profiles),
                "launcher": app.state.exit_launcher is not None,
                "today": today(),
                "idle": runtime.idle_limit if unlocked else IDLE,
                "offline": runtime.offline,
                "unlocked": unlocked,
            }

    @app.post("/api/auth")
    def auth(request: Request, data: dict):
        with runtime.lock:
            return runtime.auth(data, english=messages.requested(request))

    @app.get("/api/window")
    async def watch_window(request: Request):
        check(app.state.pages is not None, "仅限桌面启动器", 404)
        return await app.state.pages.watch(request)

    @app.post("/api/exit")
    def exit_launcher(request: Request, data: dict):
        with runtime.lock:
            check(app.state.exit_launcher is not None, "请在启动器中使用此功能", 404)
            check(data.get("confirm") is True, "请确认退出")
            runtime.expire()
            if runtime.token:
                check(token(request) == runtime.token, "账本仍在使用，请先登录或在原窗口退出", 409)
            runtime.end()
            app.state.exit_launcher()
            return {"ok": True}

    @app.post("/api/lock")
    def lock(request: Request):
        with session(request):
            runtime.end()
        return {"ok": True}

    @app.post("/api/ping")
    def ping(request: Request, data: dict):
        with session(request) as (v, b):
            if data.get("activity"):
                runtime.heart(data.get("visible", False))
            elif data.get("visible"):
                runtime.seen()
            return {
                "rev": b.rev,
                "aiRevision": runtime.ai.revision,
                "today": today(),
                "market": runtime.status(),
                "warning": v.warning,
            }

    @app.get("/api/state")
    def state(request: Request, scope: str = "main"):
        with session(request) as (v, b):
            on = today()
            inputs = ledger.ValuationInputs(b)
            plans = b.all("plan")
            catalog = books.state(b, positions=inputs.positions, plans=plans)
            if scope not in catalog["scopes"] and scope in catalog["bookNames"]:
                scope = next(iter(catalog["owners"]))
            balances, events = ledger.balances(b, on, inputs=inputs)
            # A backdated write can change history without changing today's balance.
            # The editor can also open from a special holding outside the selected scope.
            last_write = {o["position"]: o["id"] for o in inputs.observations}
            current = ledger.scope_value(
                balances, on, scope, pricing.latest(b, on, quotes=inputs.quotes), catalog
            )
            history = reports.catalog(b)
            base = next((s for s in history if s["scope"] == scope and s["current"]), None)
            delta = None
            if base and not current["missing"]:
                delta = reports.compare(
                    b.require("snapshot", base["id"]),
                    {**current, "events": events},
                )
            return {
                "version": VERSION,
                "demo": not v.root,
                "today": on,
                "rev": b.rev,
                "aiRevision": runtime.ai.revision,
                "current": current,
                "analysis": insights.overview(b, current, inputs=inputs),
                "settings": settings(b),
                "market": runtime.status(),
                "specialLinks": specials.links(b),
                "withReturns": sorted({r["position"] for r in b.all("return_entry")}),
                **catalog,
                **ledger.account_options(b, catalogs=inputs.options),
                "changeTypes": ledger.CHANGE_DIRECTIONS,
                "positions": [ledger.normalize_use(p) for p in inputs.positions],
                "positionBalances": {
                    p["id"]: dict(
                        checked=o["on"],
                        base=dec(value),
                        observation=o["id"],
                        last=last_write[p["id"]],
                        historyRev=p.get("historyRev", 0),
                    )
                    for p, o, value in ledger.editable_balances(b, on, rows=balances)
                },
                "legacyEvents": inputs.events[::-1],
                "drafts": b.all("draft"),
                "checklist": checklist.progress(b, on, balances=balances),
                "reports": history,
                "estimates": b.estimate_points(scope),
                "delta": delta,
                **reports.cash_outlook(current, plans),
                "backups": v.backups()[:60],
                "backupStatus": backup_status.status(b, current["on"]),
                "storage": {
                    **runtime.storage.state(),
                    "username": v.username,
                    "backupTag": runtime.storage.identifier,
                    "canOpen": hasattr(os, "startfile"),
                }
                if v.root
                else None,
                "warning": v.warning,
                "audit": b.recent_audit(),
                "imports": b.import_headers(),
            }

    @app.get("/api/tree-year")
    def tree_year(request: Request, scope: str, on: str, rev: int, market: int):
        with session(request) as (_, b):
            check(rev == b.rev and on == today(), "账本已更新，请刷新后重试", 409)
            check(market == runtime.market_rev, "行情已更新，请刷新后重试", 409)
            return insights.tree_year(b, scope, on)

    @app.get("/api/ai/settings")
    def ai_options(request: Request):
        with session(request) as (v, _):
            return ai_settings.public(ai_settings.read(v))

    @app.post("/api/ai/settings")
    def ai_configure(request: Request, data: dict):
        with session(request) as (v, _):
            return ai_settings.save(v, data)

    @app.get("/api/ai/reports")
    def ai_history(request: Request, scope: str, selected: str = ""):
        with session(request) as (_, book):
            return ai_reports.history(book, scope, selected)

    @app.post("/api/ai/reports/{report_id}/delete")
    def ai_delete(request: Request, report_id: str, data: dict):
        with session(request) as (vault, _):
            ai_reports.delete(vault, data["scope"], report_id)
            runtime.ai.revision += 1
            return {"ok": True}

    @app.post("/api/ai/preview")
    def ai_preview(request: Request, data: dict):
        with session(request) as (vault, _):
            return runtime.ai.preview(vault, data, offline=runtime.offline, market=runtime.market_rev)

    @app.post("/api/ai/discard")
    def ai_discard(request: Request, data: dict):
        with session(request):
            runtime.ai.discard(data.get("previewId"))
            return {"ok": True}

    @app.post("/api/ai/{operation}")
    async def ai_request(operation: str, request: Request, data: dict):
        check(operation in ("models", "test", "analyze"), "未知 AI 操作", 404)

        def prepare():
            with session(request) as (v, _):
                return runtime.ai, runtime.ai.begin(
                    v, data, operation, offline=runtime.offline, market=runtime.market_rev
                )

        analysis, (item, body, header) = await run_in_threadpool(prepare)

        def finish(result):
            with session(request) as (vault, _):
                check(analysis is runtime.ai, "本次登录已结束", 401)
                if header:
                    try:
                        ai_reports.save(vault, header, result["text"])
                    except (OSError, Issue):
                        # A paid generation must remain copyable if the disk is unavailable.
                        return {**result, "unsaved": True}
                    analysis.revision += 1
                return result

        try:
            # Never hold the ledger lock while waiting on the network.
            if operation == "models":
                result = {"models": await ai_provider.list_models(item)}
            else:
                text = await ai_provider.complete(item, body)
                result = {"text": text} if operation == "analyze" else {"ok": True}
            return await run_in_threadpool(finish, result)
        finally:
            with runtime.lock:
                analysis.running = False

    @app.get("/api/checklist")
    def monthly_checklist(request: Request, on: str):
        with session(request) as (_, b):
            return checklist.packet(b, on)

    @app.post("/api/monthly-preview")
    def monthly_preview(request: Request, data: dict):
        with session(request) as (_, b):
            on = day(data["on"])
            key = checklist.proposal_key(data)
            prices = pricing.latest(b, on)
            result = checklist.preview(b, data, prices)
            return {**result, "pin": runtime.pin(prices, on, key)}

    @app.post("/api/monthly-analysis")
    def monthly_analysis(request: Request, data: dict):
        with session(request) as (_, b):
            return insights.monthly(b, data)

    @app.get("/api/special")
    def special(request: Request, scope: str | None = None):
        with session(request) as (_, b):
            on = today()
            data = reports.special_assets(b, on, scope=scope)
            # Spending is only displayed alongside holdings, never included in financial reports.
            for section in data["sections"]:
                if section["kind"] == "budget":
                    section["budget"] = card_budget.summary(b, on, section["id"])
            return {**data, "rev": b.rev}

    @app.get("/api/crypto")
    def crypto(request: Request, scope: str = "main", section: str = specials.CRYPTO):
        with session(request) as (_, b):
            return crypto_ledger.overview(b, scope, section)

    @app.post("/api/analysis")
    def analysis(request: Request, data: dict):
        with session(request) as (_, b):
            on = today()
            check(
                data.get("rev") == b.rev
                and data.get("market") == runtime.market_rev
                and data.get("on", on) == on,
                "账本或行情已更新，请重新读取",
                409,
            )
            scope = data["scope"]
            mode = data.get("mode", "health")
            check(scope in books.names(b), "账本无效")
            if mode == "timeline":
                return timeline.history(b, scope)
            if mode == "attribution":
                return timeline.attribution(b, scope, data["start"], data["end"])
            view = ledger.valuation(b, on, scope)
            if mode == "scenario":
                return scenarios.simulate(view, b.all("plan"), data["scenario"])
            if mode == "matrix":
                return risk.matrix(view, data["row"], data["column"])
            check(mode == "health", "请选择分析内容")
            return risk.analyze(view, risk.preferences(b, scope), days=data.get("days", 30))

    @app.get("/api/currencies")
    def currency_options(request: Request):
        with session(request) as (_, b):
            return currencies.options(b)

    @app.post("/api/currencies/search")
    def currency_search(request: Request, data: dict):
        with session(request):
            check(not runtime.offline, "当前为离线模式")
            check(data.get("confirm") is True, "请确认联网搜索")
        matches = currencies.search(data.get("query"))
        with session(request):
            runtime.previews["currency"] = matches
            return {"matches": matches}

    @app.post("/api/crypto/preview")
    async def crypto_preview(
        request: Request, owner: str, section: str = specials.CRYPTO, fmt: str = "xlsx"
    ):
        with session(request):
            pass
        blob = await request.body()
        tables = await run_in_threadpool(crypto_table.read, blob, fmt)
        with session(request) as (_, b):
            doc = crypto_sheet.mapped_preview(b, owner, section, tables)
            runtime.previews["crypto_import"] = doc
            return messages.preview(request, crypto_sheet.public(doc))

    @app.post("/api/crypto/map")
    def crypto_map(request: Request, data: dict):
        with session(request) as (_, b):
            doc = crypto_sheet.remap(b, runtime.previews.get("crypto_import"), data)
            runtime.previews["crypto_import"] = doc
            return messages.preview(request, crypto_sheet.public(doc))

    @app.post("/api/crypto/order")
    def crypto_order(request: Request, data: dict):
        with session(request) as (_, b):
            return crypto_sheet.order_preview(b, runtime.previews.get("crypto_import"), data)

    @app.get("/api/changes")
    def changes(request: Request, scope: str, start: str = "", end: str = ""):
        with session(request) as (_, b):
            return reports.major_changes(b, scope, start, end)

    @app.get("/api/prices")
    def prices(request: Request, on: str):
        with session(request) as (_, b):
            return pricing.latest(b, day(on))

    @app.get("/api/position/{pid}")
    def position(request: Request, pid: str, full: bool = False):
        with session(request) as (_, b):
            pos = b.require("position", pid)
            inputs = ledger.ValuationInputs(b) if full else None
            return {
                "rev": b.rev,
                "position": ledger.normalize_use(pos),
                "history": ledger.balance_history(b, pid, inputs=inputs),
                "holding": next(
                    (
                        p
                        for p in ledger.all_accounts(b, today(), inputs=inputs)["lines"]
                        if p["id"] == pid
                    ),
                    None,
                )
                if full
                else None,
                "evidence": b.for_position("evidence", pid)[::-1],
            }

    @app.get("/api/evidence")
    def evidence_catalog(request: Request):
        with session(request) as (_, b):
            return evidence.catalog(b)

    @app.get("/api/evidence/{fid}")
    def attachment(request: Request, fid: str):
        with session(request) as (_, b):
            raw, ext = evidence.read(b, fid)
            return payload(raw, "Worthline-evidence-" + fid + ext)

    @app.get("/api/review")
    def review(request: Request, scope: str, on: str, kind: str):
        with session(request) as (_, b):
            view = ledger.valuation(b, day(on), scope)
            key = reports.period_key(scope, on, kind)
            base = next((s for s in reports.catalog(b) if s["period"] == key and s["current"]), None)
            return {
                "view": view,
                "base": base,
                "pin": runtime.pin(view["prices"], on, scope),
                "rev": b.rev,
                "draft": reports.get_draft(b, scope, on, kind),
            }

    @app.post("/api/review/preview")
    def preview(request: Request, data: dict):
        with session(request) as (_, b):
            return reports.preview(b, data, prices=runtime.pinned(data))

    @app.get("/api/snapshot/{sid}")
    def get_snapshot(request: Request, sid: str):
        with session(request) as (_, b):
            snapshot = b.require("snapshot", sid)
            return {**snapshot, "lines": [ledger.normalize_use(p) for p in snapshot["lines"]]}

    @app.get("/api/compare")
    def compare(request: Request, start: str, end: str):
        with session(request) as (_, b):
            return reports.compare(b.require("snapshot", start), b.require("snapshot", end))

    @app.get("/api/batch/{bid}")
    def batch(request: Request, bid: str):
        with session(request) as (_, b):
            return b.require("import", bid)

    @app.post("/api/mutate/{command}")
    def mutate(request: Request, command: str, data: dict):
        with session(request) as (vault, _):
            return commands.execute(vault, command, data)

    @app.post("/api/refresh")
    def refresh(request: Request, data: dict):
        with session(request) as (v, b):
            check(not runtime.offline, "当前为离线模式")
            if data.get("on") and data["on"] != today():
                runtime.backfill(day(data["on"]))
            else:
                for group in ("fx", "coin"):
                    runtime.schedule(group, force=True)
            return runtime.status()

    @app.post("/api/import")
    async def upload(request: Request):
        with session(request):
            pass
        blob = await request.body()

        def parse():
            with session(request) as (_, b):
                doc = migration.preview(b, request.query_params.get("filename", ""), blob)
                if "id" in doc:
                    runtime.previews["commit"] = doc
                else:
                    runtime.previews.pop("commit", None)
                return messages.preview(request, doc)

        return await run_in_threadpool(parse)

    @app.get("/api/blueprint", include_in_schema=False)
    @app.get("/api/template")
    def template(request: Request):
        with session(request) as (_, book):
            return payload(
                current_sheet.generate(book, english=messages.requested(request)),
                "Worthline-accounts-" + today() + ".xlsx",
            )

    @app.post("/api/card-budget/export")
    def export_card_budget(request: Request, data: dict):
        with session(request) as (_, b):
            section = specials.require(b, data.get("section", "cards"), "budget")
            summary = card_budget.summary(b, today(), section["id"])
            tables = exports.card_budget_tables(summary, masked=data.get("full") is not True)
            prefix = "cards"
            if section["id"] != "cards" or section["name"] != "球星卡":
                prefix = "budget"
                tables = {"专项月度记录": tables["球星卡月度记录"], "累计统计": tables["累计统计"]}
            if messages.requested(request):
                tables = sheet_labels.budget(tables)
            return payload(exports.workbook(tables), f"Worthline-{prefix}-{summary['month']}.xlsx")

    @app.post("/api/export")
    def export(request: Request, data: dict):
        with session(request) as (v, b):
            if data.get("snapshot"):
                view = b.require("snapshot", data["snapshot"])
                events = view["events"]
                changes = None
            else:
                view = ledger.valuation(b, today(), data["scope"])
                events = b.all("event")
                changes = reports.major_changes(b, data["scope"])["rows"]
            english = messages.requested(request)
            tables = exports.tables(
                view, events, data.get("full") is not True, changes=changes, english=english
            )
            name = "Worthline-" + view["on"]
            if data.get("format") == "csv":
                return payload(
                    exports.csv_bytes(tables[sheet_labels.label("持仓", english)]),
                    name + ".csv",
                    "text/csv",
                )
            return payload(exports.workbook(tables), name + ".xlsx")

    @app.post("/api/storage")
    def storage(request: Request, data: dict):
        with session(request):
            return runtime.configure(data)

    @app.post("/api/storage/folder")
    def storage_folder(request: Request, data: dict):
        target = data.get("target")
        check(target in ("backup", "ledger"), "请选择有效的位置")
        with session(request) as (v, _):
            check(v.root, "演示账本不访问本机目录")
            start = v.backup_dir if target == "backup" else v.path.parent
            action = data.get("action")
            backup = v.backup_dir if target == "ledger" and v.backup_tag else None
        # Slow drives must not block auto-lock or other requests during navigation.
        if action == "open":
            check(
                hasattr(os, "startfile") and start.is_dir() and start.resolve() == start.absolute(),
                "目录不可用，请检查存储设备",
            )
            with session(request):
                os.startfile(str(start), "explore")
                return {"ok": True}
        if action == "check":
            dest = locations.folder(data.get("folder"), start)
            check(dest != start, "请选择新的文件夹")
            locations.validate_directory(dest)
            if backup:
                check(
                    backup.is_dir() and backup.resolve() == backup.absolute(),
                    "原备份目录不可用，请先更改自动备份位置",
                )
            result = {"ok": True}
        else:
            check(action == "browse", "请选择文件夹")
            result = locations.browse(data.get("folder", str(start)), start)
        with session(request):
            return result

    @app.post("/api/backup")
    def backup(request: Request, data: dict):
        with session(request) as (v, b):
            check(v.root, "演示账本不会产生真实备份")
            name = data.get("name")
            if name:
                data = v.backup_bytes(name)
                # Default folders are isolated but browser downloads are shared.
                filename = name if v.backup_tag else f"Worthline-{runtime.storage.identifier}-{name}"
                return payload(data, filename)
            password = data.get("password")
            if password == "":
                password = None
            destination = None
            reason = "download"
            if "exportFolder" in data:
                check(data["exportFolder"], "请选择备份位置")
                destination = locations.folder(data["exportFolder"], v.backup_dir)
                check(
                    destination.is_dir() and destination.resolve() == destination.absolute(),
                    "备份位置不可用，请选择已有的本机文件夹",
                )
                reason = "export"
            elif "toFolder" in data or data.get("local") is True:
                check(
                    data.get("toFolder", str(v.backup_dir)) == str(v.backup_dir),
                    "备份位置已更改，请刷新后重试",
                    409,
                )
                reason = "manual"
            name, blob = backup_status.create(
                v, password, reason=reason, destination=destination, identifier=runtime.storage.identifier
            )
            return payload(blob, name) if reason == "download" else {"ok": True, "name": name}

    @app.post("/api/restore")
    async def restore(request: Request):
        # Password is transmitted only in the local request body, never the URL.
        raw = await request.body()

        def handle():
            with runtime.lock:
                check(not runtime.storage_error, runtime.storage_error)
                prefix, sep, blob = raw.partition(b"\n")
                check(sep and len(prefix) < 4096, "恢复参数不完整")
                import json

                meta = json.loads(prefix)
                check(isinstance(meta, dict) and isinstance(meta.get("password"), str), "请输入备份密码")
                mode = meta.get("mode", "current" if runtime.has_book else "new")
                check(mode in ("current", "new"), "请选择恢复位置")
                active = None
                if mode == "new":
                    runtime.allow_new()
                else:
                    active = runtime.require(token(request))
                    check(active.root, "请先登录正式账本")
                candidate = runtime.inspect(blob, meta["password"], meta.get("username"))
                try:
                    if active:
                        check(
                            candidate.username is not None,
                            "旧版备份没有用户名，请先切换用户，再从登录页恢复到新用户",
                            409,
                        )
                        check(
                            candidate.username == active.username,
                            "这份备份属于其他用户。请先切换用户，再验证或恢复。",
                            409,
                        )
                    if meta.get("confirm") == "恢复":
                        if active:
                            check(
                                meta.get("expectedRev", active.ledger.rev) == active.ledger.rev
                                and meta.get("expectedAiRevision", runtime.ai.revision)
                                == runtime.ai.revision,
                                "验证后当前账本已修改，请重新验证备份",
                                409,
                            )
                            backup_status.restored(candidate.ledger, blob)
                            return runtime.restore_current(candidate, token(request))

                        name = candidate.username
                        if name is None or (meta.get("mode") == "new" and meta.get("newUsername")):
                            name = login_name(meta.get("newUsername"))
                        if name != candidate.username:
                            candidate.set_copy_login(name, meta["password"])
                            # A renamed copy has no exports in its own name yet.
                            backup_status.reset_for_copy(candidate.ledger)
                        else:
                            backup_status.restored(candidate.ledger, blob)
                        return runtime.new_account(name, meta["password"], candidate)
                    result = {**stats(candidate.ledger), "needsAccount": candidate.username is None}
                    if active:
                        result["matched"] = backup_status.verify(active, blob)
                        result["expectedRev"] = active.ledger.rev
                        result["expectedAiRevision"] = runtime.ai.revision
                    elif candidate.username and runtime.profiles:
                        # Only after a successful backup verification. Never return a user list.
                        result["nameInUse"] = runtime.profiles.home(candidate.username).exists()
                    return result
                finally:
                    if runtime.vault is not candidate:
                        candidate.close()

        return await run_in_threadpool(handle)

    web = (
        Path(dist)
        if dist
        else Path(getattr(sys, "_MEIPASS", Path(__file__).resolve().parents[1])) / "dist"
    )
    if web.is_dir():
        app.mount("/", StaticFiles(directory=str(web), html=True))
    return app
