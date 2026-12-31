import { describe, it, expect, jest, beforeEach } from '@jest/globals'

import { gameService } from './game.service'
import MultiplayerGame from '../models/MultiplayerGame'
import MultiplayerResult from '../models/MultiplayerResult'
import User from '../../../models/userModel'

// all three are database access, so they are mocked. the service logic
// (state building, outcome resolution, reason mapping) runs for real
jest.mock('../models/MultiplayerGame', () => ({
  __esModule: true,
  default: {
    findById: jest.fn(),
    findOneAndUpdate: jest.fn(),
  },
}))

jest.mock('../models/MultiplayerResult', () => ({
  __esModule: true,
  default: {
    findOneAndUpdate: jest.fn(),
  },
}))

jest.mock('../../../models/userModel', () => ({
  __esModule: true,
  default: {
    findByIdAndUpdate: jest.fn(),
  },
}))

function buildPlayerState(totalScore: number) {
  return { totalScore, usedCategories: [], scoreCard: {} }
}

function buildGame(overrides: Record<string, unknown> = {}) {
  return {
    _id: 'game-1',
    status: 'active',
    player1Id: 'user-1',
    player2Id: 'user-2',
    currentTurnPlayerId: 'user-1',
    turnNumber: 4,
    players: new Map([
      ['user-1', buildPlayerState(10)],
      ['user-2', buildPlayerState(20)],
    ]),
    winnerId: null,
    endedReason: undefined,
    ...overrides,
  }
}

beforeEach(() => {
  jest
    .mocked(MultiplayerResult.findOneAndUpdate)
    .mockResolvedValue({ _id: 'result-1' } as never)
  jest.mocked(User.findByIdAndUpdate).mockResolvedValue({} as never)
})

describe('gameService.forfeitGame', () => {
  it.each(['user-1', 'user-2'])(
    'ends the game for the opponent whoever holds the turn (turn: %s)',
    async (currentTurnPlayerId) => {
      jest
        .mocked(MultiplayerGame.findById)
        .mockResolvedValue(buildGame({ currentTurnPlayerId }) as never)
      jest.mocked(MultiplayerGame.findOneAndUpdate).mockResolvedValue(
        buildGame({
          status: 'finished',
          winnerId: 'user-2',
          endedReason: 'forfeit',
        }) as never,
      )

      const result = await gameService.forfeitGame('game-1', 'user-1')

      expect(MultiplayerGame.findOneAndUpdate).toHaveBeenCalledWith(
        { _id: 'game-1', status: 'active' },
        {
          $set: {
            status: 'finished',
            winnerId: 'user-2',
            endedReason: 'forfeit',
          },
        },
        expect.anything(),
      )
      expect(result).toEqual(
        expect.objectContaining({
          gameId: 'game-1',
          reason: 'forfeit',
          winnerId: 'user-2',
        }),
      )
      expect(MultiplayerResult.findOneAndUpdate).toHaveBeenCalledWith(
        expect.anything(),
        {
          $setOnInsert: expect.objectContaining({
            playerId: 'user-1',
            outcome: 'loss',
            reason: 'forfeit',
          }),
        },
        expect.anything(),
      )
      expect(MultiplayerResult.findOneAndUpdate).toHaveBeenCalledWith(
        expect.anything(),
        {
          $setOnInsert: expect.objectContaining({
            playerId: 'user-2',
            outcome: 'win',
            reason: 'forfeit',
          }),
        },
        expect.anything(),
      )
    },
  )

  it('ignores a forfeit for a game that is already over', async () => {
    jest
      .mocked(MultiplayerGame.findById)
      .mockResolvedValue(buildGame({ status: 'finished' }) as never)

    const result = await gameService.forfeitGame('game-1', 'user-1')

    expect(result).toBeNull()
    expect(MultiplayerGame.findOneAndUpdate).not.toHaveBeenCalled()
    expect(MultiplayerResult.findOneAndUpdate).not.toHaveBeenCalled()
  })

  it('ignores a forfeit that lost the race to another game ending', async () => {
    jest
      .mocked(MultiplayerGame.findById)
      .mockResolvedValue(buildGame() as never)
    jest
      .mocked(MultiplayerGame.findOneAndUpdate)
      .mockResolvedValue(null as never)

    const result = await gameService.forfeitGame('game-1', 'user-1')

    expect(result).toBeNull()
    expect(MultiplayerResult.findOneAndUpdate).not.toHaveBeenCalled()
  })

  it('rejects a user who is not a player in the game', async () => {
    jest
      .mocked(MultiplayerGame.findById)
      .mockResolvedValue(buildGame() as never)

    await expect(gameService.forfeitGame('game-1', 'user-3')).rejects.toThrow(
      'You are not a player in this game',
    )
    expect(MultiplayerGame.findOneAndUpdate).not.toHaveBeenCalled()
  })
})

