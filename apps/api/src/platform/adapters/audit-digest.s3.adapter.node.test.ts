import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DigestStoreUnauthorized } from "../../audit/audit-digest-store";
import { S3AuditDigestStore } from "./audit-digest.s3.adapter";
import { fakeS3 } from "./audit-digest.s3.fixture";

describe("E48 S3 digest adapter (fake S3 client)", () => {
    it("S3 adapter: one object per day under audit-digests/ in the named bucket, write-once with If-None-Match, list reads them back", async () => {
      const f = fakeS3(); const s = new S3AuditDigestStore("my-private-bucket", "eu-central-1", f.client);
      const rec = { tenantId: "t1", day: "2026-01-02", digest: "c".repeat(64), rows: 2, dayCount: 2, computedAt: "x" };
      assert.equal(await s.put(rec), "WRITTEN");
      assert.equal(await s.put({ ...rec, digest: "d".repeat(64) }), "EXISTS");
      assert.deepEqual([...f.objects.keys()], ["audit-digests/t1/2026-01-02.json"]);
      assert.ok(f.calls[0]!.startsWith("PUT my-private-bucket/audit-digests/"));
      assert.deepEqual(await s.list("t1"), [{ day: "2026-01-02", digest: "c".repeat(64) }]);
      assert.deepEqual(await s.list("t2"), []);
      assert.ok(!JSON.stringify([...f.objects.values()]).includes("UPDATE_PATIENT"), "no audit row content is stored");
    });
    it("S3 adapter: AccessDenied becomes DigestStoreUnauthorized for put and list", async () => {
      const s = new S3AuditDigestStore("b", "r", fakeS3({ deny: () => true }).client);
      await assert.rejects(s.put({ tenantId: "t1", day: "2026-01-01", digest: "a".repeat(64), rows: 1, dayCount: 1, computedAt: "x" }), DigestStoreUnauthorized);
      await assert.rejects(s.list("t1"), DigestStoreUnauthorized);
    });
    it("S3 adapter: AccessDenied becomes DigestStoreUnauthorized for put and list", async () => {
      const s = new S3AuditDigestStore("b", "r", fakeS3({ deny: () => true }).client);
      await assert.rejects(s.put({ tenantId: "t1", day: "2026-01-01", digest: "a".repeat(64), rows: 1, dayCount: 1, computedAt: "x" }), DigestStoreUnauthorized);
      await assert.rejects(s.list("t1"), DigestStoreUnauthorized);
    });
});
