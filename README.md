# Zoom Presenter Bot

A lightweight Node.js server that **automatically picks a random presenter 2 minutes after your Zoom meeting starts** — with no one needing to join, open an app, or do anything.

## How it works

```
Zoom meeting starts
      ↓
Zoom fires "meeting.started" webhook → your server
      ↓
Server waits 2 minutes (configurable)
      ↓
Server fetches live participant list via Zoom REST API
      ↓
Picks one participant at random
      ↓
Posts announcement to meeting chat ("Everyone" channel)
      ↓
All participants see it — no app install needed
```

---

## Setup (one time only)

### 1. Create a Server-to-Server OAuth App in Zoom

1. Go to [marketplace.zoom.us](https://marketplace.zoom.us) → Develop → Build App
2. Choose **Server-to-Server OAuth** (not "Zoom App" — this one needs no user login)
3. Fill in app name, then note your:
   - **Account ID**
   - **Client ID**
   - **Client Secret**
4. Under **Scopes**, add:
   - `meeting:read:admin`
   - `chat_message:write:admin`
5. Activate the app

### 2. Set up Webhooks

1. In your app on marketplace.zoom.us → **Feature** → **Event Subscriptions**
2. Add a subscription, set the **Event notification endpoint URL** to:
   ```
   https://your-server.com/webhook
   ```
3. Add these events:
   - `meeting.started`
   - `meeting.ended`
4. Copy the **Secret Token** shown — you'll need it for `ZOOM_WEBHOOK_SECRET_TOKEN`

### 3. Get your Meeting ID

From your recurring Zoom meeting link:
```
https://zoom.us/j/12345678901
                  ^^^^^^^^^^^
                  This is your Meeting ID
```

### 4. Configure environment

```bash
cp .env.example .env
```

Edit `.env`:
```
ZOOM_ACCOUNT_ID=xxxxxxxxxxxx
ZOOM_CLIENT_ID=xxxxxxxxxxxx
ZOOM_CLIENT_SECRET=xxxxxxxxxxxx
ZOOM_WEBHOOK_SECRET_TOKEN=xxxxxxxxxxxx
ZOOM_MEETING_ID=12345678901
PICK_DELAY_SECONDS=120
PORT=3000
```

### 5. Install and run

```bash
npm install
npm start
```

---

## Deploying (so Zoom can reach your server)

Zoom webhooks require a **publicly accessible HTTPS URL**. Options:

### Quick (for testing) — ngrok
```bash
npx ngrok http 3000
# Copy the https://xxxx.ngrok.io URL → use as your webhook endpoint
```

### Production — any Node.js host
- **Railway**: `railway up` — free tier available
- **Render**: connect your GitHub repo, auto-deploy
- **Fly.io**: `fly launch`
- **VPS**: nginx reverse proxy in front of `npm start`

Set `PORT` in your host's environment variables to match.

---

## Files

```
zoom-presenter-bot/
├── src/
│   ├── server.js   # Express server, webhook handler, timer logic
│   ├── zoom.js     # Zoom API: auth token, get participants, send chat
│   └── picker.js   # Random pick + announcement formatting
├── .env.example    # Template — copy to .env, fill in credentials
├── .gitignore      # Keeps .env out of git
└── package.json
```

---

## Customising the announcement message

Edit `src/picker.js` → `buildAnnouncement()`:

```js
export function buildAnnouncement(presenterName, totalCount) {
  return `🎤 Today's presenter is ${presenterName} — go for it!`
}
```

## Changing the delay

In `.env`:
```
PICK_DELAY_SECONDS=120   # 2 minutes (default)
PICK_DELAY_SECONDS=300   # 5 minutes
```

---

## Health check

```
GET https://your-server.com/health
```
Returns current bot status, target meeting ID, and whether a pick has been made this session.
