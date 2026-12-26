import { describe, it, expect, beforeEach, vi } from 'vitest';
import { PaymentClient } from '../clients/payment-client';
import type { AppLogger } from '@blinkut/logger';

// Mock fetch
global.fetch = vi.fn();

describe('PaymentClient', () => {
  let client: PaymentClient;
  let mockLogger: AppLogger;

  beforeEach(() => {
    mockLogger = {
      info: vi.fn(),
      error: vi.fn(),
      debug: vi.fn(),
      warn: vi.fn(),
    } as any;

    client = new PaymentClient(
      'http://localhost:3004',
      'sk_test_123',
      mockLogger
    );

    vi.clearAllMocks();
  });

  describe('createPaymentIntent', () => {
    it('should successfully create payment intent', async () => {
      const mockResponse = {
        id: 'pi_123',
        object: 'payment_intent',
        amount: 10000,
        currency: 'usd',
        status: 'requires_payment_method',
        client_secret: 'pi_123_secret_abc',
        metadata: {},
      };

      (global.fetch as any).mockResolvedValue({
        ok: true,
        json: async () => mockResponse,
      });

      const result = await client.createPaymentIntent({
        amount: 10000,
        currency: 'usd',
        metadata: { order_id: 'order_123' },
      });

      expect(result).toEqual(mockResponse);
      expect(mockLogger.info).toHaveBeenCalledWith(
        'Payment intent created',
        expect.any(Object)
      );
    });

    it('should handle API errors', async () => {
      (global.fetch as any).mockResolvedValue({
        ok: false,
        json: async () => ({
          error: { message: 'Invalid amount', type: 'invalid_request_error' },
        }),
      });

      await expect(
        client.createPaymentIntent({
          amount: -100,
          currency: 'usd',
        })
      ).rejects.toThrow('Invalid amount');

      expect(mockLogger.error).toHaveBeenCalled();
    });

    it('should handle network errors', async () => {
      (global.fetch as any).mockRejectedValue(new Error('Network error'));

      await expect(
        client.createPaymentIntent({
          amount: 10000,
          currency: 'usd',
        })
      ).rejects.toThrow('Network error');

      expect(mockLogger.error).toHaveBeenCalled();
    });
  });

  describe('confirmPaymentIntent', () => {
    it('should successfully confirm payment intent', async () => {
      const mockResponse = {
        id: 'pi_123',
        object: 'payment_intent',
        amount: 10000,
        currency: 'usd',
        status: 'processing',
        client_secret: 'pi_123_secret_abc',
        metadata: {},
      };

      (global.fetch as any).mockResolvedValue({
        ok: true,
        json: async () => mockResponse,
      });

      const result = await client.confirmPaymentIntent('pi_123');

      expect(result).toEqual(mockResponse);
      expect(mockLogger.info).toHaveBeenCalledWith(
        'Payment intent confirmed',
        expect.any(Object)
      );
    });

    it('should handle already confirmed payment', async () => {
      (global.fetch as any).mockResolvedValue({
        ok: false,
        json: async () => ({
          error: {
            message: 'This PaymentIntent was previously confirmed',
            type: 'invalid_request_error',
          },
        }),
      });

      await expect(
        client.confirmPaymentIntent('pi_123')
      ).rejects.toThrow('This PaymentIntent was previously confirmed');
    });
  });

  describe('getPaymentIntent', () => {
    it('should successfully retrieve payment intent', async () => {
      const mockResponse = {
        id: 'pi_123',
        object: 'payment_intent',
        amount: 10000,
        currency: 'usd',
        status: 'succeeded',
        client_secret: 'pi_123_secret_abc',
        metadata: {},
      };

      (global.fetch as any).mockResolvedValue({
        ok: true,
        json: async () => mockResponse,
      });

      const result = await client.getPaymentIntent('pi_123');

      expect(result).toEqual(mockResponse);
    });

    it('should handle not found', async () => {
      (global.fetch as any).mockResolvedValue({
        ok: false,
        json: async () => ({
          error: {
            message: "No such payment_intent: 'pi_999'",
            type: 'invalid_request_error',
          },
        }),
      });

      await expect(
        client.getPaymentIntent('pi_999')
      ).rejects.toThrow("No such payment_intent: 'pi_999'");
    });
  });

  describe('cancelPaymentIntent', () => {
    it('should successfully cancel payment intent', async () => {
      const mockResponse = {
        id: 'pi_123',
        object: 'payment_intent',
        amount: 10000,
        currency: 'usd',
        status: 'canceled',
        client_secret: 'pi_123_secret_abc',
        metadata: {},
      };

      (global.fetch as any).mockResolvedValue({
        ok: true,
        json: async () => mockResponse,
      });

      const result = await client.cancelPaymentIntent('pi_123');

      expect(result).toEqual(mockResponse);
      expect(mockLogger.info).toHaveBeenCalledWith(
        'Payment intent canceled',
        expect.any(Object)
      );
    });

    it('should handle cannot cancel succeeded payment', async () => {
      (global.fetch as any).mockResolvedValue({
        ok: false,
        json: async () => ({
          error: {
            message: 'You cannot cancel this PaymentIntent because it has a status of succeeded',
            type: 'invalid_request_error',
          },
        }),
      });

      await expect(
        client.cancelPaymentIntent('pi_123')
      ).rejects.toThrow('You cannot cancel this PaymentIntent');
    });
  });
});
