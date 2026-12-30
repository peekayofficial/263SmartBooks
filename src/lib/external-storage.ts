import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

export interface ExternalStoragePutResult {
  driver: 'EXTERNAL_S3' | 'EXTERNAL_FS';
  bucket: string;
  key: string;
  checksumSha256: string;
  sizeBytes: number;
  etag?: string | null;
  verifiedAt: string;
}

export interface ExternalStorageGetResult {
  driver: 'EXTERNAL_S3' | 'EXTERNAL_FS';
  bucket: string;
  key: string;
  body: Buffer;
  checksumSha256: string;
}

function hmacSha256(key: Buffer | string, msg: string): Buffer {
  return crypto.createHmac('sha256', key).update(msg, 'utf8').digest();
}

function sha256Buffer(buf: Buffer): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function getS3Config() {
  const endpoint = process.env.AWS_ENDPOINT_URL_S3?.trim();
  const accessKeyId = process.env.AWS_ACCESS_KEY_ID?.trim();
  const secretAccessKey = process.env.AWS_SECRET_ACCESS_KEY?.trim();
  const region = process.env.AWS_REGION?.trim() || 'eu-central-1';
  if (!endpoint || !accessKeyId || !secretAccessKey) return null;

  const projectSlug = (process.env.NEON_PROJECT_ID?.trim() || 'smartbooks')
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '-')
    .slice(0, 32);
  const bucket = (process.env.AWS_S3_BUCKET?.trim() || `sb263-archives-${projectSlug}`).toLowerCase();

  return {
    endpoint: endpoint.replace(/\/+$/, ''),
    accessKeyId,
    secretAccessKey,
    region,
    bucket,
  };
}

function getLocalArchiveDir(): string {
  const override = process.env.SB263_EXTERNAL_ARCHIVE_DIR?.trim();
  if (override) return path.resolve(/*turbopackIgnore: true*/ override);
  if (process.env.VERCEL === '1') {
    return path.join(/*turbopackIgnore: true*/ '/tmp', 'sb263-external-storage');
  }
  return path.join(/*turbopackIgnore: true*/ process.cwd(), '.sb263-external-storage');
}

async function signedS3Request(params: {
  method: 'GET' | 'PUT' | 'HEAD' | 'DELETE';
  bucket: string;
  key?: string;
  body?: Buffer;
  contentType?: string;
}): Promise<Response> {
  const cfg = getS3Config();
  if (!cfg) {
    throw new Error('External S3 object storage credentials are not configured.');
  }
  const u = new URL(cfg.endpoint);
  const encodedKey = params.key
    ? params.key
        .split('/')
        .map((seg) => encodeURIComponent(seg))
        .join('/')
    : '';
  const canonicalUri = encodedKey ? `/${cfg.bucket}/${encodedKey}` : `/${cfg.bucket}`;
  const url = `${cfg.endpoint}${canonicalUri}`;

  const bodyBuf = params.body ?? Buffer.alloc(0);
  const payloadHash = sha256Buffer(bodyBuf);
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);

  const canonicalHeadersList: [string, string][] = [
    ['host', u.host],
    ['x-amz-content-sha256', payloadHash],
    ['x-amz-date', amzDate],
  ];
  if (params.contentType && params.method === 'PUT') {
    canonicalHeadersList.push(['content-type', params.contentType]);
  }
  canonicalHeadersList.sort((a, b) => a[0].localeCompare(b[0]));

  const canonicalHeaders = canonicalHeadersList.map(([k, v]) => `${k}:${v}\n`).join('');
  const signedHeaders = canonicalHeadersList.map(([k]) => k).join(';');
  const canonicalRequest = `${params.method}\n${canonicalUri}\n\n${canonicalHeaders}\n${signedHeaders}\n${payloadHash}`;
  const scope = `${dateStamp}/${cfg.region}/s3/aws4_request`;
  const stringToSign = `AWS4-HMAC-SHA256\n${amzDate}\n${scope}\n${crypto
    .createHash('sha256')
    .update(canonicalRequest, 'utf8')
    .digest('hex')}`;

  const kDate = hmacSha256(`AWS4${cfg.secretAccessKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, cfg.region);
  const kService = hmacSha256(kRegion, 's3');
  const kSigning = hmacSha256(kService, 'aws4_request');
  const signature = crypto.createHmac('sha256', kSigning).update(stringToSign, 'utf8').digest('hex');

  const headers: Record<string, string> = {
    'x-amz-date': amzDate,
    'x-amz-content-sha256': payloadHash,
    Authorization: `AWS4-HMAC-SHA256 Credential=${cfg.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
  };
  if (params.contentType && params.method === 'PUT') {
    headers['content-type'] = params.contentType;
  }

  return fetch(url, {
    method: params.method,
    headers,
    body: params.method === 'PUT' ? new Uint8Array(bodyBuf) : undefined,
  });
}

const ensuredBuckets = new Set<string>();

