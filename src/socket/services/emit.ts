import type { Server } from 'socket.io'

import { presenceService } from './presence.service'

// emit an event to all active sockets of a given user
export function emitToUser(
  io: Server,
  userId: string,
  event: string,
  payload: unknown,
): void {
  const socketIds = presenceService.getSocketIdsByUserId(userId)
  for (const socketId of socketIds) {
    io.to(socketId).emit(event, payload)
  }
}
