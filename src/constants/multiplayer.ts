const DEFAULT_RECONNECT_GRACE_MS = 60 * 1000 // 1 minute

// read lazily so the value doesn't depend on when dotenv is loaded
export function getReconnectGraceMs(): number {
  const configuredValue = Number(process.env.MULTIPLAYER_RECONNECT_GRACE_MS)

  return Number.isFinite(configuredValue) && configuredValue > 0
    ? configuredValue
    : DEFAULT_RECONNECT_GRACE_MS
}
