import pino from 'pino';
import type { Logger } from 'pino';

export interface LoggerOptions {
  serviceName: string;
  level?: pino.Level;
}

export interface LogContext {
  correlationId?: string;
  userId?: string;
  requestId?: string;
  [key: string]: unknown;
}

class AppLogger {
  private logger: Logger;
  private serviceName: string;

  constructor(options: LoggerOptions) {
    this.serviceName = options.serviceName;
    
    this.logger = pino({
      level: options.level || process.env.LOG_LEVEL || 'info',
      transport: process.env.NODE_ENV !== 'production' 
        ? {
            target: 'pino-pretty',
            options: {
              colorize: true,
              translateTime: 'HH:MM:ss Z',
              ignore: 'pid,hostname',
            },
          }
        : undefined,
      base: {
        service: this.serviceName,
        env: process.env.NODE_ENV || 'development',
      },
      timestamp: pino.stdTimeFunctions.isoTime,
    });
  }

  child(context: LogContext): Logger {
    return this.logger.child(context);
  }

  info(msg: string, context?: LogContext): void {
    this.logger.info(context, msg);
  }

  error(msg: string, error?: Error | unknown, context?: LogContext): void {
    const errorContext = error instanceof Error
      ? { err: { message: error.message, stack: error.stack }, ...context }
      : { error, ...context };
    this.logger.error(errorContext, msg);
  }

  warn(msg: string, context?: LogContext): void {
    this.logger.warn(context, msg);
  }

  debug(msg: string, context?: LogContext): void {
    this.logger.debug(context, msg);
  }

  fatal(msg: string, error?: Error, context?: LogContext): void {
    const errorContext = error
      ? { err: { message: error.message, stack: error.stack }, ...context }
      : context;
    this.logger.fatal(errorContext, msg);
  }

  getLogger(): Logger {
    return this.logger;
  }
}

export function createLogger(options: LoggerOptions): AppLogger {
  return new AppLogger(options);
}

export { Logger, AppLogger };
