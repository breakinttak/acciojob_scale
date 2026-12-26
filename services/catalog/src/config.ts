export interface Config {
  port: number;
  nodeEnv: string;
  
  // PostgreSQL (read replica or same as main)
  postgres: {
    host: string;
    port: number;
    database: string;
    user: string;
    password: string;
    ssl?: boolean;
  };
  
  // Redis (cache layer)
  redis: {
    host: string;
    port: number;
    password?: string;
  };
  
  // Kafka
  kafka: {
    brokers: string[];
    clientId: string;
    groupId: string;
    sasl?: {
      mechanism: 'plain' | 'scram-sha-256' | 'scram-sha-512';
      username: string;
      password: string;
    };
    ssl?: boolean;
  };
  
  // Cache settings
  cacheTtlSeconds: number;
  logLevel: string;
}

export function loadConfig(): Config {
  return {
    port: parseInt(process.env.PORT || '3001', 10),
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
      clientId: process.env.KAFKA_CLIENT_ID || 'blinkut-catalog',
      groupId: process.env.KAFKA_GROUP_ID || 'catalog-consumer-group',
      sasl: process.env.KAFKA_SASL_USERNAME ? {
        mechanism: (process.env.KAFKA_SASL_MECHANISM as any) || 'scram-sha-256',
        username: process.env.KAFKA_SASL_USERNAME,
        password: process.env.KAFKA_SASL_PASSWORD || '',
      } : undefined,
      ssl: process.env.KAFKA_SECURITY_PROTOCOL === 'SASL_SSL',
    },
    
    cacheTtlSeconds: parseInt(process.env.CACHE_TTL_SECONDS || '60', 10),
    logLevel: process.env.LOG_LEVEL || 'info',
  };
}
