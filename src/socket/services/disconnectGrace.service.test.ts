import {
  describe,
  it,
  expect,
  jest,
  beforeEach,
  afterEach,
} from '@jest/globals'

import { disconnectGraceService } from './disconnectGrace.service'

// timers are faked so the tests don't wait for real grace periods
beforeEach(() => {
  jest.useFakeTimers()
})

afterEach(() => {
  // the service is a singleton, don't leak timers into the next test
  disconnectGraceService.cancelAllForGame('game-1')
  disconnectGraceService.cancelAllForGame('game-2')
  jest.useRealTimers()
})

function buildExpiryCallback() {
  return jest.fn<() => Promise<void>>().mockResolvedValue(undefined)
}

describe('disconnectGraceService', () => {
  it('calls onExpire once the grace period runs out and forgets the timer', async () => {
    const onExpire = buildExpiryCallback()

    const graceEndsAt = disconnectGraceService.start(
      'game-1',
      'user-1',
      1000,
      onExpire,
    )

    expect(graceEndsAt.getTime()).toBe(Date.now() + 1000)
    expect(disconnectGraceService.getGraceEndsAt('game-1', 'user-1')).toEqual(
      graceEndsAt,
    )

    await jest.advanceTimersByTimeAsync(999)
    expect(onExpire).not.toHaveBeenCalled()

    await jest.advanceTimersByTimeAsync(1)
    expect(onExpire).toHaveBeenCalledTimes(1)
    expect(
      disconnectGraceService.getGraceEndsAt('game-1', 'user-1'),
    ).toBeUndefined()
  })

  it('does not call onExpire after the player returned', async () => {
    const onExpire = buildExpiryCallback()
    disconnectGraceService.start('game-1', 'user-1', 1000, onExpire)

    expect(disconnectGraceService.cancel('game-1', 'user-1')).toBe(true)
    // a repeated sync has nothing left to cancel
    expect(disconnectGraceService.cancel('game-1', 'user-1')).toBe(false)

    await jest.advanceTimersByTimeAsync(5000)
    expect(onExpire).not.toHaveBeenCalled()
  })

  it('clears the timers of both players of a game and leaves other games alone', async () => {
    const firstPlayerExpiry = buildExpiryCallback()
    const secondPlayerExpiry = buildExpiryCallback()
    const otherGameExpiry = buildExpiryCallback()
    disconnectGraceService.start('game-1', 'user-1', 1000, firstPlayerExpiry)
    disconnectGraceService.start('game-1', 'user-2', 1000, secondPlayerExpiry)
    disconnectGraceService.start('game-2', 'user-1', 1000, otherGameExpiry)

    disconnectGraceService.cancelAllForGame('game-1')

    await jest.advanceTimersByTimeAsync(1000)
    expect(firstPlayerExpiry).not.toHaveBeenCalled()
    expect(secondPlayerExpiry).not.toHaveBeenCalled()
    expect(otherGameExpiry).toHaveBeenCalledTimes(1)
  })

  it('survives an onExpire that throws', async () => {
    const consoleError = jest
      .spyOn(console, 'error')
      .mockImplementation(() => undefined)
    const onExpire = jest
      .fn<() => Promise<void>>()
      .mockRejectedValue(new Error('db down'))

    disconnectGraceService.start('game-1', 'user-1', 1000, onExpire)

    // an unhandled rejection from the timer callback would fail this test
    await jest.advanceTimersByTimeAsync(1000)

    expect(onExpire).toHaveBeenCalledTimes(1)
    expect(consoleError).toHaveBeenCalled()

    consoleError.mockRestore()
  })
})
