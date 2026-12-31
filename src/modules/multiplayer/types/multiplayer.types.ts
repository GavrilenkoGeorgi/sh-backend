// TODO: revise these types, they look similar
// shared multiplayer types matching the spec contract
export interface BasicUser {
  id: string
  username: string
}

export interface OnlineUser {
  userId: string
  username: string
}

// socket.data.user shape attached during authentication
export interface SocketUser {
  id: string
  username: string
}

// invite statuses
export type InviteStatus =
  'pending' | 'accepted' | 'declined' | 'cancelled' | 'expired'

// client -> server payloads
export interface InviteSendPayload {
  toUserId: string
}

export interface InviteAcceptPayload {
  inviteId: string
}

export interface InviteDeclinePayload {
  inviteId: string
}

// server -> client payloads
export interface InviteReceivedPayload {
  inviteId: string
  fromUser: BasicUser
  // ISO string, absent for legacy invites without expiry
  expiresAt?: string
}

export interface InviteStatusPayload {
  inviteId: string
  status: 'accepted' | 'declined' | 'cancelled' | 'expired'
}

// rest bootstrap payloads
export interface InvitableUser {
  userId: string
  username: string
  online: boolean
  lastSeenAt?: string
}

export interface OutgoingInvitePayload {
  inviteId: string
  toUser: BasicUser
}

// game statuses
export type MultiplayerGameStatus = 'active' | 'finished' | 'abandoned'

// game end reasons sent to clients
export type GameEndReason =
  | 'completed'
  | 'opponent_disconnected'
  | 'school_incomplete'
  | 'forfeit'
  | 'connection_lost'

// connection_lost is only a game:sync reply value, it is never stored
export type PersistedGameEndReason = Exclude<GameEndReason, 'connection_lost'>

// values stored in the game document, not to be confused with GameEndReason
export type StoredGameEndReason =
  'completed' | 'disconnect' | 'school-incomplete' | 'forfeit'

// category keys matching existing frontend scoring logic
export type SchoolCombination =
  'ones' | 'twos' | 'threes' | 'fours' | 'fives' | 'sixes'

export type GameCombination =
  | 'pair'
  | 'twoPairs'
  | 'triple'
  | 'full'
  | 'quads'
  | 'poker'
  | 'small'
  | 'large'
  | 'chance'

export type ScoreCategory = SchoolCombination | GameCombination

// per-player scorecard — school categories allow one save, game categories up to 3
export interface MultiplayerScoreCard {
  ones: number | null
  twos: number | null
  threes: number | null
  fours: number | null
  fives: number | null
  sixes: number | null
  pair: number[]
  twoPairs: number[]
  triple: number[]
  full: number[]
  quads: number[]
  poker: number[]
  small: number[]
  large: number[]
  chance: number[]
}

// per-player state in a multiplayer game
export interface MultiplayerPlayerState {
  totalScore: number
  usedCategories: ScoreCategory[]
  scoreCard: MultiplayerScoreCard
}

// turn move submitted by client
export interface TurnMoveInput {
  category: ScoreCategory
  score: number
  dice: number[]
}

// stored move history item
export interface TurnMoveRecord {
  playerId: string
  category: ScoreCategory
  score: number
  dice: number[]
  createdAt: string
}

// shared game state sent to frontend
export interface MultiplayerGameState {
  gameId: string
  status: MultiplayerGameStatus
  player1Id: string
  player2Id: string
  currentTurnPlayerId: string
  turnNumber: number
  players: Record<string, MultiplayerPlayerState>
  winnerId?: string | null
  endedReason?: StoredGameEndReason
}

// server -> client payloads for game lifecycle
export interface GameStartedPayload {
  gameId: string
  currentTurnPlayerId: string
  opponent: BasicUser
  gameState: MultiplayerGameState
}

export interface GameStateUpdatedPayload {
  gameId: string
  gameState: MultiplayerGameState
}

export interface GameEndedPayload {
  gameId: string
  reason: GameEndReason
  winnerId?: string | null
  gameState?: MultiplayerGameState
}

// client -> server payloads for game actions
export interface GameSubmitTurnPayload {
  gameId: string
  move: TurnMoveInput
}

export interface GameForfeitPayload {
  gameId: string
}

export interface GameSyncPayload {
  gameId: string
}

// server -> client, tells a player whether the opponent is connected
export interface GameOpponentStatusPayload {
  gameId: string
  status: 'away' | 'returned'
  // ISO date, only for 'away'
  graceEndsAt?: string
}
