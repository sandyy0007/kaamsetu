/**
 * Object-storage abstraction. `LocalDiskStorage` powers the demo; an S3/GCS/R2 implementation
 * of `StorageProvider` drops in without touching callers (set STORAGE_PROVIDER, see README).
 */
import fs from "node:fs/promises";
import path from "node:path";
import { createHmac, createHash, randomBytes } from "node:crypto";
import { env } from "./env";
import { badRequest } from "./errors";

export interface StorageProvider {
  put(key: string, data: Buffer): Promise<void>;
  get(key: string): Promise<Buffer | null>;
}

export class LocalDiskStorage implements StorageProvider {
  private dir = path.resolve(process.cwd(), env().STORAGE_LOCAL_DIR);
  private file(key: string) {
    if (!/^[a-z0-9_-]{4,128}\.(jpg|png|webp|mp4|webm)$/i.test(key)) throw badRequest("Invalid file name.");
    return path.join(this.dir, key); // key is validated: no path separators possible
  }
  async put(key: string, data: Buffer) {
    await fs.mkdir(this.dir, { recursive: true });
    await fs.writeFile(this.file(key), data);
  }
  async get(key: string) {
    try {
      return await fs.readFile(this.file(key));
    } catch {
      return null;
    }
  }
}

function hmac(key: Buffer | string, data: string): Buffer {
  return createHmac("sha256", key).update(data, "utf8").digest();
}

function sha256Hex(data: Buffer | Uint8Array | string): string {
  return createHash("sha256").update(data).digest("hex");
}

export class S3StorageProvider implements StorageProvider {
  private endpoint = env().S3_ENDPOINT || "https://s3.amazonaws.com";
  private bucket = env().S3_BUCKET;
  private accessKey = env().S3_ACCESS_KEY;
  private secretKey = env().S3_SECRET_KEY;
  private region = env().S3_REGION || "us-east-1";

  constructor() {
    if (!this.bucket || !this.accessKey || !this.secretKey) {
      console.warn("[storage:s3] WARNING: S3_BUCKET, S3_ACCESS_KEY, or S3_SECRET_KEY not fully configured.");
    }
  }

