/**
 * server.js
 * Zoom Presenter Bot — Webhook Only edition.
 *
 * Flow:
 *  1. Zoom fires participant_joined events as people enter the meeting
 *  2. We collect participants in memory
 *  3. After PICK_DELAY_SECONDS from the first join, we pick one at random
 *  4. The result is logged to the server console and available via GET /result
 *  5. No Zoom API credentials needed — only the webhook secret token
 */

import 'dotenv/config'
import express from 'express'
import crypto from 'crypto'
import {
  addParticipant,
  removeParticipant,
  getParticipants,
  clearMeeting,
} from './zoom.js'
import { pickRandom, buildAnnouncement } from './picker.js'

const app = express()
app.use(express.json())

const PORT               = process.env.PORT               ?? 3000
const TARGET_MEETING_ID  = process.env.ZOOM_MEETING_ID    ?? ''
const PICK_DELAY_SECONDS = Number(process.env.PICK_DELAY_SECONDS ?? 120)
const WEBHOOK_SECRET     = process.env.ZOOM_WEBHOOK_SECRET_TOKEN ?? ''

let hasPickedForCurrentSession = false
let pickTimer = null
let lastPickResult = null

// ─── Helpers ──────────────────────────────────────────────────────────────────

function verifyZoomWebhook(req) {
  const timestamp = req.headers['x-zm-request-timestamp']
  const signature = req.headers['x-zm-signature']
  if (!timestamp || !signature) return false

  const ageSeconds = (Date.now() / 1000) - Number(timestamp)
  if (ageSeconds > 300) {
    console.warn('[Webhook] Rejected — request is too old:', ageSeconds, 's')
    return false
  }

  const message      = `v0:${timestamp}:${JSON.stringify(req.body)}`
  const hashForVerify = `v0=${crypto.createHmac('sha256', WEBHOOK_SECRET).update(message).digest('hex')}`
  return hashForVerify === signature
}

function matchesMeeting(meetingId) {
  return String(meetingId).replace(/\s/g, '') === String(TARGET_MEETING_ID).replace(/\s/g, '')
}

function startPickTimer(meetingId) {
  if (pickTimer || hasPickedForCurrentSession) return

  console.log(`[Bot] Starting ${PICK_DELAY_SECONDS}s countdown to pick a presenter…`)

  pickTimer = setTimeout(() => {
    const participants = getParticipants(meetingId)

    if (!participants.length) {
      console.warn('[Bot] No participants found — skipping pick.')
      return
    }

    const winner  = pickRandom(participants)
    const message = buildAnnouncement(winner.name, participants.length)

    lastPickResult = {
      presenter: winner.name,
      totalParticipants: participants.length,
      participants: participants.map(p => p.name),
      pickedAt: new Date().toISOString(),
    }

    hasPickedForCurrentSession = true
    console.log(`\n${message}\n`)
  }, PICK_DELAY_SECONDS * 1000)
}

// ─── Routes ───────────────────────────────────────────────────────────────────

app.get('/health', (_req, res) => {
  res.json({
    status: 'ok',
    targetMeeting: TARGET_MEETING_ID || '(not set)',
    pickDelay: `${PICK_DELAY_SECONDS}s`,
    hasPickedForCurrentSession,
  })
})

/**
 * GET /result
 * Returns the latest pick result so you can check it from a browser.
 */
app.get('/result', (_req, res) => {
  if (!lastPickResult) {
    return res.json({ status: 'waiting', message: 'No presenter picked yet.' })
  }
  res.json(lastPickResult)
})

app.post('/webhook', async (req, res) => {
  const { event, payload } = req.body ?? {}

  // ── Zoom URL validation challenge ──────────────────────────────────────────
  if (event === 'endpoint.url_validation') {
    const { plainToken } = payload
    const hash = crypto
      .createHmac('sha256', WEBHOOK_SECRET)
      .update(plainToken)
      .digest('hex')
    console.log('[Webhook] URL validation challenge answered.')
    return res.json({ plainToken, encryptedToken: hash })
  }

  // ── Verify signature ──────────────────────────────────────────────────────
  if (!verifyZoomWebhook(req)) {
    console.warn('[Webhook] Signature verification failed — rejected.')
    return res.status(401).json({ error: 'Invalid signature' })
  }

  const meetingId = String(payload?.object?.id ?? '').replace(/\s/g, '')

  // ── Ignore events for other meetings ──────────────────────────────────────
  if (!matchesMeeting(meetingId)) {
    return res.status(200).json({ ignored: true })
  }

  // ── meeting.started ───────────────────────────────────────────────────────
  if (event === 'meeting.started') {
    console.log(`[Webhook] meeting.started — ID: ${meetingId}`)
    hasPickedForCurrentSession = false
    lastPickResult = null
    clearMeeting(meetingId)
    if (pickTimer) { clearTimeout(pickTimer); pickTimer = null }
    return res.status(200).json({ received: true })
  }

  // ── meeting.participant_joined ─────────────────────────────────────────────
  if (event === 'meeting.participant_joined') {
    const participant = payload?.object?.participant ?? {}
    const count = addParticipant(meetingId, participant)
    console.log(`[Webhook] ${participant.user_name ?? participant.participant_name} joined (${count} total)`)
    startPickTimer(meetingId)
    return res.status(200).json({ received: true })
  }

  // ── meeting.participant_left ───────────────────────────────────────────────
  if (event === 'meeting.participant_left') {
    const participant = payload?.object?.participant ?? {}
    removeParticipant(meetingId, participant)
    console.log(`[Webhook] ${participant.user_name ?? participant.participant_name} left`)
    return res.status(200).json({ received: true })
  }

  // ── meeting.ended ─────────────────────────────────────────────────────────
  if (event === 'meeting.ended') {
    console.log('[Webhook] meeting.ended — resetting for next session.')
    hasPickedForCurrentSession = false
    if (pickTimer) { clearTimeout(pickTimer); pickTimer = null }
    clearMeeting(meetingId)
    return res.status(200).json({ reset: true })
  }

  res.status(200).json({ ignored: true })
})

// ─── Start ─────────────────────────────────────────────────────────────────

if (!TARGET_MEETING_ID) {
  console.error('[Config] ZOOM_MEETING_ID is not set in .env — bot will not respond to any meetings.')
}
if (!WEBHOOK_SECRET) {
  console.error('[Config] ZOOM_WEBHOOK_SECRET_TOKEN is not set — webhooks cannot be verified.')
}

app.listen(PORT, () => {
  console.log(`\n🎤 Zoom Presenter Bot (Webhook Only) running on port ${PORT}`)
  console.log(`   Target meeting : ${TARGET_MEETING_ID || '(not configured)'}`)
  console.log(`   Pick delay     : ${PICK_DELAY_SECONDS}s after first participant joins`)
  console.log(`   Webhook URL    : POST http://localhost:${PORT}/webhook`)
  console.log(`   View result    : GET  http://localhost:${PORT}/result`)
  console.log(`   Health check   : GET  http://localhost:${PORT}/health\n`)
})
