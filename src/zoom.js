/**
 * zoom.js
 * Handles all communication with the Zoom REST API.
 *
 * Uses Server-to-Server OAuth (no user login needed) —
 * the bot authenticates as your Zoom account directly.
 */

import axios from 'axios'

let cachedToken = null
let tokenExpiresAt = 0

/**
 * getAccessToken
 * Fetches (or returns cached) a Server-to-Server OAuth token.
 * Tokens last 1 hour — we refresh automatically when they expire.
 */
export async function getAccessToken() {
  if (cachedToken && Date.now() < tokenExpiresAt - 10_000) {
    return cachedToken
  }

  const { ZOOM_ACCOUNT_ID, ZOOM_CLIENT_ID, ZOOM_CLIENT_SECRET } = process.env
  const credentials = Buffer.from(`${ZOOM_CLIENT_ID}:${ZOOM_CLIENT_SECRET}`).toString('base64')

  const { data } = await axios.post(
    `https://zoom.us/oauth/token?grant_type=account_credentials&account_id=${ZOOM_ACCOUNT_ID}`,
    null,
    {
      headers: {
        Authorization: `Basic ${credentials}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
    }
  )

  cachedToken = data.access_token
  tokenExpiresAt = Date.now() + data.expires_in * 1000
  console.log('[Zoom] Access token refreshed.')
  return cachedToken
}

/**
 * getMeetingParticipants
 * Returns the live in-meeting participant list.
 * Requires scope: meeting:read:admin
 */
export async function getMeetingParticipants(meetingId) {
  const token = await getAccessToken()
  const { data } = await axios.get(
    `https://api.zoom.us/v2/meetings/${meetingId}/participants`,
    { headers: { Authorization: `Bearer ${token}` } }
  )
  // data.participants: [{ id, user_id, name, user_email, ... }]
  return data.participants ?? []
}

/**
 * sendChatToEveryone
 * Posts a message to the "Everyone" channel of a live meeting.
 * Visible to ALL participants instantly — no app needed on their end.
 * Requires scope: chat_message:write:admin
 */
export async function sendChatToEveryone(meetingId, message) {
  const token = await getAccessToken()
  await axios.post(
    `https://api.zoom.us/v2/live_meetings/${meetingId}/chat`,
    { message, to_channel: 'Everyone' },
    {
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
    }
  )
  console.log(`[Zoom] Chat message sent to meeting ${meetingId}.`)
}
