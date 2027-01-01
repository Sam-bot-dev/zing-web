<div align="center">

# zing

**Talk to strangers. Make it fun.**

Full-screen live video & text chat, paired with **Study Pomodoro desks**, a **Music & Live Jam Lounge** powered by Spotify's IFrame API, **scannable QR friend codes**, and a **built-in camera QR scanner** — zero signup, zero paywalls, zero build step.

<p>
  <a href="https://sam-bot-dev.github.io/zing-web/">
    <img src="https://img.shields.io/badge/LIVE%20DEMO-sam--bot--dev.github.io%2Fzing--web-FF4D6D?style=for-the-badge&logo=googlechrome&logoColor=white" alt="Live Demo" />
  </a>
  <img src="https://img.shields.io/badge/100%25%20FREE-No%20Limits-FFD13B?style=for-the-badge&labelColor=171326" alt="100% Free" />
  <img src="https://img.shields.io/badge/Single%20File-HTML%20%2F%20CSS%20%2F%20JS-00C896?style=for-the-badge&labelColor=171326" alt="Vanilla Stack" />
</p>

<br />

<a href="https://sam-bot-dev.github.io/zing-web/">
  <img src="screenshots/hero.jpg" alt="Zing homepage preview — Sunny Arcade UI with interest tags and swipeable hangout deck" width="100%" />
</a>

</div>

---

## Why Zing?

Random video chat apps are fun for a quick spark, but awkward and empty when you want to stay. **Zing** pairs instant 1-on-1 discovery with cozy repeat rooms and effortless friend-adding in one bold, playful interface.

- **Multi-Person Live Group Calling (WebRTC / PeerJS)** — Host a room on your laptop, scan the QR on any number of phones or laptops, and connect in a live WebRTC mesh with **Grid / Focus** view switcher, strict `HOST` vs `GUEST` roles, in-call `People` drawer (`Remove` / `Add back`), instant leave-tile cleanup, and true camera-off hardware stop (`track.stop()`).
- **Music & Live Jam Lounge (Spotify IFrame API)** — Frosted-glass top player wired to Spotify's official Embed IFrame API (`togglePlay`, `seek`, `loadUri`, live `playback_update` waveform), automatic Spotify `oembed` cover art & titles, saved `localStorage` queue, room-wide sync, **Open Jam** stage mic toggle, and **Hi-Fi Mic** mode for live singing & instruments.
- **Calm Study Pomodoro Room (`25/5`)** — Distinct dark forest focus theme with synced `25/5` timer, chime, synced study goals, and mic muted by default.
- **Instant Full-Screen Random Video & Text** — Add custom interest tags (`anime`, `music`, `coding`, `late night`), hit **Video** or **Text**, and match live with `∞` free skips.
- **2-Second Friend Adding (Laptop ↔ Phone)** — Real generated QR codes, live camera QR scanner (`BarcodeDetector` + `jsQR` for Safari/iPhone & Chrome), shareable `?call=` / `?study=` / `?music=` deep links, WhatsApp/Telegram/X share buttons, and a local saved **Friends** list.
- **Instant Spark Bursts & PWA Ready** — Fire live **Spark** particle bursts inside calls, share rich Open Graph / Twitter preview cards, and install Zing to your Home Screen via `manifest.webmanifest`.
- **Safety Built In** — One-tap exit, keyboard shortcuts (`→` for next, `Esc` to close), and a 2-tap **Block & Report** modal always reachable on top of every call.

---

## Preview

<p align="center">
  <img src="screenshots/music-room.jpg" alt="Music & Live Jam Lounge with frosted-glass Spotify IFrame API player" width="100%" />
  <br /><sub><b>Music &amp; Live Jam Lounge</b> — frosted-glass Spotify deck, live waveform scrubber, Open Jam &amp; Hi-Fi Mic controls</sub>
</p>

<table>
  <tr>
    <td width="58%" align="center">
      <img src="screenshots/vc-call.jpg" alt="Full-screen Video Call overlay" width="100%" />
      <br /><sub><b>Full-Screen Video Call</b> — live selfie PiP, frosted chat, icebreakers &amp; dock</sub>
    </td>
    <td width="42%" align="center">
      <img src="screenshots/qr-hub.jpg" alt="Friends, QR code, camera scanner, and invite link hub" width="100%" />
      <br /><sub><b>Friends, QR &amp; Codes Hub</b> — scan, share, paste code &amp; call</sub>
    </td>
  </tr>
</table>

---

## Try It Locally

No `npm install`, no bundler, no framework required.

```bash
git clone https://github.com/Sam-bot-dev/zing-web.git
cd zing-web
python3 -m http.server 8000
```

Open **`http://localhost:8000`** in your browser — or share a live demo invite straight from the deployed site:

```
https://sam-bot-dev.github.io/zing-web/?invite=ZING-DEMO&from=Sammy&room=music
```

---

## Stack

- **Single self-contained `index.html`** — semantic HTML5, modern CSS custom properties (**Sunny Arcade** tactile pop aesthetic), and vanilla ES6+ JavaScript.
- **Typography** — [Bricolage Grotesque](https://fonts.google.com/specimen/Bricolage+Grotesque) + [Plus Jakarta Sans](https://fonts.google.com/specimen/Plus+Jakarta+Sans).
- **Client APIs** — `getUserMedia` (selfie PiP & QR camera scanner), `BarcodeDetector` (native QR scanning with fallback), `Web Share API`, `Canvas 2D` particle bursts, and `localStorage` for friends & personal code.
- **Real-Time P2P (Static Demo)** — [`PeerJS`](https://peerjs.com/) WebRTC (`getUserMedia` + Google STUN + TURN relay + live DataChannel chat & reactions) for zero-backend group calling on GitHub Pages.
- **Scalable Backend (`server/` & `infra/`)** — Horizontally scalable Node.js WebSocket signaling cluster, Redis Pub/Sub cross-node event bus, **O(1) interest-sharded matchmaking**, token-bucket rate limiting, **ephemeral HMAC TURN auth (`coturn`)**, **HS256 LiveKit SFU JWT token signer**, Prometheus `/metrics`, graceful `SIGTERM` draining, Dockerfile, and multi-node `docker-compose.yml` + NGINX WebSocket load balancer. See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).
- **QR Scan & Generate** — [`qrcode-generator`](https://github.com/kazuhikoarase/qrcode-generator) + [`jsQR`](https://github.com/cozmo/jsQR) + native `BarcodeDetector` (works on iPhone Safari, Chrome Android & laptops).

### Run the Multi-Node Signaling Cluster Locally
```bash
docker compose up --build
```
Or run unit tests on the core scaling modules (zero installs needed):
```bash
cd server && npm test
```

> *Note: GitHub Pages serves the zero-backend peer-to-peer mesh demo (`index.html`). To scale beyond small groups to 10K–1M+ concurrent users, deploy the included `server/` cluster alongside Redis, `coturn`, and an SFU (LiveKit/mediasoup) as detailed in [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).*

---

<div align="center">
  <sub>Built by <a href="https://github.com/Sam-bot-dev"><b>@Sam-bot-dev</b></a> · <a href="https://sam-bot-dev.github.io/zing-web/">Try Zing Live ↗</a></sub>
</div>
