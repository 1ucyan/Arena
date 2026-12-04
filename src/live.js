// Live updates. One Durable Object per tournament holds the WebSockets of its open pages and
// screens; after a change the Worker tells it the new version and it passes that on. The pages
// then fetch the tournament themselves, so nothing private travels over the socket.
// Sockets use the hibernation API: between messages the object sleeps and costs nothing, and the
// pages' pings are answered without waking it.
import {DurableObject} from "cloudflare:workers";

export class TournamentLive extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }
  async fetch(request) {
    if (request.headers.get("Upgrade") === "websocket") {
      const {0: page, 1: server} = new WebSocketPair();
      this.ctx.acceptWebSocket(server);
      return new Response(null, {status: 101, webSocket: page});
    }
    const {version} = await request.json();
    const message = JSON.stringify({version});
    for (const socket of this.ctx.getWebSockets()) {
      try { socket.send(message); } catch { /* the page has gone */ }
    }
    return new Response(null, {status: 204});
  }
  async webSocketMessage() {}
  async webSocketClose(socket, code) {
    try { socket.close(code === 1005 || code === 1006 ? 1000 : code, ""); } catch { /* already closed */ }
  }
  async webSocketError(socket) {
    try { socket.close(1011, ""); } catch { /* already closed */ }
  }
}

/** Tells the tournament's open pages about a new version. Without the binding it does nothing. */
export async function notify(env, id, version) {
  if (!env.LIVE) return;
  try {
    await env.LIVE.get(env.LIVE.idFromName(id)).fetch("https://live/notify", {method: "POST", body: JSON.stringify({version})});
  } catch (error) {
    console.error("Live update failed:", error instanceof Error ? error.message : "unknown");
  }
}
