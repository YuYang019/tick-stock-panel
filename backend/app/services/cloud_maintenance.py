"""Only prune obsolete heartbeats and expired transient uploads, never archive objects."""

import re
from datetime import UTC, datetime, timedelta

from app.services.cloud_archive import commit, encode

DEVICE = re.compile(r"[0-9a-f]{32}")
HEARTBEAT = re.compile(r"([0-9a-f]{32})/(\d{4}-\d{2}-\d{2})\.json")
STAGED = re.compile(r"sync-system/staging/([0-9a-f]{32})/([0-9a-f]{64})\.part")


def obsolete(keys, seen, today):
    cutoff = (today - timedelta(days=90)).isoformat()
    for key in keys:
        match = HEARTBEAT.fullmatch(key)
        if match:
            device, stamp = match.groups()
            if stamp < cutoff and stamp < seen.get(device, ""):
                yield key


def maintain(store, keys, seen, device):
    if getattr(store, "prefix", "") != "sync-system/devices/" or not DEVICE.fullmatch(device):
        return {"removed": 0}
    now = datetime.now(UTC)
    # Use a create-only election slot. Two devices may both list; only one may delete.
    slot = "sync-system/maintenance/" + now.strftime("%G-%V") + ".json"
    client, models = store.client, store.models
    from app.services.cloud_archive import market

    lease = object.__new__(market.ObjectStore)
    lease.__dict__.update(store.__dict__, prefix="")
    owner = encode({"device": device})
    if slot not in set(lease.keys(slot)):
        try:
            commit(lease, slot, owner)
        except Exception:
            if slot not in set(lease.keys(slot)):
                raise
    if lease.get(slot) != owner:
        return {"removed": 0, "peer": True}
    candidates = [store.prefix + key for key in obsolete(keys, seen, now.date())]
    req = models.ListObjectsV2Request(bucket=store.bucket, prefix="sync-system/staging/")
    for page in client.list_objects_v2_paginator().iter_page(req):
        for item in page.contents or []:
            match = STAGED.fullmatch(item.key)
            if not match or not item.last_modified or now - item.last_modified < timedelta(days=14):
                continue
            # Only explicit cancellation receipts make a transfer terminal.
            receipt = f"sync-system/cancelled/{match[1]}/{match[2]}.json"
            if receipt in set(lease.keys(receipt)) and lease.get(receipt) == encode(
                {"etag": item.etag}
            ):
                candidates.append(item.key)
    if candidates:
        status = client.get_bucket_versioning(
            models.GetBucketVersioningRequest(bucket=store.bucket)
        )
        if status.version_status is not None:
            return {"removed": 0, "protected": len(candidates)}
        for key in candidates:
            if lease.get(slot) != owner:
                raise ValueError("维护任务所有者已变更")
            client.delete_object(models.DeleteObjectRequest(bucket=store.bucket, key=key))
    return {"removed": len(candidates)}
