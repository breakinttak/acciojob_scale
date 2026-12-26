export interface Config {
  port: number;
  nodeEnv: string;
  
  // PostgreSQL
  postgres: {
    host: string;
    port: number;
    database: string;
    user: string;
    password: string;
    ssl?: boolean;
  };
  
  // Redis
  redis: {
    host: string;
    port: number;
    password?: string;
  };
  
  // Kafka
  kafka: {
    brokers: string[];
    clientId: string;
    sasl?: {
      mechanism: 'plain' | 'scram-sha-256' | 'scram-sha-512';
      username: string;
      password: string;
    };
    ssl?: boolean;
  };
  
  // Business logic
  reservationTtlSeconds: number;
  enableEvalEndpoints: boolean;
  logLevel: string;
}

export function loadConfig(): Config {
  return {
    port: parseInt(process.env.PORT || '3002', 10),
    nodeEnv: process.env.NODE_ENV || 'development',
    
    postgres: {
      host: process.env.POSTGRES_HOST || 'localhost',
      port: parseInt(process.env.POSTGRES_PORT || '5432', 10),
      database: process.env.POSTGRES_DB || 'blinkut',
      user: process.env.POSTGRES_USER || 'blinkut',
      password: process.env.POSTGRES_PASSWORD || 'blinkut_dev',
      ssl: process.env.POSTGRES_SSL === 'true' || process.env.POSTGRES_HOST?.includes('aivencloud') ? true : false,
    },
    
    redis: {
      host: process.env.REDIS_HOST || 'localhost',
      port: parseInt(process.env.REDIS_PORT || '6379', 10),
      password: process.env.REDIS_PASSWORD || undefined,
    },
    
    kafka: {
      brokers: (process.env.KAFKA_BROKERS || 'localhost:9092').split(','),
      clientId: process.env.KAFKA_CLIENT_ID || 'blinkut-inventory',
      sasl: process.env.KAFKA_SASL_USERNAME ? {
        mechanism: (process.env.KAFKA_SASL_MECHANISM as any) || 'scram-sha-256',
        username: process.env.KAFKA_SASL_USERNAME,
        password: process.env.KAFKA_SASL_PASSWORD || '',
      } : undefined,
      ssl: process.env.KAFKA_SECURITY_PROTOCOL === 'SASL_SSL',
    },
    
    reservationTtlSeconds: parseInt(process.env.RESERVATION_TTL || '600', 10),
    enableEvalEndpoints: process.env.ENABLE_EVAL_ENDPOINTS === 'true',
    logLevel: process.env.LOG_LEVEL || 'info',
  };
}
