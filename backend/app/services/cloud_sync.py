"""One background reconciliation worker per panel, with persistent retry state."""

import json
import logging
import os
import threading
import time
from datetime import UTC, datetime, timedelta
from uuid import uuid4

from app.services import pipeline_jobs
from app.services.cloud_archive import (
    commit,
    dates,
    encode,
    market,
    read,
    reconcile_market,
    write,
)
from app.services.cloud_personal import backup_resources, sync_personal

log = logging.getLogger(__name__)


def credentials(config, ak="", sk=""):
    if not ak and not sk:
        if config.get("vault"):
            import keyring

            ak, sk = json.loads(
                keyring.get_password("tick-stock-panel.oss", config["vault"]) or "[]"
            )
        else:
            ak, sk = os.getenv("ALI_OSS_AK"), os.getenv("ALI_OSS_SK")
    if not ak or not sk:
        raise ValueError("未配置访问凭据")
    return dict(
        ALI_OSS_BUCKET=config["bucket"],
        ALI_OSS_REGION=config["region"],
        ALI_OSS_AK=ak,
        ALI_OSS_SK=sk,
    )


def connect(config, ak="", sk=""):
    env = credentials(config, ak, sk)
    return {
        k: market.ObjectStore(p, connection=env)
        for k, p in (
            ("market", "market-data/v2/"),
            ("research", "market-data/"),
            ("personal", "private-ledger/"),
            ("devices", "sync-system/devices/"),
        )
    }


