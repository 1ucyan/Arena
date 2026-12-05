// Stands in for the «cloudflare:workers» module when src/ runs on Node (server/node.js). Only
// the base class of src/live.js is needed for the import to load; on Node the live updates go
// through server/live.js instead of that Durable Object.
export class DurableObject {
  constructor(ctx, env) { this.ctx = ctx; this.env = env; }
}
