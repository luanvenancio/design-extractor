import type { Queue } from "bullmq";
import type { ServerWebSocket } from "bun";
import { WebSocketMessageSchema } from "../../domain/schema";
import type { NotificationService } from "../../services/notification-service";

type WebSocketContext = {};

export class SocketController {
  private captureQueue: Queue;
  private notifier: NotificationService;

  constructor(dependencies: {
    captureQueue: Queue;
    notifier: NotificationService;
  }) {
    this.captureQueue = dependencies.captureQueue;
    this.notifier = dependencies.notifier;
  }

  public async handleMessage(
    ws: ServerWebSocket<WebSocketContext>,
    message: string | Buffer
  ) {
    const data = JSON.parse(message.toString());
    const parsed = WebSocketMessageSchema.safeParse(data);

    if (!parsed.success) {
      this.sendError(ws, "Invalid message format", parsed.error.flatten());
      return;
    }

    try {
      const job = await this.captureQueue.add("capture-url", {
        url: parsed.data.url,
      });
      if (!job.id) throw new Error("Job ID was not returned.");

      this.notifier.subscribeToJob(job.id, ws);

      this.sendMessage(ws, "STATUS", {
        message: "Request received. Job queued.",
        jobId: job.id,
      });
    } catch (error) {
      console.error("[SocketController] Failed to add job to queue:", error);
      this.sendError(ws, "Could not queue capture request.");
    }
  }

  public handleOpen(ws: ServerWebSocket<WebSocketContext>) {
    console.log("[SocketController] Client connected.");
    this.sendMessage(ws, "STATUS", { message: "Connection established." });
  }

  public handleClose(
    ws: ServerWebSocket<WebSocketContext>,
    code: number,
    reason: string
  ) {
    console.log(`[SocketController] Client disconnected: ${code} ${reason}`);
    this.notifier.unsubscribeFromAll(ws);
  }

  private sendMessage(
    ws: ServerWebSocket<WebSocketContext>,
    type: string,
    payload: object
  ) {
    ws.send(JSON.stringify({ type, payload }));
  }

  private sendError(
    ws: ServerWebSocket<WebSocketContext>,
    message: string,
    details?: object
  ) {
    ws.send(JSON.stringify({ type: "ERROR", error: { message, details } }));
  }
}
