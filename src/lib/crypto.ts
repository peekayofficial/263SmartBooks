import crypto from 'node:crypto';

function getEncryptionKey(): Buffer {
  const secret =
    process.env.BACKUP_ENCRYPTION_KEY ||
    process.env.AUTH_SECRET ||
    '263smartbooks-dev-secret-change-in-production-min-32-chars';
  return crypto.createHash('sha256').update(secret).digest();
}

export function sha256Hex(input: string): string {
  return crypto.createHash('sha256').update(input, 'utf8').digest('hex');
}

export function generateSecureToken(bytes = 24): string {
  return crypto.randomBytes(bytes).toString('hex');
}

/**
 * Encrypts sensitive JSON/text payloads at rest using AES-256-GCM authenticated encryption.
 */
export function encryptPayload(plaintext: string): string {
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return JSON.stringify({
    alg: 'aes-256-gcm',
    iv: iv.toString('base64'),
    tag: authTag.toString('base64'),
    data: encrypted.toString('base64'),
  });
}

export function decryptPayload(ciphertext: string): string {
  const parsed = JSON.parse(ciphertext) as {
    alg: string;
    iv: string;
    tag: string;
    data: string;
  };
  if (parsed.alg !== 'aes-256-gcm') {
    throw new Error('Unsupported encryption algorithm.');
  }
  const key = getEncryptionKey();
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    key,
    Buffer.from(parsed.iv, 'base64')
  );
  decipher.setAuthTag(Buffer.from(parsed.tag, 'base64'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(parsed.data, 'base64')),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}