async function ensureS3BucketExists(bucket: string): Promise<void> {
  if (ensuredBuckets.has(bucket)) return;
  const headRes = await signedS3Request({ method: 'HEAD', bucket });
  if (headRes.status === 200) {
    ensuredBuckets.add(bucket);
    return;
  }
  const createRes = await signedS3Request({ method: 'PUT', bucket });
  if (createRes.ok || createRes.status === 409) {
    ensuredBuckets.add(bucket);
    return;
  }
  const errTxt = await createRes.text().catch(() => '');
  throw new Error(`Unable to prepare S3 archive bucket "${bucket}" (${createRes.status}): ${errTxt.slice(0, 180)}`);
}

/**
 * Stores an object OUTSIDE Neon PostgreSQL (Neon S3 Bucket in production, or dedicated local
 * archive directory offline/tests) and reads it back immediately to verify SHA-256 integrity.
 */
export async function putVerifiedExternalObject(params: {
  key: string;
  content: string | Buffer;
  contentType?: string;
}): Promise<ExternalStoragePutResult> {
  const safeKey = params.key.replace(/^\/+/, '').replace(/\.\./g, '_');
  const bodyBuf = Buffer.isBuffer(params.content)
    ? params.content
    : Buffer.from(params.content, 'utf8');
  const expectedSha = sha256Buffer(bodyBuf);

  const s3Cfg = getS3Config();
  if (s3Cfg) {
    await ensureS3BucketExists(s3Cfg.bucket);
    const putRes = await signedS3Request({
      method: 'PUT',
      bucket: s3Cfg.bucket,
      key: safeKey,
      body: bodyBuf,
      contentType: params.contentType || 'application/octet-stream',
    });
    if (!putRes.ok) {
      const errTxt = await putRes.text().catch(() => '');
      throw new Error(`External S3 upload failed (${putRes.status}): ${errTxt.slice(0, 180)}`);
    }
    const etag = putRes.headers.get('etag');

    // Immediate read-back integrity verification before acknowledging persistence
    const verifyRes = await signedS3Request({
      method: 'GET',
      bucket: s3Cfg.bucket,
      key: safeKey,
    });
    if (!verifyRes.ok) {
      throw new Error(`External S3 verification read-back failed (${verifyRes.status}).`);
    }
    const readBackBuf = Buffer.from(await verifyRes.arrayBuffer());
    const readBackSha = sha256Buffer(readBackBuf);
    if (readBackSha !== expectedSha) {
      throw new Error(
        `External S3 checksum mismatch for ${safeKey}: expected ${expectedSha}, got ${readBackSha}.`
      );
    }

    return {
      driver: 'EXTERNAL_S3',
      bucket: s3Cfg.bucket,
      key: safeKey,
      checksumSha256: expectedSha,
      sizeBytes: bodyBuf.byteLength,
      etag,
      verifiedAt: new Date().toISOString(),
    };
  }

  // Offline / Local / Test filesystem external storage (strictly outside PostgreSQL)
  const rootDir = getLocalArchiveDir();
  const fullPath = path.join(/*turbopackIgnore: true*/ rootDir, safeKey);
  await fs.mkdir(path.dirname(fullPath), { recursive: true });
  await fs.writeFile(/*turbopackIgnore: true*/ fullPath, bodyBuf);

  // Immediate read-back integrity verification
  const readBackBuf = await fs.readFile(/*turbopackIgnore: true*/ fullPath);
  const readBackSha = sha256Buffer(readBackBuf);
  if (readBackSha !== expectedSha) {
    throw new Error(
      `External archive file checksum mismatch for ${safeKey}: expected ${expectedSha}, got ${readBackSha}.`
    );
  }

  return {
    driver: 'EXTERNAL_FS',
    bucket: path.basename(rootDir),
    key: safeKey,
    checksumSha256: expectedSha,
    sizeBytes: bodyBuf.byteLength,
    etag: expectedSha.slice(0, 16),
    verifiedAt: new Date().toISOString(),
  };
}

export async function getExternalObject(params: {
  key: string;
  bucket?: string | null;
}): Promise<ExternalStorageGetResult> {
  const safeKey = params.key.replace(/^\/+/, '').replace(/\.\./g, '_');
  const s3Cfg = getS3Config();
  if (s3Cfg) {
    const targetBucket = params.bucket?.trim() || s3Cfg.bucket;
    const res = await signedS3Request({
      method: 'GET',
      bucket: targetBucket,
      key: safeKey,
    });
    if (!res.ok) {
      throw new Error(`External object not found (${res.status}): ${safeKey}`);
    }
    const buf = Buffer.from(await res.arrayBuffer());
    return {
      driver: 'EXTERNAL_S3',
      bucket: targetBucket,
      key: safeKey,
      body: buf,
      checksumSha256: sha256Buffer(buf),
    };
  }

  const rootDir = getLocalArchiveDir();
  const fullPath = path.join(/*turbopackIgnore: true*/ rootDir, safeKey);
  const buf = await fs.readFile(/*turbopackIgnore: true*/ fullPath);
  return {
    driver: 'EXTERNAL_FS',
    bucket: path.basename(rootDir),
    key: safeKey,
    body: buf,
    checksumSha256: sha256Buffer(buf),
  };
}

export function isExternalS3Configured(): boolean {
  return getS3Config() !== null;
}
