/**
 * server.js
 * Zoom Presenter Bot — runs entirely server-side.
 *
 * Flow:
 *  1. Zoom fires a "meeting.started" webhook to POST /webhook
 *  2. We verify the request is genuinely from Zoom (signature check)
 *  3. If it matches our configured meeting ID, we start a timer
 *  4. After PICK_DELAY_SECONDS, we fetch the live participant list
 *  5. Pick one at random, post the result to the meeting chat
 *  6. Everyone sees it — no app install needed on their end
 */

import 'dotenv/config'
import express from 'express'
import crypto from 'crypto'
import { getMeetingParticipants, sendChatToEveryone } from './zoom.js'
import { pickRandom, buildAnnouncement } from './picker.js'

const app = express()
app.use(express.json())

const PORT               = process.env.PORT               ?? 3000
const TARGET_MEETING_ID  = process.env.ZOOM_MEETING_ID    ?? ''
const PICK_DELAY_SECONDS = Number(process.env.PICK_DELAY_SECONDS ?? 120)
const WEBHOOK_SECRET     = process.env.ZOOM_WEBHOOK_SECRET_TOKEN ?? ''

// One-shot guard — ensures we only run once per meeting session
let hasPickedForCurrentSession = false
let pickTimer = null

// ─── Helpers ──────────────────────────────────────────────────────────────────

/**
 * verifyZoomWebhook
 * Validates that the incoming request really came from Zoom.
 * Zoom signs every webhook with HMAC-SHA256 using your secret token.
 * Reject anything that doesn't match — prevents spoofed triggers.
 */
function verifyZoomWebhook(req) {
  const timestamp  = req.headers['x-zm-request-timestamp']
  const signature  = req.headers['x-zm-signature']
  if (!timestamp || !signature) return false

  // Reject requests older than 5 minutes (replay attack protection)
  const ageSeconds = (Date.now() / 1000) - Number(timestamp)
  if (ageSeconds > 300) {
    console.warn('[Webhook] Rejected — request is too old:', ageSeconds, 's')
    return false
  }

  const message      = `v0:${timestamp}:${JSON.stringify(req.body)}`
  const hashForVerify = `v0=${crypto.createHmac('sha256', WEBHOOK_SECRET).update(message).digest('hex')}`
  return hashForVerify === signature
}

/**
 * runPresenterPicker
 * Waits PICK_DELAY_SECONDS, then picks and announces.
 * Called once when the target meeting starts.
 */
async function runPresenterPicker(meetingId) {
  console.log(`[Bot] Meeting ${meetingId} started. Picking presenter in ${PICK_DELAY_SECONDS}s…`)

  pickTimer = setTimeout(async () => {
    try {
      // Fetch live participants at the moment of picking
      const participants = await getMeetingParticipants(meetingId)

      if (!participants.length) {
        console.warn('[Bot] No participants found — skipping pick.')
        return
      }

      const winner      = pickRandom(participants)
      const message     = buildAnnouncement(winner.name, participants.length)

      console.log(`[Bot] Picked: ${winner.name} (from ${participants.length} participants)`)

      await sendChatToEveryone(meetingId, message)

      console.log('[Bot] Announcement sent to all participants. ✓')
      hasPickedForCurrentSession = true

    } catch (err) {
      console.error('[Bot] Error during presenter pick:', err.response?.data ?? err.message)
    }
  }, PICK_DELAY_SECONDS * 1000)
}

// ─── Routes ───────────────────────────────────────────────────────────────────

/**
 * GET /health
 * Quick check that the server is running.
 */
app.get('/health', (_req, res) => {
  res.json({
    status: 'ok',
    targetMeeting: TARGET_MEETING_ID || '(not set)',
    pickDelay: `${PICK_DELAY_SECONDS}s`,
    hasPickedForCurrentSession,
  })
})

/**
 * POST /webhook
 * Receives all Zoom event notifications.
 * We only act on "meeting.started" for our configured meeting ID.
 */
