/**
 * zoom.js
 * Participant tracking from webhook events.
 *
 * With a Webhook Only app, we can't call Zoom's REST API.
 * Instead, we collect participants as Zoom sends us
 * participant_joined / participant_left events.
 */

const meetings = new Map()

export function getOrCreateMeeting(meetingId) {
  if (!meetings.has(meetingId)) {
    meetings.set(meetingId, { participants: new Map() })
  }
  return meetings.get(meetingId)
}

export function addParticipant(meetingId, participant) {
  const meeting = getOrCreateMeeting(meetingId)
  meeting.participants.set(participant.user_id ?? participant.id, {
    id: participant.user_id ?? participant.id,
    name: participant.user_name ?? participant.participant_name ?? 'Unknown',
    email: participant.email ?? '',
  })
  return meeting.participants.size
}

export function removeParticipant(meetingId, participant) {
  const meeting = getOrCreateMeeting(meetingId)
  meeting.participants.delete(participant.user_id ?? participant.id)
}

export function getParticipants(meetingId) {
  const meeting = meetings.get(meetingId)
  if (!meeting) return []
  return Array.from(meeting.participants.values())
}

export function clearMeeting(meetingId) {
  meetings.delete(meetingId)
}
