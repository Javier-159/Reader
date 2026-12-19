import { DurableObject } from 'cloudflare:workers';
import { handle, Queue } from './service.mjs';

export class ReaderTasks extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.queue = new Queue(ctx.storage, env);
  }
  async fetch(request) {
    const { status, body } = await this.queue.run(await request.json());
    return Response.json(body, { status });
  }
  async alarm() {
    await this.queue.cleanup();
  }
}

export default { fetch: handle };
