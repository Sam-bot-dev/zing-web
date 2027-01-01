/**
 * Pluggable Zing Realtime Transport Client.
 * Connects to the horizontally scaled WebSocket signaling cluster when configured,
 * with exponential backoff + jitter reconnect. Zero external dependencies.
 */
export class ZingRealtimeClient {
  /** @param {{ wsUrl: string, onEvent?: (msg: any) => void, onStatus?: (status: string) => void }} opts */
  constructor({ wsUrl, onEvent = () => {}, onStatus = () => {} }) {
    this.wsUrl = wsUrl;
    this.onEvent = onEvent;
    this.onStatus = onStatus;
    this.ws = null;
    this.userId = null;
    this.retries = 0;
    this.closedByUser = false;
    this.queue = [];
  }

  connect() {
    if (!this.wsUrl) return;
    this.closedByUser = false;
    this.onStatus('connecting');
    const ws = new WebSocket(this.wsUrl);
    this.ws = ws;

    ws.addEventListener('open', () => {
      this.retries = 0;
      this.onStatus('open');
      while (this.queue.length && ws.readyState === 1) {
        ws.send(JSON.stringify(this.queue.shift()));
      }
    });

    ws.addEventListener('message', ev => {
      let msg;
      try { msg = JSON.parse(ev.data); } catch { return; }
      if (msg.type === 'welcome') this.userId = msg.userId;
      this.onEvent(msg);
    });

    ws.addEventListener('close', () => {
      this.onStatus('closed');
      if (this.closedByUser) return;
      const base = Math.min(15_000, 500 * Math.pow(2, this.retries));
      const jitter = Math.random() * 400;
      this.retries += 1;
      setTimeout(() => this.connect(), base + jitter);
    });

    ws.addEventListener('error', () => {
      this.onStatus('error');
    });
  }

  send(payload) {
    if (this.ws && this.ws.readyState === 1) {
      this.ws.send(JSON.stringify(payload));
    } else if (this.queue.length < 50) {
      this.queue.push(payload);
    }
  }

  disconnect() {
    this.closedByUser = true;
    try { this.ws?.close(1000, 'bye'); } catch {}
    this.ws = null;
  }
}
