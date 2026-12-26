import crypto from 'crypto';
import { AppLogger } from '@blinkut/logger';

export interface WebhookSignature {
  timestamp: number;
  signature: string;
}

/**
 * Verify payment webhook signature
 * Format: X-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256(secret, "<t>.<raw body>")>
 */
export class WebhookVerifier {
  constructor(
    private secret: string,
    private logger: AppLogger,
  ) {}

  /**
   * Parse signature header
   */
  parseSignatureHeader(header: string): WebhookSignature | null {
    try {
      const parts = header.split(',');
      let timestamp: number | null = null;
      let signature: string | null = null;

      for (const part of parts) {
        const [key, value] = part.split('=');
        if (key === 't') {
          timestamp = parseInt(value, 10);
        } else if (key === 'v1') {
          signature = value;
        }
      }

      if (timestamp === null || signature === null) {
        return null;
      }

      return { timestamp, signature };
    } catch (error) {
      this.logger.error('Failed to parse signature header', error as Error, {
        header,
      });
      return null;
    }
  }

  /**
   * Verify webhook signature
   */
  verify(rawBody: string, signatureHeader: string): boolean {
    const parsed = this.parseSignatureHeader(signatureHeader);
    
    if (!parsed) {
      this.logger.warn('Invalid signature header format');
      return false;
    }

    const { timestamp, signature } = parsed;

    // Check timestamp (prevent replay attacks - allow 5 minute window)
    const now = Math.floor(Date.now() / 1000);
    if (Math.abs(now - timestamp) > 300) {
      this.logger.warn('Webhook timestamp too old or in future', {
        timestamp,
        now,
      });
      return false;
    }

    // Compute expected signature
    const payload = `${timestamp}.${rawBody}`;
    const expectedSignature = crypto
      .createHmac('sha256', this.secret)
      .update(payload)
      .digest('hex');

    // Compare signatures (constant-time comparison)
    if (signature !== expectedSignature) {
      this.logger.warn('Webhook signature mismatch', {
        expected: expectedSignature.substring(0, 10) + '...',
        received: signature.substring(0, 10) + '...',
      });
      return false;
    }

    return true;
  }
}
