import { Server, type Socket } from 'socket.io'

import {
  type GameOpponentStatusPayload,
  type SocketUser,
} from '../../modules/multiplayer/types/multiplayer.types'
import { getReconnectGraceMs } from '../../constants/multiplayer'
import { gameService } from '../../modules/multiplayer/services/game.service'
import { inviteService } from '../../modules/multiplayer/services/invite.service'
import { disconnectGraceService } from '../services/disconnectGrace.service'
import { emitToUser } from '../services/emit'
import { presenceService } from '../services/presence.service'

// not awaited by callers: a failed write must not break the socket flow
function recordLastSeen(userId: string): void {
  inviteService.recordLastSeen(userId).catch((error: unknown) => {
    console.error('failed to record last seen', error)
  })
}

export function registerPresenceHandlers(io: Server, socket: Socket): void {
  const authenticatedUser = socket.data.user as SocketUser

  // every authenticated connection updates the global online users snapshot
  presenceService.addConnection({
    userId: authenticatedUser.id,
    username: authenticatedUser.username,
    socketId: socket.id,
  })
  presenceService.broadcastOnlineUsers(io)
  // also on connect, so a server restart (no disconnect event) doesn't lose it
  recordLastSeen(authenticatedUser.id)

  socket.on('disconnect', async () => {
    presenceService.removeConnection({
      userId: authenticatedUser.id,
      socketId: socket.id,
    })
    presenceService.broadcastOnlineUsers(io)

    // only treat this as user disconnect when no sockets remain
    if (presenceService.isUserOnline(authenticatedUser.id)) {
      return
    }

    recordLastSeen(authenticatedUser.id)

    try {
      const activeGames = await gameService.findActiveGamesForUser(
        authenticatedUser.id,
      )

      // the user may have reconnected while the games were being loaded,
      // in which case the new socket takes over and no grace period is needed
      if (presenceService.isUserOnline(authenticatedUser.id)) {
        return
      }

      for (const activeGame of activeGames) {
        startReconnectGrace(
          io,
          activeGame.gameId,
          authenticatedUser.id,
          activeGame.opponentId,
        )
      }
    } catch (error) {
      // keep disconnect flow resilient even if game lookup fails
      console.error('failed to start multiplayer reconnect grace', error)
    }
  })
}

// a disconnect no longer ends the game at once: the opponent is told the
// player is away and the game is only abandoned if the player does not return
function startReconnectGrace(
  io: Server,
  gameId: string,
  disconnectedUserId: string,
  opponentId: string,
): void {
  const graceEndsAt = disconnectGraceService.start(
    gameId,
    disconnectedUserId,
    getReconnectGraceMs(),
    async () => {
      const gameEnded = await gameService.abandonGameForDisconnect(
        gameId,
        disconnectedUserId,
      )

      // the game is over either way, so the other player's timer is pointless
      disconnectGraceService.cancelAllForGame(gameId)

      if (gameEnded) {
        emitToUser(io, opponentId, 'game:ended', gameEnded)
      }
    },
  )

  const opponentStatus: GameOpponentStatusPayload = {
    gameId,
    status: 'away',
    graceEndsAt: graceEndsAt.toISOString(),
  }
  emitToUser(io, opponentId, 'game:opponent-status', opponentStatus)
}
