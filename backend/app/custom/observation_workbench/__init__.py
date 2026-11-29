from app.extensions import BACKEND_EXTENSION_API_VERSION, BackendExtensionRegistrar

EXTENSION_ID = "official.observation-workbench"
EXTENSION_API_VERSION = BACKEND_EXTENSION_API_VERSION


def setup(registrar: BackendExtensionRegistrar) -> None:
    from .routes import router

    registrar.include_router(router)


def startup(context):
    from functools import partial

    from . import sync_status

    sync_status.migrate(context.data_dir)
    sync_status.preferences.initialize_observation_routes()
    if context.register_interval is not None:
        context.register_interval(sync_status.JOB, 15, partial(sync_status.tick, context.data_dir))