  private signRequest(method: "PUT" | "GET", url: URL, headers: Record<string, string>, payload: Buffer | string = ""): Record<string, string> {
    if (!this.accessKey || !this.secretKey) {
      throw new Error("S3 credentials (S3_ACCESS_KEY, S3_SECRET_KEY) are missing.");
    }

    const amzDate = new Date().toISOString().replace(/[:-]|\.\d{3}/g, "");
    const dateStamp = amzDate.slice(0, 8);
    const service = "s3";
    const region = this.region || "us-east-1";
    const credentialScope = `${dateStamp}/${region}/${service}/aws4_request`;

    const payloadHash = sha256Hex(payload);

    const mergedHeaders: Record<string, string> = {
      ...headers,
      host: url.host,
      "x-amz-date": amzDate,
      "x-amz-content-sha256": payloadHash,
    };

    const sortedHeaderKeys = Object.keys(mergedHeaders)
      .map((k) => k.toLowerCase())
      .sort();

    const canonicalHeaders = sortedHeaderKeys
      .map((k) => `${k}:${mergedHeaders[k].trim()}\n`)
      .join("");

    const signedHeaders = sortedHeaderKeys.join(";");

    const canonicalRequest = [
      method,
      url.pathname,
      url.search ? url.search.slice(1) : "",
      canonicalHeaders,
      signedHeaders,
      payloadHash,
    ].join("\n");

    const stringToSign = [
      "AWS4-HMAC-SHA256",
      amzDate,
      credentialScope,
      sha256Hex(canonicalRequest),
    ].join("\n");

    const kDate = hmac("AWS4" + this.secretKey, dateStamp);
    const kRegion = hmac(kDate, region);
    const kService = hmac(kRegion, service);
    const kSigning = hmac(kService, "aws4_request");
    const signature = createHmac("sha256", kSigning).update(stringToSign, "utf8").digest("hex");

    const authHeader = `AWS4-HMAC-SHA256 Credential=${this.accessKey}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

    return {
      ...mergedHeaders,
      Authorization: authHeader,
    };
  }

  async put(key: string, data: Buffer): Promise<void> {
    if (!this.bucket || !this.accessKey || !this.secretKey) {
      throw new Error("S3 Storage is active but S3_BUCKET, S3_ACCESS_KEY, or S3_SECRET_KEY is missing (BLOCKED BY CREDENTIALS).");
    }
    const cleanEndpoint = this.endpoint.replace(/\/+$/, "");
    const targetUrl = new URL(`${cleanEndpoint}/${this.bucket}/${key}`);
    const contentType = mimeForKey(key);

    const signedHeaders = this.signRequest("PUT", targetUrl, { "content-type": contentType }, data);

    const res = await fetch(targetUrl.toString(), {
      method: "PUT",
      headers: signedHeaders,
      body: new Uint8Array(data),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw new Error(`S3 upload failed with HTTP ${res.status}: ${errText}`);
    }
  }

  async get(key: string): Promise<Buffer | null> {
    if (!this.bucket) return null;

    if (env().S3_PUBLIC_URL) {
      try {
        const publicUrl = `${env().S3_PUBLIC_URL!.replace(/\/+$/, "")}/${key}`;
        const res = await fetch(publicUrl);
        if (res.ok) {
          const arrayBuf = await res.arrayBuffer();
          return Buffer.from(arrayBuf);
        }
      } catch (err) {
        console.warn("[storage:s3] Public URL fetch failed, falling back to signed GET:", err);
      }
    }

    if (!this.accessKey || !this.secretKey) return null;

    const cleanEndpoint = this.endpoint.replace(/\/+$/, "");
    const targetUrl = new URL(`${cleanEndpoint}/${this.bucket}/${key}`);

    try {
      const signedHeaders = this.signRequest("GET", targetUrl, {});
      const res = await fetch(targetUrl.toString(), {
        method: "GET",
        headers: signedHeaders,
      });

      if (!res.ok) return null;
      const arrayBuf = await res.arrayBuffer();
      return Buffer.from(arrayBuf);
    } catch (err) {
      console.error("[storage:s3] Error downloading object:", key, err);
      return null;
    }
  }
}

let storage: StorageProvider | null = null;
export const getStorage = () => {
  if (storage) return storage;
  if (env().STORAGE_PROVIDER === "s3") {
    storage = new S3StorageProvider();
  } else {
    storage = new LocalDiskStorage();
  }
  return storage;
};

interface FileKind {
  ext: "jpg" | "png" | "webp" | "mp4" | "webm";
  mime: string;
  maxBytes: number;
  magic: (b: Buffer) => boolean;
}

const KINDS: FileKind[] = [
  { ext: "jpg", mime: "image/jpeg", maxBytes: 5 * 1024 * 1024, magic: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { ext: "png", mime: "image/png", maxBytes: 5 * 1024 * 1024, magic: (b) => b.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47])) },
  { ext: "webp", mime: "image/webp", maxBytes: 5 * 1024 * 1024, magic: (b) => b.subarray(0, 4).toString() === "RIFF" && b.subarray(8, 12).toString() === "WEBP" },
  { ext: "mp4", mime: "video/mp4", maxBytes: 25 * 1024 * 1024, magic: (b) => b.subarray(4, 8).toString() === "ftyp" },
  { ext: "webm", mime: "video/webm", maxBytes: 25 * 1024 * 1024, magic: (b) => b.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3])) },
];

export const mimeForKey = (key: string) => KINDS.find((k) => key.endsWith(`.${k.ext}`))?.mime ?? "application/octet-stream";

/** Validates by declared type AND magic bytes (never trusts the filename or Content-Type alone). */
export async function storeUpload(file: File, isPrivate = false, userId?: string): Promise<{ key: string; url: string; mime: string }> {
  const kind = KINDS.find((k) => k.mime === file.type);
  if (!kind) throw badRequest("Only JPG, PNG, WebP images or MP4/WebM videos are allowed.");
  if (file.size > kind.maxBytes) throw badRequest(`File is too large (max ${Math.round(kind.maxBytes / 1024 / 1024)} MB).`);
  const data = Buffer.from(await file.arrayBuffer());
  if (!kind.magic(data)) throw badRequest("This file does not look like a valid " + kind.ext.toUpperCase() + ".");
  const prefix = isPrivate ? (userId ? `doc_${userId}_` : "doc_") : "";
  const key = `${prefix}${randomBytes(12).toString("hex")}.${kind.ext}`;
  await getStorage().put(key, data);
  return { key, url: `/api/files/${key}`, mime: kind.mime };
}
