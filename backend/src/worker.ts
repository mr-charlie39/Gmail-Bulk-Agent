import { prisma } from './config/db';
import { logger } from './utils/logger';
import { startWorker, stopWorker } from './services/emailQueue.service';

/**
 * Option A: Always-on worker process (Railway / Render / Fly.io / Docker).
 * Processes pg-boss "email-send" (outbound SMTP + follow-ups) and "imap-poll" jobs
 * with graceful shutdown on SIGTERM/SIGINT so no active job or transport pool is dropped abruptly.
 */
async function bootstrapWorker() {
  try {
    await prisma.$connect();
    logger.info('[Worker] Connected to PostgreSQL.');

    await startWorker({
      onImapPoll: async () => {
        const { ImapPollerService } = await import('./services/imapPoller.service');
        await ImapPollerService.pollAllMailboxes();
      },
    });

    const shutdown = async (signal: string) => {
      logger.info(`[Worker] Received ${signal}. Shutting down gracefully...`);
      try {
        await stopWorker();
        await prisma.$disconnect();
        logger.info('[Worker] Clean shutdown completed.');
        process.exit(0);
      } catch (err) {
        logger.error('[Worker] Error during shutdown:', err);
        process.exit(1);
      }
    };

    process.on('SIGTERM', () => void shutdown('SIGTERM'));
    process.on('SIGINT', () => void shutdown('SIGINT'));
  } catch (err) {
    logger.error('[Worker] Failed to start worker:', err);
    process.exit(1);
  }
}

void bootstrapWorker();
