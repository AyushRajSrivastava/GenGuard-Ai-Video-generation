import { Queue } from "bullmq";
import type { AppConfig } from "../config/env.js";

export const GENERATION_QUEUE_NAME = "video-generation";

export interface GenerationJobPayload {
  jobId: string;
  userId: string;
  requestId: string;
  prompt: string;
  cost: number;
}

export interface JobQueueClient {
  enqueue(payload: GenerationJobPayload, maxAttempts: number): Promise<void>;
  getQueueCounts(): Promise<{ waiting: number; active: number; delayed: number; failed: number }>;
  close(): Promise<void>;
}

export function createBullMqQueue(config: AppConfig): JobQueueClient {
  const queue = new Queue<GenerationJobPayload>(GENERATION_QUEUE_NAME, {
    connection: {
      host: config.REDIS_HOST,
      port: config.REDIS_PORT,
      password: config.REDIS_PASSWORD || undefined,
      maxRetriesPerRequest: null
    }
  });

  return {
    async enqueue(payload, maxAttempts) {
      // Use the PostgreSQL jobs.id UUID directly as BullMQ's jobId so
      // retries and the outbox sweeper never create duplicate queue items.
      await queue.add("generate", payload, {
        jobId: payload.jobId,
        attempts: maxAttempts,
        backoff: { type: "exponential", delay: 2000 },
        removeOnComplete: { age: 3600, count: 500 },
        removeOnFail: { age: 86400, count: 500 }
      });
    },

    async getQueueCounts() {
      const counts = await queue.getJobCounts("waiting", "active", "delayed", "failed");
      return {
        waiting: counts.waiting ?? 0,
        active: counts.active ?? 0,
        delayed: counts.delayed ?? 0,
        failed: counts.failed ?? 0
      };
    },

    async close() {
      await queue.close();
    }
  };
}
