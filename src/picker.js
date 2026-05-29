/**
 * picker.js
 * Core presenter selection logic — pure, no side effects.
 */

/**
 * pickRandom
 * Picks one participant at random from the list.
 * Returns null if the list is empty.
 */
export function pickRandom(participants) {
  if (!participants || participants.length === 0) return null
  const idx = Math.floor(Math.random() * participants.length)
  return participants[idx]
}

/**
 * buildAnnouncement
 * Formats the chat message that goes out to all participants.
 */
export function buildAnnouncement(presenterName, totalCount) {
  return (
    `🎤 Presenter Picker\n` +
    `━━━━━━━━━━━━━━━━━━━━━\n` +
    `Today's presenter: ${presenterName}\n` +
    `Randomly selected from ${totalCount} participant${totalCount !== 1 ? 's' : ''}.\n` +
    `${presenterName}, the floor is yours! 🙌`
  )
}
