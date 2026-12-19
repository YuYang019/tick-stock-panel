import re

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field, SecretStr

from app.api.auth import require_management
from app.services.cloud_archive import market, read, write
from app.services.cloud_personal import merge
from app.services.cloud_sync import connect

router = APIRouter(prefix='/api/cloud-sync', dependencies=[Depends(require_management)])


class Connection(BaseModel):
    bucket: str = Field(pattern=r'^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$')
    region: str = Field(pattern=r'^[a-z]{2}-[a-z0-9-]{2,32}$')
    enabled: bool = True
    personal: bool = False
    resources: bool = False
    research: bool = True
    ak: SecretStr = SecretStr('')
    sk: SecretStr = SecretStr('')


@router.get('')
def status(request: Request):
    return request.app.state.cloud_sync.status()


@router.post('/configure')
def configure(request: Request, body: Connection, save: bool = False):
    sync = request.app.state.cloud_sync
    if not sync.lock.acquire(blocking=False):
        raise HTTPException(409, '同步进行中')
    try:
        sync.configure(body.model_dump(exclude={'ak','sk'}),body.ak.get_secret_value(),body.sk.get_secret_value(),save)
    except Exception as exc:
        raise HTTPException(400,'连接或保存失败，请核对桶、地域、授权和系统凭据库') from exc
    finally:
        sync.lock.release()
    if save:
        sync.wake()
    return {'ok':True}


@router.post('/run')
def run(request: Request):
    sync = request.app.state.cloud_sync
    if not sync.config().get('enabled'):
        raise HTTPException(409,'请先启用云端同步')
    if not sync.scheduler:
        raise HTTPException(503,'后台调度器不可用')
    sync.wake()
    return {'ok':True}


@router.post('/resolve/{token}/{choice}')
def resolve(request: Request, token: str, choice: str):
    sync = request.app.state.cloud_sync
    with sync.lock:
        if choice not in ('local','remote') or token not in read(sync.dir/'conflicts.json',{}).values():
            raise HTTPException(409,'冲突记录已更新')
        target = sync.dir/'choices.json'
        write(target,{**read(target,{}),token:choice})
    return run(request)


class Weekly(BaseModel):
    items: dict[str,str]
    base: dict[str,str]


@router.post('/weekly')
def weekly(request: Request, body: Weekly):
    sync = request.app.state.cloud_sync
    cfg = sync.config()
    if not cfg.get('personal') or not cfg.get('enabled') or not sync.lock.acquire(blocking=False):
        return {'items':None}
    try:
        if any(not re.fullmatch(r'weekly-desk\.[\w.-]{1,110}',k) for k in body.items.keys() | body.base.keys()):
            raise HTTPException(400,'无效的周线记录')
        dest = sync.dir / 'weekly.json'
        current = read(dest,{})
        data, conflicts = merge(body.base,body.items,current)
        if conflicts:
            raise HTTPException(409,'周线记录存在并发修改，保留本机内容')
        if data != current:
            write(dest,data)
        return {'items':data}
    finally:
        sync.lock.release()


@router.get('/bundle/{key}')
def bundle(request: Request, key: str):
    sync=request.app.state.cloud_sync
    cfg=sync.config()
    if not cfg.get('personal') or not cfg.get('resources') or not re.fullmatch('[a-f0-9]{32}-[a-f0-9]{64}',key):
        raise HTTPException(404,'备份不存在')
    payload=connect(cfg)['personal'].get(f'resources/{key}.zip')
    market.checked(payload,key.split('-')[1])
    return Response(payload,media_type='application/zip',headers={'Content-Disposition':'attachment; filename="tsp-resources.zip"','Cache-Control':'no-store'})


@router.get('/statement/{sha}')
def statement(request: Request, sha: str):
    sync = request.app.state.cloud_sync
    cfg = sync.config()
    pending = read(sync.dir/'status.json', {}).get('pending_review', {})
    if not cfg.get('personal') or not market.SHA.fullmatch(sha) or sha not in pending:
        raise HTTPException(404, '待核对原件不存在')
    records = read(sync.dir/'baseline.json', {})
    path = records.get('legacy/' + sha, f'statements/{sha}.tsv')
    if not path.startswith(('v1/', 'statements/')) or '..' in path:
        raise HTTPException(400, '原件路径异常')
    blob = market.checked(connect(cfg)['personal'].get(path), sha)
    return Response(blob, media_type='application/octet-stream', headers={
        'Content-Disposition':f'attachment; filename="review-{sha[:10]}.txt"', 'Cache-Control':'no-store'})
