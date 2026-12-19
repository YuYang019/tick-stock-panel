"""Private, create-only OSS objects shared by raw and panel publishers."""

import hashlib
import logging
import os


def digest(data):
    return hashlib.sha256(data).hexdigest()


class ObjectStore:
    def __init__(self, prefix, *, acl="private", connection=None):
        import alibabacloud_oss_v2 as oss

        self.prefix = prefix
        self.acl = acl

        logging.getLogger("alibabacloud_oss_v2").setLevel(logging.CRITICAL)
        self.models = oss.models
        cfg = oss.config.load_default()
        env = os.environ if connection is None else connection
        cfg.region = env["ALI_OSS_REGION"]
        cfg.credentials_provider = oss.credentials.StaticCredentialsProvider(
            env["ALI_OSS_AK"], env["ALI_OSS_SK"]
        )
        self.bucket = env["ALI_OSS_BUCKET"]
        self.client = oss.Client(cfg)

    def keys(self, prefix):
        request = self.models.ListObjectsV2Request(bucket=self.bucket, prefix=self.prefix + prefix)
        for page in self.client.list_objects_v2_paginator().iter_page(request):
            for obj in page.contents or []:
                yield obj.key[len(self.prefix) :]

    def get(self, key):
        return self.client.get_object(
            self.models.GetObjectRequest(bucket=self.bucket, key=self.prefix + key)
        ).body.read()

    def put(self, key, data):
        try:
            self.client.put_object(
                self.models.PutObjectRequest(
                    bucket=self.bucket,
                    key=self.prefix + key,
                    body=data,
                    acl=self.acl,
                    forbid_overwrite=True,
                    metadata={"sha256": digest(data)},
                )
            )
        except Exception:
            # An interrupted run may have already uploaded this exact object.
            if self.get(key) != data:
                raise
