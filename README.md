#  HiddenTalk

HiddenTalk is a **privacy-focused, real-time anonymous chat application** where conversations disappear after the session ends.  
No sign-up. No login. Just share a link and chat.

Built using **Next.js, ElysiaJS, Redis (Upstash), and Vercel**.

---

## Live Demo

https://hiddentalk.kundankrishna.engineer/

---

## Features

-**Anonymous chat** – no sign-in or account required  
-**Auto-destroy rooms** – chats disappear automatically  
-**Limited participants** – prevents overcrowding  
-**Real-time messaging**  
-**Shareable room links**  
-**Redis-backed state management**

---

## Tech Stack

- **Frontend:** Next.js (App Router)
- **Backend:** ElysiaJS
- **Realtime:** Server-sent events (Upstash Realtime)
- **Database:** Upstash Redis
- **Deployment:** Vercel
- **Styling:** Tailwind CSS

---

## Privacy and session lifetime

Up to five browser sessions can participate at once, including the creator. Leaving the last visible tab frees that spot. Returning requires a free spot. A lost connection expires after 30 seconds and the header updates on the next heartbeat. Anyone who joins can read earlier messages. Participants can close the room. Messages are readable by the server and Redis. They are not end-to-end encrypted. Room data and the realtime event stream expire together after 30 minutes. This does not remove historical provider backups or data written by previous versions.

While a room is open, this tab queues unconfirmed sends in memory and, when available, in session storage for reload recovery. Each send keeps its own UUID across retries and rejoins. Confirmed messages leave the queue. Leaving or closing discards pending sends. The app ignores expired queues. Delivery requires the tab to reconnect and obtain a spot before the room ends. The amber participant count is the last known count during a connection problem.

Vercel functions are configured for Mumbai (`bom1`) to match the Redis region. Update `vercel.json` if you move Redis. The app limits creation to 20 rooms per minute per Vercel client IP. Local servers share a single limit.

## Session integration test

Start a local server using a test Redis database, then run `node --test tests/*.test.mjs`. Set `PORT` if the server uses a port other than 3000. The test creates and closes its own room.

## Screenshots

### Home Page
![Home Page](./screenshots/home.png)

### Chat Room
![Chat Room](./screenshots/chat.png)

Screenshots are stored in the `screenshots/` folder.

---

## Environment Variables

Create a `.env.local` file:

```env
UPSTASH_REDIS_REST_URL=your_upstash_url
UPSTASH_REDIS_REST_TOKEN=your_upstash_token
