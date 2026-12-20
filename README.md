<h1 align="center">
  <img src="public/hiddentalk.svg" width="64" alt=""><br>
  HiddenTalk
</h1>

HiddenTalk is an anonymous group chat for **up to five people**. [Create a room](https://hiddentalk.kundankrishna.engineer/) and share the link. No account is required. The room expires **30 minutes** after creation, even if people are still chatting.

## From invite to conversation

![The creator shares a room link. Guests join while spots are available. Leaving frees a spot for another guest.](docs/diagrams/room.png)

1. **Create.** The server generates a room ID, assigns a nickname and starts the timer. The creator takes the first spot.
2. **Join.** Redis checks membership and reserves a spot in one operation. If two guests try to take the last spot, only one gets in.
3. **Leave or close.** Leaving the last visible tab frees your spot. Anyone in the room can close it for everyone, which deletes the chat history and invalidates the link.

<details>
<summary><strong>How the five-person limit works</strong></summary>

![An active browser session reuses its spot. Redis removes expired sessions and admits a new guest only if fewer than five sessions remain.](docs/diagrams/access.png)

The [session handler](src/lib/session.ts) identifies returning browsers with an HTTP-only room cookie. Multiple tabs sharing that cookie count once. A returning participant who has already released their spot needs an opening to rejoin.

</details>

<details>
<summary><strong>How the active count handles a dropped connection</strong></summary>

![In a room of four, one participant stops checking in. Once 30 seconds pass, the next membership check removes that participant and the count falls to three.](docs/diagrams/presence.png)

Visible tabs normally check in every 10 seconds. The [membership logic](src/lib/room-members.ts) releases a spot when all tabs for that session have left or timed out. An amber count shows the last known total while the browser reconnects.

</details>

## How the backend works

![The Next.js browser client sends HTTP requests to Elysia on Vercel. Redis stores messages and publishes events. The realtime endpoint streams them to room members.](docs/diagrams/architecture.png)

- **Writes.** The [room API](src/app/api/%5B%5B...slugs%5D%5D/route.ts) validates requests. A [Redis script](src/lib/room-event.ts) checks membership, saves the message and records its ID before publishing the event.
- **Live updates.** The [realtime endpoint](src/app/api/realtime/route.ts) uses server-sent events (SSE) to deliver messages, typing indicators and participant counts to connected browsers.

## Message delivery and recovery

![Redis saves message A7 but the sender misses the reply. Retrying A7 returns the original message without a second broadcast.](docs/diagrams/delivery.png)

Each send gets a unique ID. If the reply is lost, the [outgoing queue](src/lib/outbox.ts) retries with the same ID. Sending the same text twice on purpose creates two distinct messages.

| Situation | What happens |
| --- | --- |
| A clock appears beside a message | The tab is waiting for confirmation. It retries queued messages in order. |
| The page reloads | The tab restores unconfirmed sends from session storage when available. |
| The room fills while you’re offline | Queued sends wait for a spot. Delivery requires rejoining before the room expires. |
| You leave or close the room | The tab discards unsent messages. |

<details>
<summary><strong>How the browser recovers missed messages</strong></summary>

![The browser received messages 41 and 44. It fetches the gap and inserts 42 and 43 in order without adding a second copy of 44.](docs/diagrams/recovery.png)

The [sync hook](src/hooks/use-room-sync.ts) compares the browser’s history with the message count in Redis. It fetches up to 200 messages at a time from the first missing position and skips IDs already on screen.

</details>

**Privacy.** Anyone who joins can read earlier messages. The server and Redis can also read them. HiddenTalk doesn’t use end-to-end encryption. Room expiry doesn’t erase provider backups.

## Run locally

Add your Upstash Redis REST credentials to `.env.local`.

```env
UPSTASH_REDIS_REST_URL=your_upstash_url
UPSTASH_REDIS_REST_TOKEN=your_upstash_token
```

```sh
npm ci
npm run dev
```

Open [localhost:3000](http://localhost:3000). To run the tests, use a test Redis database, keep the server running and run `node --test tests/*.test.mjs` in another terminal. Set `PORT` if needed.

<details>
<summary><strong>Deployment notes</strong></summary>

[Vercel functions](vercel.json) run in Mumbai (`bom1`) to stay close to Redis. Update the region if you move the database. Room creation is limited to 20 rooms per minute per client IP on Vercel. Local clients share a single limit.

</details>

<details>
<summary><strong>Screenshots</strong></summary>

![HiddenTalk home](screenshots/home.png)
![Inside a chat room](screenshots/chat.png)

</details>
