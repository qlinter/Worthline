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
    backup_status,
    card_budget,
    checklist,
    current_sheet,
    evidence,
    exports,
    insights,
    ledger,
    migration,
    pricing,
    reports,
    targets,
)
from .common import Issue, check, day, dec, num, today
from .runtime import Runtime, settings
from .store import MAX_SIZE


def token(request):
    return request.headers.get("authorization", "").removeprefix("Bearer ")


def json_error(msg, code=422):
    return JSONResponse({"error": msg}, status_code=code)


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
    app.state.pick_folder = None
    app.state.pages = None
    hosts = {f"127.0.0.1:{port}", f"localhost:{port}"}
    if dev:
        hosts.add("127.0.0.1:5173")

    @app.middleware("http")
    async def local(req, call):
        host = req.headers.get("host", "")
        if host not in hosts or (req.headers.get("origin") and req.headers["origin"] != "http://" + host):
            return json_error("只接受本机同源访问", 403)
        if req.url.path.startswith("/api/") and req.headers.get("x-worthline") != "local":
            return json_error("请从 Worthline 打开账本", 403)
        if req.method not in ("GET", "HEAD"):
            limit = (
                MAX_SIZE + 4096
                if req.url.path == "/api/restore"
                else 6 * 1024 * 1024
                if req.url.path == "/api/mutate/evidence"
                else migration.LIMIT
                if req.url.path == "/api/import"
                else 1024 * 1024
            )
            size = req.headers.get("content-length", "")
            if (
                not size.isdigit()
                or len(size) > 10
                or int(size) > limit
                or "transfer-encoding" in req.headers
            ):
                return json_error("请求内容过大或不完整", 413)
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
        return json_error(exc.message, exc.status)

    @app.exception_handler(RequestValidationError)
    async def invalid(req, exc):
        return json_error("请求格式不正确")

    async def invalid_type(req, exc):
        return json_error("请检查输入字段、日期或数据类型")

    for kind in (ValueError, KeyError, TypeError, AttributeError, DecimalException):
        app.add_exception_handler(kind, invalid_type)

    @app.exception_handler(OSError)
    async def storage_error(req, exc):
        return json_error("本机文件读写失败，请检查目录权限和磁盘空间", 507)

    @contextmanager
    def session(request):
        with runtime.lock:
            v = runtime.require(token(request))
            yield v, v.ledger

    @app.get("/api/status")
    def status(request: Request):
        with runtime.lock:
            runtime.expire()
            return {
                "version": VERSION,
                "exists": bool(runtime.storage_error or runtime.has_book),
                "storageError": runtime.storage_error,
                "launcher": app.state.exit_launcher is not None,
                "today": today(),
                "idle": runtime.idle_limit,
                "offline": runtime.offline,
                "unlocked": bool(runtime.token and token(request) == runtime.token),
            }

    @app.post("/api/auth")
    def auth(data: dict):
        with runtime.lock:
            return runtime.auth(data)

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
                check(token(request) == runtime.token, "账本仍在使用，请先解锁或在原窗口退出", 409)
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
        with session(request) as (_, b):
            if data.get("activity"):
                runtime.heart(data.get("visible", False))
            elif data.get("visible"):
                runtime.seen()
            return {"rev": b.rev, "today": today(), "market": runtime.status()}

    @app.get("/api/state")
    def state(request: Request, scope: str = "main"):
        with session(request) as (v, b):
            on = today()
            current = ledger.valuation(b, on, scope)
            plans = b.all("plan")
            history = reports.catalog(b)
            base = next((s for s in history if s["scope"] == scope and s["current"]), None)
            delta = None
            if base and not current["missing"] and not (scope == "family" and current["pendingOwners"]):
                delta = reports.compare(
                    b.require("snapshot", base["id"]),
                    {**current, "events": ledger.active_events(b, on)},
                )
            return {
                "version": VERSION,
                "demo": not v.root,
                "today": on,
                "rev": b.rev,
                "current": current,
                "analysis": insights.overview(b, current),
                "settings": settings(b),
                "market": runtime.status(),
                "categories": ledger.CATEGORIES,
                "units": ledger.UNITS,
                "changeTypes": ledger.CHANGE_DIRECTIONS,
                "positions": [ledger.normalize_use(p) for p in b.all("position")],
                "legacyEvents": list(reversed(b.all("event"))),
                "drafts": b.all("draft"),
                "checklist": checklist.progress(b, current["on"]),
                "reports": history,
                "estimates": b.all("estimate"),
                "delta": delta,
                "plans": plans,
                "liquidity": [reports.liquidity(current, plans, n) for n in (30, 90)],
                "backups": v.backups()[:60],
                "backupStatus": backup_status.status(b, current["on"]),
                "folder": str(v.path.parent) if v.root else "",
                "storage": {
                    **runtime.storage.state(),
                    "canBrowse": app.state.pick_folder is not None,
                    "canOpen": hasattr(os, "startfile"),
                }
                if v.root
                else None,
                "warning": v.warning,
                "audit": b.all("audit")[-30:][::-1],
                "imports": [
                    {
                        k: r.get(k)
                        for k in (
                            "id",
                            "filename",
                            "format",
                            "count",
                            "verified",
                            "at",
                            "on",
                            "undone",
                            "comparison",
                        )
                    }
                    for r in b.all("import")
                ][::-1],
            }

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
    def special(request: Request):
        with session(request) as (_, b):
            on = today()
            return {**reports.special_assets(b, on), "budget": card_budget.summary(b, on)}

    @app.get("/api/changes")
    def changes(request: Request, scope: str, start: str = "", end: str = ""):
        with session(request) as (_, b):
            return reports.major_changes(b, scope, start, end)

    @app.get("/api/prices")
    def prices(request: Request, on: str):
        with session(request) as (_, b):
            return pricing.latest(b, day(on))

    @app.get("/api/position/{pid}")
    def position(request: Request, pid: str):
        with session(request) as (_, b):
            return {
                "position": ledger.normalize_use(b.require("position", pid)),
                "history": [o for o in reversed(b.all("observation")) if o["position"] == pid],
                "evidence": [f for f in reversed(b.all("evidence")) if f["position"] == pid],
            }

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
        with session(request) as (v, b):
            check(isinstance(data.get("rev"), int), "缺少账本版本")
            action = {
                "analysis": "设置估值对照和检查阈值",
                "tree": "保存账户树视图",
                "position": "维护账户",
                "close": "关闭账户",
                "balance": "更新账户余额",
                "reconcile": "月度对账并保存月报",
                "checklist": "月度对账更新余额",
                "checklist_draft": "暂存月度核对清单",
                "checklist_discard": "清除月度清单草稿",
                "card_budget": "保存球星卡月度预算和消费",
                "card_budget_remove": "删除球星卡月度预算和消费",
                "event": "记录重大资产变动",
                "event_update": "更新重大资产变动",
                "legacy_arrive": "确认旧版在途到账",
                "settings": "更新设置",
                "plan": "更新资金安排",
                "price": "手动报价",
                "draft": "保存盘点",
                "freeze": "确认盘点",
                "commit": "导入表格",
                "undo": "撤回导入",
                "evidence": "保存凭证",
                "remove_evidence": "移除未引用凭证",
            }.get(command)
            check(action, "无效操作")
            result = {}
            with v.change(
                action,
                rev=data["rev"],
                before="import" if command in ("commit", "undo") else "",
                after="report" if command in ("freeze", "reconcile") else "",
            ):
                if command == "position":
                    p = ledger.position(b, data)
                    ledger.validate_balances(b, [today(), data.get("on") or today()])
                    reports.refresh_estimates(b, p["start"])
                    result = {"id": p["id"]}
                elif command == "balance":
                    result = ledger.record_balance(b, data)
                    reports.refresh_estimates(b, result["on"], position=result["position"])
                elif command == "reconcile":
                    prices = runtime.pinned({**data, "scope": checklist.proposal_key(data)})
                    result = checklist.reconcile(b, data, prices)
                elif command in ("checklist", "checklist_draft"):
                    result = checklist.save(b, data, draft=command == "checklist_draft")
                elif command == "checklist_discard":
                    checklist.discard(b, data)
                elif command == "card_budget":
                    card_budget.save(b, data)
                elif command == "card_budget_remove":
                    card_budget.remove(b, data)
                elif command == "legacy_arrive":
                    ledger.settle_legacy(b, data)
                    reports.refresh_estimates(b, data["on"])
                elif command == "close":
                    ledger.close_position(b, data["id"])
                elif command == "event":
                    result = ledger.add_event(b, data)
                elif command == "event_update":
                    result = ledger.update_event(b, data)
                elif command == "analysis":
                    insights.configure(b, data)
                elif command == "tree":
                    insights.save_tree(b, data)
                elif command == "settings":
                    prefs = settings(b)
                    if "auto" in data:
                        check(isinstance(data["auto"], bool), "开关无效")
                        prefs["auto"] = data["auto"]
                    if "goal" in data:
                        prefs["goal"] = (
                            dec(num(data["goal"], positive=True)) if data["goal"] != "" else ""
                        )
                        plan, prefs["goal"] = targets.education(
                            data.get("education", b.get("education", "plan", {})), prefs["goal"]
                        )
                        b.put("education", plan, key="plan")
                    b.put("settings", prefs, key="app")
                elif command == "plan":
                    reports.plan_payment(b, data)
                elif command == "price":
                    until = pricing.set_override(b, data)
                    reports.refresh_estimates(b, data["on"], until=until)
                elif command == "draft":
                    reports.drafts(b, data)
                elif command == "freeze":
                    snap = reports.freeze(b, data, prices=runtime.pinned(data))
                    reports.refresh_estimates(b, snap["on"])
                    result = {"id": snap["id"], "net": snap["net"], "version": snap["version"]}
                elif command == "commit":
                    doc = runtime.previews.get(data["id"])
                    check(doc, "请重新预览文件")
                    result = migration.commit(b, doc, data)
                elif command == "undo":
                    migration.undo(b, data["id"])
                elif command == "evidence":
                    result = {"id": evidence.add(b, data)["id"]}
                elif command == "remove_evidence":
                    evidence.remove(b, data["id"])
            if command == "commit":
                runtime.previews.clear()
            if command in (
                "position",
                "balance",
                "checklist",
                "reconcile",
                "commit",
                "undo",
                "freeze",
                "legacy_arrive",
            ):
                runtime.queue_recent()
            return {"rev": b.rev, "warning": v.warning, **result}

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
                runtime.previews.clear()
                if "id" in doc:
                    runtime.previews[doc["id"]] = doc
                return doc

        return await run_in_threadpool(parse)

    @app.get("/api/blueprint", include_in_schema=False)
    @app.get("/api/template")
    def template(request: Request):
        with session(request) as (_, book):
            return payload(current_sheet.generate(book), "Worthline-accounts-" + today() + ".xlsx")

    @app.post("/api/card-budget/export")
    def export_card_budget(request: Request, data: dict):
        with session(request) as (_, b):
            summary = card_budget.summary(b, today())
            tables = exports.card_budget_tables(summary, masked=data.get("full") is not True)
            return payload(exports.workbook(tables), "Worthline-cards-" + summary["month"] + ".xlsx")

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
            tables = exports.tables(view, events, data.get("full") is not True, changes=changes)
            name = "Worthline-" + view["on"]
            if data.get("format") == "csv":
                return payload(exports.csv_bytes(tables["持仓"]), name + ".csv", "text/csv")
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
            if data.get("action") == "open":
                check(
                    hasattr(os, "startfile") and start.is_dir() and start.resolve() == start.absolute(),
                    "目录不可用，请检查存储设备",
                )
                os.startfile(str(start), "explore")
                return {"ok": True}
            check(data.get("action") == "pick" and app.state.pick_folder, "请直接填写本机文件夹路径")
        # A desktop dialog may remain open. Keep auto-lock and other requests responsive.
        result = app.state.pick_folder(start)
        with session(request):
            return {"folder": result}

    @app.post("/api/backup")
    def backup(request: Request, data: dict):
        with session(request) as (v, b):
            check(v.root, "演示账本不会产生真实备份")
            if data.get("local"):
                v.backup("manual")
                v.warning = ""
                return {"ok": True}
            name = data.get("name")
            if name:
                return payload(v.backup_bytes(name), name)
            password = data.get("password") or None
            if "toFolder" in data:
                check(
                    v.backup_tag and data["toFolder"] == str(v.backup_dir),
                    "备份位置已更改，请刷新后重试",
                    409,
                )
                return {"name": backup_status.export(v, password, to_folder=True)}
            blob = backup_status.export(v, password)
            return payload(blob, "Worthline-" + today() + ".wlb")

    @app.post("/api/restore")
    async def restore(request: Request):
        # Password is transmitted only in the local request body, never the URL.
        raw = await request.body()

        def handle():
            with runtime.lock:
                check(not runtime.storage_error, runtime.storage_error)
                active = None
                if runtime.has_book:
                    active = runtime.require(token(request))
                    check(active.root, "请先解锁正式账本")
                prefix, sep, blob = raw.partition(b"\n")
                check(sep and len(prefix) < 4096, "恢复参数不完整")
                import json

                meta = json.loads(prefix)
                candidate = runtime.inspect(blob, meta["password"])
                try:
                    if meta.get("confirm") == "恢复":
                        backup_status.restored(candidate.ledger, blob)
                        return runtime.restore(candidate, token(request), meta["confirm"])
                    result = stats(candidate.ledger)
                    if active:
                        result["matched"] = backup_status.verify(active, blob)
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
