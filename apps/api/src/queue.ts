import amqp from "amqplib";
import { CrawlQueueEnvelope, CrawlTaskType } from "@btb/shared";
import { config } from "./config";

export const TIKTOK_PROFILE_CRAWL_QUEUE = "tiktok-profile-crawl";
export const TIKTOK_VIDEO_COMMENTS_CRAWL_QUEUE = "tiktok-video-comments-crawl";
export const TIKTOK_VIDEO_DOWNLOAD_QUEUE = "tiktok-video-download";
export const ANALYTICS_PROCESS_QUEUE = "analytics-process";

export interface CrawlQueueMessage {
  jobId: string;
  attempt?: number;
  maxAttempts?: number;
  lastError?: string;
  retryReason?: string;
  input: {
    username: string;
    limitVideos: number;
    maxCommentsPerVideo: number;
    crawlComments: boolean;
    crawlReplies: boolean;
    maxRepliesPerComment?: number;
    replyLeadOnly?: boolean;
    downloadVideos?: boolean;
    profileId?: string;
    proxyUrl?: string;
  };
}

export function queueNameForTask(type: CrawlTaskType | string) {
  if (type === CrawlTaskType.PROFILE_DISCOVERY) return TIKTOK_PROFILE_CRAWL_QUEUE;
  if (type === CrawlTaskType.VIDEO_COMMENTS) return TIKTOK_VIDEO_COMMENTS_CRAWL_QUEUE;
  if (type === CrawlTaskType.VIDEO_DOWNLOAD) return TIKTOK_VIDEO_DOWNLOAD_QUEUE;
  return ANALYTICS_PROCESS_QUEUE;
}

async function connectWithRetry(attempts = 10) {
  let lastError: unknown;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await amqp.connect(config.rabbitmqUrl);
    } catch (error) {
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, Math.min(1000 * attempt, 5000)));
    }
  }
  throw lastError;
}

export async function publishCrawlJob(message: CrawlQueueMessage) {
  await publishTaskMessage({
    runId: message.jobId,
    taskId: message.jobId,
    type: CrawlTaskType.PROFILE_DISCOVERY,
    username: message.input.username,
    input: message.input,
    attempt: message.attempt ?? 1,
    maxAttempts: message.maxAttempts ?? 3
  });
}

export async function publishTaskMessage(message: CrawlQueueEnvelope) {
  const connection = await connectWithRetry();
  const channel = await connection.createChannel();
  try {
    const queue = queueNameForTask(message.type);
    await channel.assertQueue(queue, { durable: true });
    const accepted = channel.sendToQueue(
      queue,
      Buffer.from(JSON.stringify(message)),
      {
        contentType: "application/json",
        persistent: true,
        messageId: message.taskId
      }
    );
    if (!accepted) {
      await new Promise((resolve) => channel.once("drain", resolve));
    }
  } finally {
    await channel.close();
    await connection.close();
  }
}
