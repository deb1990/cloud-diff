import { createHmac, timingSafeEqual } from 'node:crypto';

const TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

interface TokenPayload {
  checkRunId: string;
  sha: string;
  exp: number;
}

/**
 * Generate a short-lived HMAC token to embed in the CI report.
 * The GitHub App verifies this before approving.
 */
export function generateApproveToken(
  checkRunId: string,
  sha: string,
  secret: string
): string {
  const exp = Date.now() + TTL_MS;
  const payload: TokenPayload = { checkRunId, sha, exp };
  const payloadB64 = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = createHmac('sha256', secret).update(payloadB64).digest('base64url');
  return `${payloadB64}.${sig}`;
}

/**
 * Verify and decode an approve token.
 * Throws if invalid, tampered, or expired.
 */
export function verifyApproveToken(
  token: string,
  expectedCheckRunId: string,
  expectedSha: string,
  secret: string
): void {
  const parts = token.split('.');
  if (parts.length !== 2) throw new Error('Malformed token');
  const [payloadB64, sig] = parts;

  const expectedSig = createHmac('sha256', secret).update(payloadB64).digest('base64url');
  const sigBuf = Buffer.from(sig, 'base64url');
  const expectedBuf = Buffer.from(expectedSig, 'base64url');

  if (sigBuf.length !== expectedBuf.length || !timingSafeEqual(sigBuf, expectedBuf)) {
    throw new Error('Invalid token signature');
  }

  const payload: TokenPayload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString());

  if (Date.now() > payload.exp) throw new Error('Token expired');
  if (payload.checkRunId !== expectedCheckRunId) throw new Error('Token checkRunId mismatch');
  if (payload.sha !== expectedSha) throw new Error('Token sha mismatch');
}
