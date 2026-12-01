import { GetObjectCommand, ListObjectsV2Command, PutObjectCommand, type S3Client } from "@aws-sdk/client-s3";

/** In-memory fake of the three S3 calls the adapter uses, with write-once (IfNoneMatch), an optional deny switch, and a call log. */
export function fakeS3(opts: { deny?: () => boolean } = {}) {
  const objects = new Map<string, string>(); const calls: string[] = [];
  const denied = () => Object.assign(new Error("Access Denied"), { name: "AccessDenied", $metadata: { httpStatusCode: 403 } });
  const client = {
    async send(cmd: unknown) {
      if (opts.deny?.()) throw denied();
      if (cmd instanceof PutObjectCommand) {
        const i = cmd.input; calls.push(`PUT ${i.Bucket}/${i.Key}`);
        if (i.IfNoneMatch === "*" && objects.has(i.Key!)) throw Object.assign(new Error("exists"), { name: "PreconditionFailed", $metadata: { httpStatusCode: 412 } });
        objects.set(i.Key!, String(i.Body)); return {};
      }
      if (cmd instanceof ListObjectsV2Command) { calls.push(`LIST ${cmd.input.Prefix}`); return { Contents: [...objects.keys()].filter((k) => k.startsWith(cmd.input.Prefix!)).map((Key) => ({ Key })), IsTruncated: false }; }
      if (cmd instanceof GetObjectCommand) { calls.push(`GET ${cmd.input.Key}`); const v = objects.get(cmd.input.Key!)!; return { Body: { transformToString: async () => v } }; }
      throw new Error("unexpected command");
    },
  } as unknown as S3Client;
  return { client, objects, calls };
}

