import { Server, type Socket } from 'socket.io'
import type { ZodError } from 'zod'

import type {
  GameOpponentStatusPayload,
  SocketUser,
  ScoreCategory,
} from '../../modules/multiplayer/types/multiplayer.types'
import { gameService } from '../../modules/multiplayer/services/game.service'
import { gameIdPayloadSchema } from '../../schemas/game.schema'
import { disconnectGraceService } from '../services/disconnectGrace.service'
import { emitToUser } from '../services/emit'

export function registerGameHandlers(io: Server, socket: Socket): void {
  const authenticatedUser = socket.data.user as SocketUser

  socket.on('game:submit-turn', async (payload, callback) => {
    try {
      const gameId =
        typeof payload?.gameId === 'string' ? payload.gameId.trim() : ''

      if (!gameId) {
        return emitActionError(
          socket,
          callback,
          'Invalid payload: gameId is required',
        )
      }

      const move = payload?.move
      if (!move || typeof move !== 'object') {
        return emitActionError(
          socket,
          callback,
          'Invalid payload: move is required',
        )
      }

      const category =
        typeof move.category === 'string' ? move.category.trim() : ''
      if (!category) {
        return emitActionError(
          socket,
          callback,
          'Invalid payload: move.category is required',
        )
      }

      const result = await gameService.submitTurn(
        gameId,
        authenticatedUser.id,
        {
          category: category as ScoreCategory,
          score: move.score,
          dice: move.dice,
        },
      )

      const gameRoom = `game:${gameId}`

      // always broadcast updated game state to both players
      io.to(gameRoom).emit('game:state-updated', result.stateUpdated)

      // if the game ended, emit game:ended to both players
      // TODO: consider if we want to split this into a separate
      // event instead of piggybacking on the state update result.
      if (result.gameEnded) {
        io.to(gameRoom).emit('game:ended', result.gameEnded)
        // the other player may be inside a grace period, nothing left to wait for
        disconnectGraceService.cancelAllForGame(gameId)
      }

      if (typeof callback === 'function') {
        callback({ success: true })
      }
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Failed to submit turn'
      emitActionError(socket, callback, message)
    }
  })

  socket.on('game:school-failed', async (payload, callback) => {
    try {
      const gameId =
        typeof payload?.gameId === 'string' ? payload.gameId.trim() : ''

      if (!gameId) {
        return emitActionError(
          socket,
          callback,
          'Invalid payload: gameId is required',
        )
      }

      const gameEnded = await gameService.handleSchoolFailed(
        gameId,
        authenticatedUser.id,
      )

      io.to(`game:${gameId}`).emit('game:ended', gameEnded)
      disconnectGraceService.cancelAllForGame(gameId)

      if (typeof callback === 'function') {
        callback({ success: true })
      }
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : 'Failed to process school failure'
      emitActionError(socket, callback, message)
    }
  })

  socket.on('game:forfeit', async (payload, callback) => {
    try {
      const parsedPayload = gameIdPayloadSchema.safeParse(payload)

      if (!parsedPayload.success) {
        return emitActionError(
          socket,
          callback,
          buildInvalidPayloadMessage(parsedPayload.error),
        )
      }

      const { gameId } = parsedPayload.data

      const gameEnded = await gameService.forfeitGame(
        gameId,
        authenticatedUser.id,
      )

      // null means the game was already over, nothing to announce
      if (gameEnded) {
        io.to(`game:${gameId}`).emit('game:ended', gameEnded)
      }

      // also covers a forfeit while the opponent is inside a grace period
      disconnectGraceService.cancelAllForGame(gameId)

      if (typeof callback === 'function') {
        callback({ success: true })
      }
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Failed to forfeit game'
      emitActionError(socket, callback, message)
    }
  })

  // sent by the client after every reconnect while it believes it has an active game
  socket.on('game:sync', async (payload, callback) => {
    try {
      const parsedPayload = gameIdPayloadSchema.safeParse(payload)

      if (!parsedPayload.success) {
        return emitActionError(
          socket,
          callback,
          buildInvalidPayloadMessage(parsedPayload.error),
        )
      }

      const { gameId } = parsedPayload.data

      const syncResult = await gameService.getSyncResult(
        gameId,
        authenticatedUser.id,
      )

      if (syncResult.kind === 'ended') {
        // only the syncing socket needs the result, the opponent already got it
        socket.emit('game:ended', syncResult.gameEnded)
      } else {
        // the new socket is not in the game room yet
        await socket.join(`game:${gameId}`)

        // only tell the opponent when a grace period was actually running,
        // so repeated syncs don't spam them
        const returnedInTime = disconnectGraceService.cancel(
          gameId,
          authenticatedUser.id,
        )
        if (returnedInTime) {
          const returnedStatus: GameOpponentStatusPayload = {
            gameId,
            status: 'returned',
          }
          emitToUser(
            io,
            syncResult.opponentId,
            'game:opponent-status',
            returnedStatus,
          )
        }

        socket.emit('game:state-updated', syncResult.stateUpdated)

        // the opponent may have dropped while this player was away
        const opponentGraceEndsAt = disconnectGraceService.getGraceEndsAt(
          gameId,
          syncResult.opponentId,
        )
        if (opponentGraceEndsAt) {
          const awayStatus: GameOpponentStatusPayload = {
            gameId,
            status: 'away',
            graceEndsAt: opponentGraceEndsAt.toISOString(),
          }
          socket.emit('game:opponent-status', awayStatus)
        }
      }

      if (typeof callback === 'function') {
        callback({ success: true })
      }
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Failed to sync game'
      emitActionError(socket, callback, message)
    }
  })
}

function buildInvalidPayloadMessage(error: ZodError): string {
  return `Invalid payload: ${error.issues[0]?.message ?? 'gameId is required'}`
}

function emitActionError(
  socket: Socket,
  callback: unknown,
  message: string,
): void {
  if (typeof callback === 'function') {
    callback({ error: message })
  }

  socket.emit('game:error', { message })
}
