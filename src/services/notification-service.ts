import type { ServerWebSocket } from "bun";
import type { MainRedisClient } from "../container";

type WebSocketContext = {};

export class NotificationService {
  private subscriber: MainRedisClient;
  private jobSubscriptions: Map<string, ServerWebSocket<WebSocketContext>>;
  private clientSubscriptions: Map<
    ServerWebSocket<WebSocketContext>,
    Set<string>
  >;

  constructor(redisClient: MainRedisClient) {
    this.subscriber = redisClient.duplicate();
    this.jobSubscriptions = new Map();
    this.clientSubscriptions = new Map();
    this.listenForMessages();
  }

  private async listenForMessages() {
    await this.subscriber.connect();
    console.log("[NotificationService] Listening for job progress...");
    await this.subscriber.pSubscribe("job-progress:*", (message, channel) => {
      const jobId = channel.split(":")[1];
      if (!jobId) return;

      const ws = this.jobSubscriptions.get(jobId);

      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(message);
      } else if (ws) {
        this.unsubscribeFromJob(jobId);
      }
    });
  }

  public subscribeToJob(jobId: string, ws: ServerWebSocket<WebSocketContext>) {
    this.jobSubscriptions.set(jobId, ws);

    if (!this.clientSubscriptions.has(ws)) {
      this.clientSubscriptions.set(ws, new Set());
    }
    this.clientSubscriptions.get(ws)!.add(jobId);
    console.log(`[NotificationService] WS client subscribed to job ${jobId}`);
  }

  public unsubscribeFromJob(jobId: string) {
    const ws = this.jobSubscriptions.get(jobId);
    if (ws) {
      this.jobSubscriptions.delete(jobId);
      const jobs = this.clientSubscriptions.get(ws);
      if (jobs) {
        jobs.delete(jobId);
        if (jobs.size === 0) {
          this.clientSubscriptions.delete(ws);
        }
      }
    }
  }

  public unsubscribeFromAll(ws: ServerWebSocket<WebSocketContext>) {
    const jobs = this.clientSubscriptions.get(ws);
    if (jobs) {
      for (const jobId of jobs) {
        this.jobSubscriptions.delete(jobId);
      }
      this.clientSubscriptions.delete(ws);
      console.log(
        `[NotificationService] WS client unsubscribed from ${jobs.size} jobs.`
      );
    }
  }
}
