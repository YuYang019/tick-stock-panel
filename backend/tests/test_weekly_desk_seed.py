from app.bootstrap import weekly_desk
from app.extensions.packages import ExtensionPackageStore
from app.services.ext_pages import PagePackStore


def test_seed_once_respects_disable_and_removal(tmp_path):
    store = ExtensionPackageStore(tmp_path)
    weekly_desk.seed_weekly_desk(tmp_path)
    package, = store.list_installed({})
    assert package["id"] == "research.weekly-desk"
    assert package["pending_version"]
    store.manage(package["id"], "disable")
    weekly_desk.seed_weekly_desk(tmp_path)
    assert not store.list_installed({})[0]["enabled"]
    # Removal drops the version directory but must not reset the seed decision.
    (store.root / package["id"]).rename(tmp_path / "removed")
    weekly_desk.seed_weekly_desk(tmp_path)
    assert not store.list_installed({})


def test_standalone_page_keeps_its_route(tmp_path):
    pages = PagePackStore(tmp_path)
    pages.save_upload("weekly", weekly_desk._BUILD.with_name("weekly_desk.js"))
    pages.update_manifest("weekly", label="Weekly", path="/weekly-desk", error="")
    weekly_desk.seed_weekly_desk(tmp_path)
    assert not ExtensionPackageStore(tmp_path).list_installed({})


def test_failed_build_allows_retry(tmp_path, monkeypatch, caplog):
    with monkeypatch.context() as patch:
        patch.setattr(weekly_desk, "_BUILD", weekly_desk._BUILD.with_name("extension.yaml"))
        weekly_desk.seed_weekly_desk(tmp_path)
    assert "Weekly desk setup failed" in caplog.text
    weekly_desk.seed_weekly_desk(tmp_path)
    assert ExtensionPackageStore(tmp_path).list_installed({})
