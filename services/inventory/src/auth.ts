import { FastifyRequest } from 'fastify';
import { AppLogger } from '@blinkut/logger';

/**
 * Extract user ID from request
 * Priority: x-user-id header (from gateway) > Authorization token > error
 */
export function extractUserId(request: FastifyRequest, logger: AppLogger, required: boolean = false): string | null {
  // Check x-user-id header (set by gateway or for testing)
  const userIdHeader = request.headers['x-user-id'] as string;
  if (userIdHeader) {
    return userIdHeader;
  }

  // Check Authorization header
  const authHeader = request.headers.authorization as string;
  if (authHeader) {
    // Simple bearer token parsing (in real app, would decode JWT)
    const token = authHeader.replace(/^Bearer\s+/i, '');
    if (token) {
      // For now, treat token as user ID
      // In production: decode JWT and extract user_id claim
      return token;
    }
  }

  if (required) {
    logger.warn('No user ID found in request', {
      path: request.url,
      headers: Object.keys(request.headers),
    });
    return null;
  }

  // For testing/development: generate anonymous user
  return null;
}
