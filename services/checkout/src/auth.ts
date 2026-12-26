import { FastifyRequest } from 'fastify';
import { AppLogger } from '@blinkut/logger';

/**
 * Extract user ID from request
 * For checkout, user authentication is typically required
 */
export function extractUserId(request: FastifyRequest, logger: AppLogger, required: boolean = true): string | null {
  // Check x-user-id header (set by gateway or for testing)
  const userIdHeader = request.headers['x-user-id'] as string;
  if (userIdHeader) {
    return userIdHeader;
  }

  // Check Authorization header
  const authHeader = request.headers.authorization as string;
  if (authHeader) {
    // Simple bearer token parsing
    const token = authHeader.replace(/^Bearer\s+/i, '');
    if (token) {
      // For now, treat token as user ID
      // In production: decode JWT and extract user_id claim
      return token;
    }
  }

  if (required) {
    logger.warn('No user ID found in request (required for checkout)', {
      path: request.url,
    });
    return null;
  }

  return null;
}
