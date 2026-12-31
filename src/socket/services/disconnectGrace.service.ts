interface GraceTimer {
  gameId: string
  timeout: NodeJS.Timeout
  graceEndsAt: Date
}

// timers live in memory like presenceService, so they are lost on a restart
// and only work with a single server instance
class DisconnectGraceService {
  private timersByKey = new Map<string, GraceTimer>()

  // one timer per player, so both players can be away at the same time
  private buildKey(gameId: string, userId: string): string {
    return `${gameId}:${userId}`
  }

  start(
    gameId: string,
    userId: string,
    durationMs: number,
    onExpire: () => Promise<void>,
  ): Date {
    this.cancel(gameId, userId)

    const key = this.buildKey(gameId, userId)
    const graceEndsAt = new Date(Date.now() + durationMs)

    const timeout = setTimeout(async () => {
      this.timersByKey.delete(key)

      // an unhandled rejection inside a timer would take the process down
      try {
        await onExpire()
      } catch (error) {
        console.error('failed to handle disconnect grace expiry', error)
      }
    }, durationMs)

    this.timersByKey.set(key, { gameId, timeout, graceEndsAt })

    return graceEndsAt
  }

  // returns true when a timer was running, false when there was nothing to cancel
  cancel(gameId: string, userId: string): boolean {
    const key = this.buildKey(gameId, userId)
    const timer = this.timersByKey.get(key)
    if (!timer) {
      return false
    }

    clearTimeout(timer.timeout)
    this.timersByKey.delete(key)
    return true
  }

  cancelAllForGame(gameId: string): void {
    for (const [key, timer] of this.timersByKey) {
      if (timer.gameId !== gameId) {
        continue
      }

      clearTimeout(timer.timeout)
      this.timersByKey.delete(key)
    }
  }

  getGraceEndsAt(gameId: string, userId: string): Date | undefined {
    return this.timersByKey.get(this.buildKey(gameId, userId))?.graceEndsAt
  }
}

export const disconnectGraceService = new DisconnectGraceService()
