import asyncio

from fastapi.testclient import TestClient

from app.config import settings
from app.jobs import daily_pipeline
from app.main import app


def test_legacy_generation_disabled_and_catalog_available(monkeypatch):
    monkeypatch.setattr(settings, 'legacy_analysis_enabled', False)
    http = TestClient(app, client=('127.0.0.1', 1234))
    paths = (
        '/api/market-recap/analyze',
        '/api/stock-analysis/analyze',
        '/api/custom/assistant/chat',
        '/api/observation-workbench/ai/compose',
        '/api/observation-workbench/ai/draft',
        '/api/observation-workbench/ai/interpret',
        '/api/observation-workbench/fund-crowding/interpret',
    )
    for path in paths:
        response = http.post(path, json={})
        assert response.status_code == 410
        assert response.json()['code'] == 'legacy_analysis_disabled'
    assert http.get('/api/core/v1/catalog').status_code == 200
    assert http.get('/api/market-recap/reports').status_code == 200
    assert http.put('/api/settings/preferences/review-schedule', json={
        'enabled': True, 'hour': 16, 'minute': 0,
    }).status_code == 410


def test_legacy_scheduled_review_skips_generation(monkeypatch):
    monkeypatch.setattr(settings, 'legacy_analysis_enabled', False)

    def unexpected_key():
        raise AssertionError('Disabled scheduler tried to access AI configuration')

    monkeypatch.setattr('app.secrets_store.get_ai_key', unexpected_key)
    asyncio.run(daily_pipeline._run_scheduled_review(None))