describe('gameService.abandonGameForDisconnect', () => {
  it('abandons the game and reports opponent_disconnected to the opponent', async () => {
    jest
      .mocked(MultiplayerGame.findById)
      .mockResolvedValue(buildGame() as never)
    jest.mocked(MultiplayerGame.findOneAndUpdate).mockResolvedValue(
      buildGame({
        status: 'abandoned',
        winnerId: 'user-2',
        endedReason: 'disconnect',
      }) as never,
    )

    const result = await gameService.abandonGameForDisconnect(
      'game-1',
      'user-1',
    )

    expect(MultiplayerGame.findOneAndUpdate).toHaveBeenCalledWith(
      { _id: 'game-1', status: 'active' },
      {
        $set: {
          status: 'abandoned',
          winnerId: 'user-2',
          endedReason: 'disconnect',
        },
      },
      expect.anything(),
    )
    expect(result).toEqual(
      expect.objectContaining({
        reason: 'opponent_disconnected',
        winnerId: 'user-2',
      }),
    )
  })

  it('does nothing when the game ended while the timer was running', async () => {
    jest
      .mocked(MultiplayerGame.findById)
      .mockResolvedValue(buildGame({ status: 'finished' }) as never)

    const result = await gameService.abandonGameForDisconnect(
      'game-1',
      'user-1',
    )

    expect(result).toBeNull()
    expect(MultiplayerGame.findOneAndUpdate).not.toHaveBeenCalled()
  })
})

describe('gameService.getSyncResult', () => {
  it('returns the current state of an active game with the opponent id', async () => {
    jest
      .mocked(MultiplayerGame.findById)
      .mockResolvedValue(buildGame() as never)

    const result = await gameService.getSyncResult('game-1', 'user-1')

    expect(result).toEqual({
      kind: 'active',
      opponentId: 'user-2',
      stateUpdated: {
        gameId: 'game-1',
        gameState: expect.objectContaining({
          gameId: 'game-1',
          status: 'active',
        }),
      },
    })
  })

  it.each([
    ['disconnect', 'user-1', 'connection_lost'],
    ['disconnect', 'user-2', 'opponent_disconnected'],
    ['forfeit', 'user-1', 'forfeit'],
    ['school-incomplete', 'user-1', 'school_incomplete'],
    ['completed', 'user-1', 'completed'],
  ])(
    'reports a game ended by %s to %s as %s',
    async (endedReason, syncingUserId, expectedReason) => {
      jest.mocked(MultiplayerGame.findById).mockResolvedValue(
        buildGame({
          status: endedReason === 'disconnect' ? 'abandoned' : 'finished',
          // user-2 stayed in the game, so user-1 is the one who lost the connection
          winnerId: 'user-2',
          endedReason,
        }) as never,
      )

      const result = await gameService.getSyncResult('game-1', syncingUserId)

      expect(result).toEqual({
        kind: 'ended',
        gameEnded: expect.objectContaining({
          gameId: 'game-1',
          reason: expectedReason,
          winnerId: 'user-2',
        }),
      })
    },
  )

  it('rejects a user who is not a player in the game', async () => {
    jest
      .mocked(MultiplayerGame.findById)
      .mockResolvedValue(buildGame() as never)

    await expect(gameService.getSyncResult('game-1', 'user-3')).rejects.toThrow(
      'You are not a player in this game',
    )
  })

  it('rejects an unknown game', async () => {
    jest.mocked(MultiplayerGame.findById).mockResolvedValue(null as never)

    await expect(gameService.getSyncResult('game-1', 'user-1')).rejects.toThrow(
      'Game not found',
    )
  })
})
