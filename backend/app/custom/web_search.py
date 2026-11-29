"""Search settings registered through the in-repository extension contract."""
from fastapi import APIRouter
from pydantic import BaseModel, Field

from app import secrets_store
from app.extensions import BACKEND_EXTENSION_API_VERSION, BackendExtensionRegistrar
from app.services import preferences, web_search

EXTENSION_ID = "official.web-search"
EXTENSION_API_VERSION = BACKEND_EXTENSION_API_VERSION

router = APIRouter(prefix="/api/settings/web-search", tags=["settings"])


class WebSearchSettingsIn(BaseModel):
    enabled: bool = False
    api_key: str | None = None
    daily_budget: int = 200
    min_score: float = 1.0
    sites: list[str] = Field(default_factory=list)
    use_in: dict = Field(default_factory=dict)


class WebSearchTestIn(BaseModel):
    query: str = "A股 收盘 综述"


@router.get("")
def get_web_search_settings() -> dict:
    """Return the current configuration, masked key and usage."""
    return web_search.status()


@router.put("")
def update_web_search_settings(req: WebSearchSettingsIn) -> dict:
    """Keep the key when omitted and clear the dedicated key on an empty string."""
    if req.api_key is not None:
        key = req.api_key.strip()
        if key:
            secrets_store.save({"web_search_api_key": key})
        else:
            secrets_store.clear("web_search_api_key")

    config = web_search.normalize_config(req.model_dump(exclude={"api_key"}))
    preferences.save({"web_search": config})
    return web_search.status()


@router.post("/test")
def test_web_search_settings(req: WebSearchTestIn) -> dict:
    """Test the saved configuration and return connectivity errors in the response body."""
    try:
        results = web_search.search(req.query, count=3, purpose="settings_test")
    except Exception as exc:  # noqa: BLE001
        return {"ok": False, "error": str(exc) or repr(exc), "error_type": type(exc).__name__}
    return {
        "ok": True,
        "count": len(results),
        "sample": [{"title": result["title"], "url": result["url"]} for result in results[:3]],
        "usage": web_search.today_usage(),
    }


def setup(registrar: BackendExtensionRegistrar) -> None:
    registrar.include_router(router)