app.post('/webhook', async (req, res) => {
  const { event, payload } = req.body ?? {}

  // ── Handle Zoom's URL validation challenge (required when first setting up) ─
  if (event === 'endpoint.url_validation') {
    const { plainToken } = payload
    const hash = crypto
      .createHmac('sha256', WEBHOOK_SECRET)
      .update(plainToken)
      .digest('hex')
    console.log('[Webhook] URL validation challenge answered.')
    return res.json({ plainToken, encryptedToken: hash })
  }

  // ── Verify signature for all other events ─────────────────────────────────
  if (!verifyZoomWebhook(req)) {
    console.warn('[Webhook] Signature verification failed — rejected.')
    return res.status(401).json({ error: 'Invalid signature' })
  }

  // ── Only handle meeting.started ───────────────────────────────────────────
  if (event !== 'meeting.started') {
    return res.status(200).json({ ignored: true })
  }

  const meetingId = String(payload?.object?.id ?? '').replace(/\s/g, '')
  const targetId  = String(TARGET_MEETING_ID).replace(/\s/g, '')

  console.log(`[Webhook] meeting.started — ID: ${meetingId}`)

  // ── Check this is our configured meeting ──────────────────────────────────
  if (meetingId !== targetId) {
    console.log(`[Webhook] Ignoring — not our meeting (expected ${targetId})`)
    return res.status(200).json({ ignored: true })
  }

  // ── One-shot guard — never run twice in the same session ──────────────────
  if (hasPickedForCurrentSession) {
    console.log('[Webhook] Already picked for this session — ignoring.')
    return res.status(200).json({ ignored: true, reason: 'already picked' })
  }

  // ── Cancel any existing timer (e.g. duplicate webhook delivery) ───────────
  if (pickTimer) {
    clearTimeout(pickTimer)
    pickTimer = null
  }

  // ── Reset for new session when meeting re-starts ──────────────────────────
  hasPickedForCurrentSession = false

  // ── Acknowledge Zoom immediately (must respond within 3s) ─────────────────
  res.status(200).json({ received: true })

  // ── Start the countdown ───────────────────────────────────────────────────
  await runPresenterPicker(meetingId)
})

/**
 * POST /webhook — meeting.ended
 * Resets the one-shot guard so the bot is ready for the next session.
 */
app.post('/webhook-ended', async (req, res) => {
  // In production, Zoom sends meeting.ended to the same /webhook endpoint.
  // This is handled inline below — keeping as separate note for clarity.
  res.status(200).json({ ok: true })
})

// Handle meeting.ended inside the main webhook route
const _originalPost = app._router.stack.pop()
app.post('/webhook', async (req, res, next) => {
  const { event } = req.body ?? {}
  if (event === 'meeting.ended') {
    console.log('[Webhook] meeting.ended — resetting for next session.')
    hasPickedForCurrentSession = false
    if (pickTimer) { clearTimeout(pickTimer); pickTimer = null }
    return res.status(200).json({ reset: true })
  }
  next()
})
app._router.stack.push(_originalPost)

// ─── Start ─────────────────────────────────────────────────────────────────

if (!TARGET_MEETING_ID) {
  console.error('[Config] ❌ ZOOM_MEETING_ID is not set in .env — bot will not respond to any meetings.')
}
if (!WEBHOOK_SECRET) {
  console.error('[Config] ❌ ZOOM_WEBHOOK_SECRET_TOKEN is not set — webhooks cannot be verified.')
}

app.listen(PORT, () => {
  console.log(`\n🎤 Zoom Presenter Bot running on port ${PORT}`)
  console.log(`   Target meeting : ${TARGET_MEETING_ID || '(not configured)'}`)
  console.log(`   Pick delay     : ${PICK_DELAY_SECONDS}s after meeting starts`)
  console.log(`   Webhook URL    : POST http://localhost:${PORT}/webhook`)
  console.log(`   Health check   : GET  http://localhost:${PORT}/health\n`)
})
