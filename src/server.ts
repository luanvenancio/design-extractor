import { Harvester } from "./core/harvester";
import { Hono } from "hono";
import { serveStatic } from "hono/bun";
import { searchRoute } from "./http/routes/search";
import { SocketController } from "./http/controllers/socket-controller";
import { container } from "./container";

const app = new Hono();
const socketController = new SocketController({
  captureQueue: container.captureQueue,
  notifier: container.notificationService,
});

app.get("/", serveStatic({ path: "./public/index.html" }));
app.use("/uploads/*", serveStatic({ root: "./public" }));

app.route("/search", searchRoute);

export default {
  port: 3000,
  async fetch(req: Request, server: any) {
    const url = new URL(req.url);
    if (url.pathname === "/ws") {
      if (server.upgrade(req)) {
        return undefined;
      }
      return new Response("WebSocket upgrade failed", { status: 400 });
    }
    return app.fetch(req, server);
  },
  websocket: {
    message: socketController.handleMessage.bind(socketController),
    open: socketController.handleOpen.bind(socketController),
    close: socketController.handleClose.bind(socketController),
  },
};
