import { z } from 'zod'

const MONGO_ID_REGEX = /^[0-9a-fA-F]{24}$/

// socket payload for events that only target a game, e.g. game:forfeit
export const gameIdPayloadSchema = z.object({
  gameId: z
    .string({ error: 'gameId is required' })
    .trim()
    .regex(MONGO_ID_REGEX, { error: 'invalid gameId' }),
})