class CloudSync:
    def __init__(self, repo):
        self.repo = repo
        self.root = repo.store.data_dir.resolve()
        self.dir = self.root / ".cloud-sync"
        self.lock = threading.Lock()
        self.phase = ""
        self.scheduler = None
        self.research_checked = False

    def schedule(self, scheduler):
        self.scheduler = scheduler
        scheduler.add_job(
            self.tick,
            "interval",
            seconds=60,
            max_instances=1,
            coalesce=True,
            id="cloud_sync",
            replace_existing=True,
            next_run_time=datetime.now(UTC) + timedelta(seconds=12),
        )

    def config(self):
        if self.dir.resolve() != self.dir:
            raise ValueError("云同步目录异常")
        config = read(self.dir / "config.json", {})
        if config:
            config.setdefault("resources", True)
        return config

    def status(self):
        cfg = self.config()
        state = read(self.dir / "status.json", {})
        conflicts = read(self.dir / "conflicts.json", {})
        return {
            **state,
            "configured": bool(cfg),
            "phase": self.phase,
            "config": {k: v for k, v in cfg.items() if k != "vault"},
            "conflicts": [{"name": k, "token": v} for k, v in conflicts.items()],
        }

    def configure(self, config, ak, sk, save):
        if market is None:
            raise ValueError("归档组件不可用")
        old = self.config()
        if old and any(old[k] != config[k] for k in ("bucket", "region")):
            raise ValueError("请使用独立数据目录连接其他桶")
        cfg = {**old, **config, "device": old.get("device") or uuid4().hex}
        if save and not cfg["enabled"] and old:
            write(self.dir / "config.json", {**old, "enabled": False})
            return
        stores = connect(cfg, ak, sk)
        market.versions(stores["market"])
        if cfg["personal"]:
            next(stores["personal"].keys("sync/commits/"), None)
        if save:
            if ak or sk:
                import keyring

                if keyring.get_keyring().__class__.__module__ not in (
                    "keyring.backends.Windows",
                    "keyring.backends.macOS",
                    "keyring.backends.SecretService",
                ):
                    raise ValueError("请通过系统环境变量配置凭据")
                cfg["vault"] = cfg["device"]
                keyring.set_password("tick-stock-panel.oss", cfg["vault"], json.dumps([ak, sk]))
            write(self.dir / "config.json", cfg)

    def wake(self):
        if self.scheduler:
            self.scheduler.add_job(
                self.tick, kwargs={"force": True}, id="cloud_manual", replace_existing=True
            )

    def tick(self, force=False):
        if not self.lock.acquire(blocking=False):
            return
        try:
            cfg = self.config()
            if not cfg.get("enabled"):
                return
            state = read(self.dir / "status.json", {})
            if not force and time.time() < state.get("retry", 0):
                return
            self._sync(cfg, state, force)
        finally:
            self.phase = ""
            self.lock.release()

    def _sync(self, cfg, state, force):
        self.phase = "连接 OSS"
        failed = []
        try:
            stores = connect(cfg)
            if cfg["personal"]:
                self.phase = "个人数据"
                try:
                    details = sync_personal(stores["personal"], self.root, self.dir, cfg["device"])
                    if details.pop("conflicts", None):
                        failed.append("个人版本冲突")
                    state.update(details)
                    if cfg.get("resources"):
                        self.phase = "策略备份"
                        backup_resources(stores["personal"], self.dir, cfg["device"])
                        state["bundles"] = sorted(
                            k[10:-4]
                            for k in stores["personal"].keys("resources/")
                            if k.endswith(".zip")
                        )
                except Exception as exc:  # noqa: BLE001
                    failed.append("个人数据")
                    log.warning("personal sync failed: %s", type(exc).__name__)
            self.phase = "市场行情"
            jobs = pipeline_jobs.job_store.list_recent(limit=50)
            last = next((j for j in jobs if "daily_days" in (j.get("result") or {})), {})
            seq = market.versions(stores["market"])
            head = seq[-1] if seq else 0
            fresh = (
                head == state.get("version")
                and last.get("id") == state.get("job")
                and time.time() - state.get("scan", 0) < 3600
            )
            if force or not fresh:
                if not pipeline_jobs.try_acquire_run_slot("cloud-sync"):
                    return
                try:
                    if jobs and jobs[0]["status"] in ("running", "pending"):
                        raise ValueError("本地任务未成功")
                    allow = bool(
                        last
                        and jobs[0]["status"] != "failed"
                        and last["status"] == "succeeded"
                        and not last["result"].get("stage_errors")
                    )
                    if allow:
                        from datetime import date

                        from app.services.daily_readiness import check_ready

                        day = last["result"].get("daily_latest")
                        ready = check_ready(self.root, date.fromisoformat(day)) if day else None
                        allow = bool(
                            ready
                            and ready.ready
                            and ready.daily_latest == day
                            and ready.enriched_latest == day
                        )
                    manifest, pulled = reconcile_market(
                        stores["market"], self.root, allow_publish=allow
                    )
                    if pulled:
                        self.repo.rebuild_views()
                        self.repo.refresh_cache(background=True)
                    state.update(version=manifest["version"], dates=dates(manifest))
                    if manifest["version"]:
                        catalog = {
                            "version": manifest["version"],
                            "dates": state["dates"],
                            "tables": {},
                        }
                        for path, f in market.entries(manifest).items():
                            name = market.dataset(path)
                            catalog["tables"][name] = catalog["tables"].get(name, 0) + f["size"]
                        if state.get("catalog") != manifest["version"]:
                            commit(
                                stores["research"],
                                f"catalog/market/{manifest['version']:012d}.json",
                                encode(catalog),
                            )
                            state["catalog"] = manifest["version"]
                        state["tables"] = catalog["tables"]
                    state.update(scan=time.time(), job=last.get("id"))
                finally:
                    pipeline_jobs.release_run_slot("cloud-sync")
            if cfg["research"]:
                self._research(cfg, stores, state, force, failed)
            self.phase = "设备记录"
            day = datetime.now(UTC).date().isoformat()
            if state.get("heartbeat") != day:
                key = f"{cfg['device']}/{day}.json"
                commit(stores["devices"], key, encode({"device": cfg["device"], "day": day}))
                state["heartbeat"] = day
            if force or time.time() - state.get("device_scan", 0) >= 600:
                seen = {}
                device_keys = list(stores["devices"].keys(""))
                for key in device_keys:
                    device, _, stamp = key.partition("/")
                    seen[device] = max(seen.get(device, ""), stamp.removesuffix(".json"))
                state.update(devices=len(seen), seen=seen, device_scan=time.time())
                if time.time() - state.get("maintenance", 0) >= 7 * 86400:
                    from app.services.cloud_maintenance import maintain

                    self.phase = "存储检查"
                    state["maintenance_report"] = maintain(
                        stores["devices"], device_keys, seen, cfg["device"]
                    )
                    state["maintenance"] = time.time()
        except Exception as exc:  # noqa: BLE001
            failed.append(self.phase)
            log.warning("cloud sync failed at %s: %s", self.phase, type(exc).__name__)
        if failed and failed == [state.get("research_error")]:
            state.update(attempts=0, retry=0)
        elif failed:
            n = state.get("attempts", 0)
            state.update(attempts=n + 1, retry=time.time() + [300, 900, 1800, 3600][min(n, 3)])
        else:
            state.update(attempts=0, retry=0, last_success=time.time())
        state["failed"] = failed
        state["history"] = [
            {"time": time.time(), "failed": failed, "version": state.get("version")},
            *state.get("history", []),
        ][:20]
        write(self.dir / "status.json", state)

    def _research(self, cfg, stores, state, force, failed):
        from app.market_time import cn_now
        from app.services import cloud_research as research

        day = state.get("dates", {}).get("kline_daily")
        if not day:
            return
        now = cn_now()
        due = (
            force
            or not self.research_checked
            or state.get("research_version") != state.get("version")
            or state.get("validation_through") != day
            or state.get("p0") != day.replace("-", "")
            or time.time() - state.get("research_scan", 0) >= 3600
        )
        if not due or (not force and time.time() < state.get("research_retry", 0)):
            if state.get("research_error"):
                failed.append(state["research_error"])
            return
        self.phase = "核对交易日历"
        try:
            if research.catch_up(self.repo, day, now):
                state["scan"] = 0
                self.research_checked = False
                return

            def phase(label):
                self.phase = label

            self.phase = "核对周线归档"
            result = research.refresh(
                self.root, stores["research"], credentials(cfg), cfg["device"], day, phase, now=now
            )
            state.update(result)
            self.phase = "核对周榜与中证全指"
            state["weekly_through"] = research.verify_desk(
                self.root, datetime.fromisoformat(day).date(), now
            )
            state.update(
                research_version=state["version"],
                research_scan=time.time(),
                research_retry=0,
                research_attempts=0,
            )
            state.pop("research_error", None)
            self.research_checked = True
        except Exception as exc:  # noqa: BLE001
            n = state.get("research_attempts", 0)
            reason = str(exc) if isinstance(exc, research.ResearchPendingError) else self.phase
            state.update(
                research_error=reason,
                research_retry=time.time() + [300, 900, 1800, 3600][min(n, 3)],
                research_attempts=n + 1,
            )
            failed.append(reason)
            log.warning("weekly data sync failed at %s: %s", self.phase, type(exc).__name__)
