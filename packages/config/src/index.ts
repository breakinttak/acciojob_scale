export type LogLevel = 'trace' | 'debug' | 'info' | 'warn' | 'error' | 'fatal';

export interface DatabaseConfig {
  host: string;
  port: number;
  database: string;
  user: string;
  password: string;
  ssl?: boolean;
}

export interface RedisConfig {
  host: string;
  port: number;
  password?: string;
}

export interface KafkaConfig {
  brokers: string[];
  clientId: string;
  groupId?: string;
  sasl?: {
    mechanism: 'plain' | 'scram-sha-256' | 'scram-sha-512';
    username: string;
    password: string;
  };
  ssl?: boolean;
}

export interface BaseServiceConfig {
  port: number;
  nodeEnv: string;
  logLevel: LogLevel;
  postgres: DatabaseConfig;
  testPostgres?: DatabaseConfig; // Separate test database for evaluations
  redis: RedisConfig;
  kafka: KafkaConfig;
}

export interface InventoryServiceConfig extends BaseServiceConfig {
  reservationTtlSeconds: number;
  enableEvalEndpoints: boolean;
}

export interface CatalogServiceConfig extends BaseServiceConfig {
  cacheTtlSeconds: number;
}

export interface CheckoutServiceConfig extends BaseServiceConfig {
  inventoryServiceUrl: string;
  paymentServiceUrl: string;
  paymentApiKey: string; // Stripe API key (or mock key)
  paymentWebhookSecret: string;
  sagaTimeoutMs: number;
}

/**
 * Load environment variables and parse configuration
 */
function loadEnv(key: string, defaultValue?: string): string {
  return process.env[key] || defaultValue || '';
}

function loadEnvInt(key: string, defaultValue: number): number {
  const value = process.env[key];
  return value ? parseInt(value, 10) : defaultValue;
}

function loadEnvBool(key: string, defaultValue: boolean = false): boolean {
  const value = process.env[key];
  if (!value) return defaultValue;
  return value === 'true' || value === '1';
}

/**
 * Load shared configuration (Postgres, Redis, Kafka)
 */
function loadBaseConfig(serviceName: string, defaultPort: number, defaultGroupId?: string): BaseServiceConfig {
  const postgresHost = loadEnv('POSTGRES_HOST', 'localhost');
  const kafkaBrokers = loadEnv('KAFKA_BROKERS', 'localhost:9092').split(',');
  
  // Test database configuration (optional, for evaluations)
  const testPostgresHost = loadEnv('TEST_POSTGRES_HOST');
  const testPostgres = testPostgresHost ? {
    host: testPostgresHost,
    port: loadEnvInt('TEST_POSTGRES_PORT', 5432),
    database: loadEnv('TEST_POSTGRES_DB', 'blinkut_test'),
    user: loadEnv('TEST_POSTGRES_USER', 'blinkut'),
    password: loadEnv('TEST_POSTGRES_PASSWORD', 'blinkut_dev'),
    ssl: loadEnvBool('TEST_POSTGRES_SSL') || testPostgresHost.includes('aivencloud'),
  } : undefined;
  
  return {
    port: loadEnvInt('PORT', defaultPort),
    nodeEnv: loadEnv('NODE_ENV', 'development'),
    logLevel: (loadEnv('LOG_LEVEL', 'info') as LogLevel),
    
    postgres: {
      host: postgresHost,
      port: loadEnvInt('POSTGRES_PORT', 5432),
      database: loadEnv('POSTGRES_DB', 'blinkut'),
      user: loadEnv('POSTGRES_USER', 'blinkut'),
      password: loadEnv('POSTGRES_PASSWORD', 'blinkut_dev'),
      ssl: loadEnvBool('POSTGRES_SSL') || postgresHost.includes('aivencloud'),
    },
    
    testPostgres,
    
    redis: {
      host: loadEnv('REDIS_HOST', 'localhost'),
      port: loadEnvInt('REDIS_PORT', 6379),
      password: loadEnv('REDIS_PASSWORD') || undefined,
    },
    
    kafka: {
      brokers: kafkaBrokers,
      clientId: loadEnv('KAFKA_CLIENT_ID', `blinkut-${serviceName}`),
      groupId: loadEnv('KAFKA_GROUP_ID', defaultGroupId),
      sasl: loadEnv('KAFKA_SASL_USERNAME') ? {
        mechanism: (loadEnv('KAFKA_SASL_MECHANISM', 'scram-sha-256') as any),
        username: loadEnv('KAFKA_SASL_USERNAME'),
        password: loadEnv('KAFKA_SASL_PASSWORD', ''),
      } : undefined,
      ssl: loadEnv('KAFKA_SECURITY_PROTOCOL') === 'SASL_SSL',
    },
  };
}

/**
 * Load Inventory service configuration
 */
export function loadInventoryConfig(): InventoryServiceConfig {
  const base = loadBaseConfig('inventory', 3002);
  
  return {
    ...base,
    reservationTtlSeconds: loadEnvInt('RESERVATION_TTL', 600),
    enableEvalEndpoints: loadEnvBool('ENABLE_EVAL_ENDPOINTS', false),
  };
}

/**
 * Load Catalog service configuration
 */
export function loadCatalogConfig(): CatalogServiceConfig {
  const base = loadBaseConfig('catalog', 3001, 'catalog-consumer-group');
  
  return {
    ...base,
    cacheTtlSeconds: loadEnvInt('CACHE_TTL_SECONDS', 60),
  };
}

/**
 * Load Checkout service configuration
 */
export function loadCheckoutConfig(): CheckoutServiceConfig {
  const base = loadBaseConfig('checkout', 3003, 'checkout-consumer-group');
  
  return {
    ...base,
    inventoryServiceUrl: loadEnv('INVENTORY_SERVICE_URL', 'http://localhost:3002'),
    paymentServiceUrl: loadEnv('PAYMENT_SERVICE_URL', 'http://localhost:3004'),
    paymentApiKey: loadEnv('PAYMENT_API_KEY', 'sk_test_mock_key'),
    paymentWebhookSecret: loadEnv('PAYMENT_WEBHOOK_SECRET', 'whsec_test_mock_secret'),
    sagaTimeoutMs: loadEnvInt('SAGA_TIMEOUT_MS', 30000),
  };
}
