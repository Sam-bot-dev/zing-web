# Zing Scaling Architecture (10 → 10,000 → 1,000,000+ Concurrent Users)

The static GitHub Pages frontend (`index.html`) uses peer-to-peer WebRTC **mesh** via public PeerJS signaling so friends can demo immediately with zero backend cost.

To scale reliably to **millions of concurrent users**, media and signaling must move off P2P mesh onto the layered architecture included in [`server/`](../server/), [`infra/`](../infra/), and [`docker-compose.yml`](../docker-compose.yml):

```mermaid
flowchart LR
    U["Web & Mobile Clients (CDN / Edge)"] --> LB["Global Anycast LB (Cloudflare / Envoy / NGINX)"]
    LB --> WS1["Signaling Node 1 (Stateless WS)"]
    LB --> WS2["Signaling Node 2..N (Autoscale)"]
    WS1 <--> REDIS["Redis Cluster (Pub/Sub + Sharded Queues)"]
    WS2 <--> REDIS
    U <--> SFU["SFU Media Cluster (LiveKit / mediasoup)"]
    U <--> TURN["Geo-Distributed coturn (HMAC Ephemeral Auth)"]
    WS1 --> OBS["Prometheus /metrics + Structured Logs"]
```

## Scaling Stages

| Scale | Media Topology | Signaling | Estimated Bottleneck |
|---|---|---|---|
| **2–6 users/room** (current GitHub Pages demo) | P2P WebRTC Mesh | Public PeerJS | Client upload (`N-1` video streams) |
| **1K–50K online** | 1 region SFU (LiveKit) + coturn | 2–4x `server/` nodes + Redis | Regional egress bandwidth |
| **1M+ online** | Multi-region SFU clusters (Go/C++) + Anycast TURN | Autoscaled stateless WS pods + sharded Redis Streams | Abuse/spam filtering, moderation pipeline, TURN egress cost |

## What's Already Implemented in `server/`

1. **`src/index.mjs`** — Stateless WebSocket signaling edge with:
   - `/healthz`, `/readyz` (drains cleanly on `SIGTERM`), and Prometheus `/metrics`
   - `/api/turn` for short-lived HMAC-SHA1 `coturn` credentials
   - `/api/sfu-token` for HS256 LiveKit-compatible room JWTs
   - Heartbeat ping/pong sweeps so dead sockets cannot leak memory
2. **`src/matchmaker.mjs`** — **O(1) interest-tag sharded matchmaking** with random fallback queue, mutual blocklist checks, and stale-entry eviction.
3. **`src/rooms.mjs`** — Server-authoritative room registry enforcing **host-only permissions** (`kick`, `allowBack`, `Open Jam` stage toggle) and synced Study Pomodoro state.
4. **`src/rateLimiter.mjs`** — Memory-bounded token bucket limiter (per-IP connection + per-socket message flood protection).
5. **`src/bus.mjs`** — Pluggable Redis Pub/Sub bus for cross-node signaling (transparently falls back to in-memory for single-node dev).

## Running the Multi-Node Stack Locally

```bash
docker compose up --build
```

Starts `redis`, two stateless `zing` WebSocket nodes (`zing-1`, `zing-2`), and an `nginx` WebSocket load balancer on `http://localhost:8080`.
