import { Kafka, Producer, Consumer, ConsumerSubscribeTopics, EachMessagePayload, KafkaConfig, ProducerRecord } from 'kafkajs';
import type { AppLogger } from '@blinkut/logger';
import * as fs from 'fs';
import * as path from 'path';

export interface KafkaClientConfig {
  clientId: string;
  brokers: string[];
  sasl?: {
    mechanism: 'plain' | 'scram-sha-256' | 'scram-sha-512';
    username: string;
    password: string;
  };
  ssl?: boolean;
}

export interface EventEnvelope<T = any> {
  event_id: string;
  event_type: string;
  timestamp: string;
  correlation_id?: string;
  version: string;
  payload: T;
}

export class KafkaClient {
  private kafka: Kafka;
  private producer?: Producer;
  private consumers: Map<string, Consumer> = new Map();
  private logger?: AppLogger;

  constructor(config: KafkaClientConfig, logger?: AppLogger) {
    this.logger = logger;

    const kafkaConfig: KafkaConfig = {
      clientId: config.clientId,
      brokers: config.brokers,
    };

    // Add SASL authentication if provided (for Aiven)
    if (config.sasl) {
      kafkaConfig.sasl = config.sasl as any;
    }

    // Enable SSL if specified (required for Aiven)
    if (config.ssl) {
      kafkaConfig.ssl = {
        rejectUnauthorized: true,
        ca: [this.loadCACertificate()].filter(Boolean) as string[],
      };
    }

    this.kafka = new Kafka(kafkaConfig);
    
    this.logger?.info('Kafka client initialized', {
      clientId: config.clientId,
      brokers: config.brokers,
    });
  }

  async getProducer(): Promise<Producer> {
    if (!this.producer) {
      this.producer = this.kafka.producer({
        allowAutoTopicCreation: false,
        transactionTimeout: 30000,
      });
      await this.producer.connect();
      this.logger?.info('Kafka producer connected');
    }
    return this.producer;
  }

  async publish(topic: string, event: EventEnvelope, key?: string): Promise<void> {
    try {
      const producer = await this.getProducer();
      
      const message: ProducerRecord = {
        topic,
        messages: [{
          key: key || event.event_id,
          value: JSON.stringify(event),
          headers: {
            'correlation-id': event.correlation_id || event.event_id,
            'event-type': event.event_type,
          },
        }],
      };

      await producer.send(message);
      
      this.logger?.debug('Event published', {
        topic,
        event_type: event.event_type,
        event_id: event.event_id,
      });
    } catch (error) {
      this.logger?.error('Failed to publish event', error as Error, {
        topic,
        event_type: event.event_type,
      });
      throw error;
    }
  }

  async subscribe(
    groupId: string,
    topics: string[],
    handler: (event: EventEnvelope, partition: number, offset: string) => Promise<void>,
  ): Promise<Consumer> {
    const consumer = this.kafka.consumer({
      groupId,
      sessionTimeout: 30000,
      heartbeatInterval: 3000,
    });

    await consumer.connect();
    await consumer.subscribe({ topics, fromBeginning: false });

    await consumer.run({
      eachMessage: async (payload: EachMessagePayload) => {
        const { topic, partition, message } = payload;
        
        try {
          const event: EventEnvelope = JSON.parse(message.value?.toString() || '{}');
          
          this.logger?.debug('Processing event', {
            topic,
            partition,
            offset: message.offset,
            event_type: event.event_type,
            event_id: event.event_id,
          });

          await handler(event, partition, message.offset);
          
        } catch (error) {
          this.logger?.error('Error processing message', error as Error, {
            topic,
            partition,
            offset: message.offset,
          });
          // Don't throw - let consumer continue
        }
      },
    });

    this.consumers.set(groupId, consumer);
    this.logger?.info('Kafka consumer started', { groupId, topics });
    
    return consumer;
  }

  async disconnect(): Promise<void> {
    if (this.producer) {
      await this.producer.disconnect();
      this.logger?.info('Kafka producer disconnected');
    }

    for (const [groupId, consumer] of this.consumers) {
      await consumer.disconnect();
      this.logger?.info('Kafka consumer disconnected', { groupId });
    }

    this.consumers.clear();
  }

  private loadCACertificate(): string | undefined {
    // Try to load CA certificate from workspace root
    const possiblePaths = [
      path.resolve(process.cwd(), 'ca-certificate.crt'),
      path.resolve(process.cwd(), '..', 'ca-certificate.crt'),
      path.resolve(process.cwd(), '..', '..', 'ca-certificate.crt'),
      path.resolve(__dirname, '..', '..', '..', 'ca-certificate.crt'),
    ];

    for (const certPath of possiblePaths) {
      try {
        if (fs.existsSync(certPath)) {
          const cert = fs.readFileSync(certPath, 'utf8');
          this.logger?.info('Loaded CA certificate for Kafka', { path: certPath });
          return cert;
        }
      } catch (error) {
        // Ignore and try next path
      }
    }

    this.logger?.warn('CA certificate not found for Kafka, SSL verification may fail');
    return undefined;
  }
}

export function createKafkaClient(config: KafkaClientConfig, logger?: AppLogger): KafkaClient {
  return new KafkaClient(config, logger);
}

// Helper to create event envelope
export function createEventEnvelope<T>(
  eventType: string,
  payload: T,
  correlationId?: string,
): EventEnvelope<T> {
  return {
    event_id: crypto.randomUUID(),
    event_type: eventType,
    timestamp: new Date().toISOString(),
    correlation_id: correlationId,
    version: '1',
    payload,
  };
}
