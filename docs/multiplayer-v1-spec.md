# Multiplayer V1 Spec

## Purpose

This document is the source of truth for Multiplayer V1 implementation.

All backend and frontend implementations must follow this spec exactly for:

- Socket event names
- Socket payload shapes
- Multiplayer game state shape
- Invite flow
- Turn submission flow
- Disconnect behavior
- Validation rules

This file should exist in both the frontend and backend repositories and stay manually synchronized.

---

# Scope (V1)

## Included in V1

- 1v1 multiplayer only
- Direct invites only
- Authenticated users only
- Online users list
- Send / receive / accept / decline invites
- Invited user always starts first
- Turn-based game flow
- Client computes score locally using existing frontend logic
- Server validates turn structure and basic legality only
- Server is authoritative for turn order and game progression
- Server broadcasts updated game state after each completed turn
- If a player disconnects during an active game, the game is kept for a short grace period and abandoned only if they do not return
- A player can leave an active game on purpose (forfeit), the opponent wins
- A returning player can resume the same active game or receive the final result
- Final multiplayer results are persisted
- School phase: each player must save all 6 school categories before game categories become available
- If a player cannot score any school category at max rolls, the game ends immediately with that player losing

## Explicitly NOT included in V1

- Matchmaking
- Spectators
- In-game chat
- Restoring the in-progress turn (dice, held dice, rolls left) after a reconnect
- Live syncing of every roll or dice selection
- Server-authoritative score calculation
- Anti-cheat beyond basic validation
- Multi-tab conflict resolution beyond "user is online if at least one socket is connected"

---

# Tech Decisions

## Backend

- Node.js
- Express
- MongoDB
- Socket.IO

## Frontend

- React 19
- React Redux for live multiplayer state
- RTK Query for optional bootstrap endpoints
- socket.io-client

## Important Design Rule

The frontend must NOT send every roll/select action to the backend in V1.

Instead:

- The active player performs their full turn locally
- At the end of the turn, the client submits ONE finalized move
- The server validates turn ownership + category legality + basic score range
- The server updates the authoritative multiplayer game state
- The server broadcasts the updated state to both players

---

# High-Level Flow

1. Authenticated user connects via Socket.IO
2. Backend authenticates socket connection
3. Backend tracks online users
4. Frontend shows online users list
5. User A invites User B
6. User B accepts
7. Backend creates multiplayer game
8. Invited user starts first
9. Active player completes turn locally
10. Active player submits finalized move
11. Backend validates and updates game state
12. Backend switches turn and broadcasts updated state
13. Repeat until all categories are used by both players
14. Backend computes winner, saves result, and emits game end
15. If a player leaves on purpose (`game:forfeit`), the game ends immediately and the opponent wins
16. If a player disconnects during an active game, the opponent is told they are away. The game is abandoned only if the player does not return (`game:sync`) within the grace period

---

# Multiplayer Modes

## Offline / Local mode

Existing offline/local mode remains separate and should continue to work without auth.

## Multiplayer mode

Multiplayer mode uses:

- separate orchestration
- shared presentational UI where possible
- shared scoring helpers where possible
- separate store / session state from offline mode

IMPORTANT:
Do NOT merge offline/local game store and multiplayer game store.

---

# Shared Constants

## Multiplayer status

```ts
type MultiplayerGameStatus = 'active' | 'finished' | 'abandoned'
```

## Invite status

```ts
type InviteStatus =
  'pending' | 'accepted' | 'declined' | 'cancelled' | 'expired'
```

## Game end reason

```ts
type GameEndReason =
  | 'completed'
  | 'opponent_disconnected'
  | 'school_incomplete'
  | 'forfeit'
  | 'connection_lost'
```

`connection_lost` is only sent in reply to `game:sync`, to a player whose own
disconnect caused the game to be abandoned. It is never stored in a result.

---

# Socket Event Contract

All event names below are part of the contract and must match exactly.

---

## Presence

### Server -> Client

Event:

```ts
'presence:online-users'
```

Payload:

```ts
interface PresenceOnlineUsersPayload {
  users: OnlineUser[]
}
```

---

## Invites

### Client -> Server

Event:

```ts
'invite:send'
```

Payload:

```ts
interface InviteSendPayload {
  toUserId: string
}
```

### Server -> Client (target user)

Event:

```ts
'invite:received'
```

Payload:

```ts
interface InviteReceivedPayload {
  inviteId: string
  fromUser: BasicUser
  // ISO string, absent for legacy invites without expiry
  expiresAt?: string
}
```

Recipients that are offline when the invite is sent do not get this event; they receive a web push (`POST /push/subscribe`) and load pending invites via `GET /multiplayer/invites/incoming`.

### Client -> Server

Event:

```ts
'invite:accept'
```

Payload:

```ts
interface InviteAcceptPayload {
  inviteId: string
}
```

### Client -> Server

Event:

```ts
'invite:decline'
```

Payload:

```ts
interface InviteDeclinePayload {
  inviteId: string
}
```

### Server -> Client (both users)

Event:

```ts
'invite:status'
```

Payload:

```ts
interface InviteStatusPayload {
  inviteId: string
  status: 'accepted' | 'declined' | 'cancelled' | 'expired'
}
```

---

## Game lifecycle

### Server -> Client (both users)

Event:

```ts
'game:started'
```

Payload:

```ts
interface GameStartedPayload {
  gameId: string
  currentTurnPlayerId: string
  opponent: BasicUser
  gameState: MultiplayerGameState
}
```

### Client -> Server

Event:

```ts
'game:submit-turn'
```

Payload:

```ts
interface GameSubmitTurnPayload {
  gameId: string
  move: TurnMoveInput
}
```

### Server -> Client (both users)

Event:

```ts
'game:state-updated'
```

Payload:

```ts
interface GameStateUpdatedPayload {
  gameId: string
  gameState: MultiplayerGameState
}
```

### Client -> Server

Event:

```ts
'game:forfeit'
```

Payload:

```ts
interface GameForfeitPayload {
  gameId: string
}
```

### Client -> Server

Event:

```ts
'game:sync'
```

Payload:

```ts
interface GameSyncPayload {
  gameId: string
}
```

Sent right after every socket `connect` if the client believes it has an active game.

### Server -> Client (the opponent, or the syncing socket)

Event:

```ts
'game:opponent-status'
```

Payload:

```ts
interface GameOpponentStatusPayload {
  gameId: string
  status: 'away' | 'returned'
  // ISO date, only for 'away'
  graceEndsAt?: string
}
```

### Server -> Client (both users, remaining user or syncing socket)

Event:

```ts
'game:ended'
```

Payload:

```ts
interface GameEndedPayload {
  gameId: string
  reason: GameEndReason
  winnerId?: string | null
  gameState?: MultiplayerGameState
}
```

---

# Shared Type Definitions

These types should be mirrored in both repos.

## Basic user

```ts
interface BasicUser {
  id: string
  username: string
}
```

## Online user

```ts
interface OnlineUser {
  userId: string
  username: string
}
```

## Category key

IMPORTANT:
Use the exact category keys that already exist in the current frontend codebase.
Do NOT rename these keys in V1.

```ts
type SchoolCombination =
  'ones' | 'twos' | 'threes' | 'fours' | 'fives' | 'sixes'

type GameCombination =
  | 'pair'
  | 'twoPairs'
  | 'triple'
  | 'full'
  | 'quads'
  | 'poker'
  | 'small'
  | 'large'
  | 'chance'

type ScoreCategory = SchoolCombination | GameCombination
```

These names match the existing `SchoolCombinations` and `GameCombinations` values.
Do not introduce alternate names like `threeOfAKind`, `fullHouse`, or `yahtzee`.

---

## Per-player multiplayer score state

```ts
interface MultiplayerScoreCard {
  // school: one save per category
  ones: number | null
  twos: number | null
  threes: number | null
  fours: number | null
  fives: number | null
  sixes: number | null
  // game: up to 3 saves per category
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

interface MultiplayerPlayerState {
  totalScore: number
  usedCategories: ScoreCategory[]
  scoreCard: MultiplayerScoreCard
}
```

NOTE: `usedCategories` allows duplicate entries for game categories.
Each game category appears once per save, up to 3 times.

## Turn move input (client submits this)

```ts
interface TurnMoveInput {
  category: ScoreCategory
  score: number
  dice: number[]
}
```

IMPORTANT:

- `dice` is the selected dice set used for scoring in the submitted move
- allowed length for V1 is `1..5`
- each value must be an integer from `1..6`

## Stored move history item

```ts
interface TurnMoveRecord {
  playerId: string
  category: ScoreCategory
  score: number
  dice: number[]
  createdAt: string
}
```

## Multiplayer game state (shared shape sent to frontend)

```ts
interface MultiplayerGameState {
  gameId: string
  status: MultiplayerGameStatus
  player1Id: string
  player2Id: string
  currentTurnPlayerId: string
  turnNumber: number

  players: Record<string, MultiplayerPlayerState>

  winnerId?: string | null
  endedReason?: 'completed' | 'disconnect' | 'school-incomplete' | 'forfeit'
}
```

IMPORTANT:

- `players` must contain exactly two keys for the two player IDs
- `currentTurnPlayerId` must always be either `player1Id` or `player2Id`

---

# MongoDB Models (Backend)

## Invite model (recommended shape)

```ts
interface InviteDocument {
  _id: string
  fromUserId: string
  toUserId: string
  status: InviteStatus
  createdAt: Date
  updatedAt: Date
}
```

## Multiplayer game model (recommended shape)

```ts
interface MultiplayerGameDocument {
  _id: string
  status: MultiplayerGameStatus

  player1Id: string
  player2Id: string
  currentTurnPlayerId: string

  players: Record<string, MultiplayerPlayerState>

  turnNumber: number
  moves: TurnMoveRecord[]

  winnerId?: string | null
  endedReason?: 'completed' | 'disconnect' | 'school-incomplete' | 'forfeit'

  createdAt: Date
  updatedAt: Date
}
```

IMPORTANT:

- `player1Id` = inviter
- `player2Id` = invited user
- `currentTurnPlayerId` initially = invited user (`player2Id`)

---

# Presence Rules (Backend)

## Socket auth

- Only authenticated users may connect
- Socket auth must reuse existing backend auth logic if possible
- Unauthenticated socket connections must be rejected

## Online tracking

- A user is considered online if they have at least one active authenticated socket
- Multiple tabs are allowed in V1
- If a user has multiple sockets, they should appear only once in `presence:online-users`

## Broadcast rule

Whenever a user connects or fully disconnects:

- recompute online users
- broadcast `presence:online-users` to all authenticated sockets

---

# Invite Rules

## Validations

On `invite:send`:

- `toUserId` must exist
- `toUserId` must not equal current user ID
- target user may be offline; they receive a web push if subscribed (sent to online users too, as a backgrounded PWA can keep its socket open; the service worker skips it while the app is visible)
- target user must not already be in an active multiplayer game
- current user must not already be in an active multiplayer game
- there must not already be a pending invite between these two users in either direction

## Accept rules

On `invite:accept`:

- invite must exist
- invite status must be `pending`
- accepting user must be `toUserId`
- both users must still be online
- neither user may already be in an active multiplayer game

If valid:

- set invite status = `accepted`
- create game
- emit `invite:status`
- emit `game:started`

## Decline rules

On `invite:decline`:

- invite must exist
- invite status must be `pending`
- declining user must be `toUserId`

If valid:

- set invite status = `declined`
- emit `invite:status`

---

# Game Creation Rules

When an invite is accepted:

- create a new multiplayer game
- `status = 'active'`
- `player1Id = inviter`
- `player2Id = invited user`
- `currentTurnPlayerId = player2Id` (invited user starts first)
- `turnNumber = 1`
- initialize both players with empty scorecards
- initialize both players with `totalScore = 0`
- initialize both players with `usedCategories = []`
- `moves = []`

## Initial scorecard shape

School categories are initialized to `null`. Game categories are initialized to `[]`.

Example:

```ts
{
  ones: null,
  twos: null,
  threes: null,
  fours: null,
  fives: null,
  sixes: null,
  pair: [],
  twoPairs: [],
  triple: [],
  full: [],
  quads: [],
  poker: [],
  small: [],
  large: [],
  chance: []
}
```

IMPORTANT:
If the app already uses a different category list, use the existing exact category list instead.

---

# Turn Submission Rules (Core V1)

## Important V1 design

The client does NOT send every roll/select action.

The client sends exactly one finalized move when the player ends their turn.

---

## Client responsibilities

During the active player's turn:

- perform rolls locally
- perform dice selection locally
- compute score locally using existing frontend logic
- choose category locally

At end of turn:

- emit `game:submit-turn`

---

## `game:submit-turn` payload

```ts
{
  gameId: string,
  move: {
    category: ScoreCategory,
    score: number,
    dice: number[] // selected dice values, length 1..5
  }
}
```

---

## Backend validations for `game:submit-turn`

The backend must validate ALL of the following:

1. Game exists
2. Game status is `active`
3. Sender belongs to the game
4. Sender is the current turn player
5. `move.category` is a valid category
6. Category is available for this player:
   - school category: must not appear in `usedCategories`
   - game category: must appear fewer than 3 times in `usedCategories`
7. `move.dice` contains between 1 and 5 integers
8. Each die value is between 1 and 6 inclusive
9. `move.score` is a finite number
10. `move.score` is within the allowed min/max range for the submitted category

IMPORTANT:
In V1, the backend does NOT fully recompute score from dice.
It only validates:

- payload shape
- category legality
- score range sanity

---

# Score Range Validation (V1)

The backend must validate score ranges per category.

These ranges must follow the current frontend scoring logic.
If scoring logic changes later, frontend and backend must be updated together.

## Upper section

- `ones`: min -2, max 2
- `twos`: min -4, max 4
- `threes`: min -6, max 6
- `fours`: min -8, max 8
- `fives`: min -10, max 10
- `sixes`: min -12, max 12

## Game combinations

- `pair`: min 0, max 12
- `twoPairs`: min 0, max 22
- `triple`: min 0, max 18
- `full`: min 0, max 28
- `quads`: min 0, max 24
- `poker`: min 0, max 110
- `small`: min 0, max 15
- `large`: min 0, max 20
- `chance`: min 1, max 30

IMPORTANT:

- school scoring currently allows negative values by design (`(count - 3) * dieValue`)
- `chance` minimum is `1` with the current selected-dice frontend flow
- Frontend and backend must use the same category list and the same scoring assumptions

---

# School Phase Rules

## Definition

A player is in the **school phase** while fewer than 6 school categories (`ones`–`sixes`) are in their `usedCategories`.

Once all 6 school categories are saved the player moves to the **game phase** and may only save game categories.

## Frontend enforcement

- During the school phase the client only computes and displays preview scores for school categories.
- During the game phase the client only computes and displays preview scores for game categories.
- Determination is based on: `usedSchoolCategories.length < 6` (counts school categories already in `usedCategories`).

## School failure

School failure occurs when, after the 3rd roll of a school-phase turn, none of the remaining school categories has any dice that produce a non-null school score.

When school failure is detected the client emits `game:school-failed`.

### `game:school-failed` payload

```ts
{
  gameId: string
}
```

### Backend handling

On `game:school-failed`:

1. Validate:
   - game exists and is `active`
   - sender belongs to the game and is the current turn player
   - the sending player is still in the school phase (`usedSchoolCategories.length < 6`)
2. End the game:
   - set `status = 'finished'`
   - set `winnerId = opponentId`
   - set `endedReason = 'school-incomplete'`
3. Persist the final state
4. Emit `game:ended` to both players

---

# Turn Application Rules (Backend)

If `game:submit-turn` passes validation:

1. Write submitted score into that player's `scoreCard`:
   - school category: assign `scoreCard[category] = move.score`
   - game category: push `scoreCard[category].push(move.score)`
2. Append category to that player's `usedCategories`
3. Recompute that player's `totalScore` from the scorecard OR increment by submitted score
   - Recommended: recompute from scorecard for safety
4. Append a move record to `moves`
5. Determine if the game is complete
6. If not complete:
   - switch `currentTurnPlayerId` to the other player
   - increment `turnNumber`
7. Save updated game document
8. Emit `game:state-updated` to both players

IMPORTANT:

- The backend is authoritative for whose turn it is
- The frontend must always replace its shared multiplayer state with the latest server state

---

# Game Completion Rules

## Normal completion

The game is complete when:

- BOTH players have used ALL allowed score categories

Equivalent check:

- `usedCategories.length === 33` for both players (6 school × 1 save + 9 game × 3 saves)

When complete:

1. Set `status = 'finished'`
2. Compare `totalScore` values
3. Set `winnerId`
   - If scores are equal, `winnerId = null` (tie)
4. Set `endedReason = 'completed'`
5. Persist final result
6. Emit `game:ended`

## School-incomplete end

Triggered by `game:school-failed` (see School Phase Rules above).

When the school failure is validated:

1. Set `status = 'finished'`
2. Set `winnerId = opponentId` (the player who did NOT fail)
3. Set `endedReason = 'school-incomplete'`
4. Persist final result
5. Emit `game:ended`

IMPORTANT:
The frontend should treat `game:ended` as final and exit the active multiplayer session after displaying the result.

---

# Forfeit Rules

A player can leave an active game on purpose by emitting `game:forfeit`.

On `game:forfeit`:

1. Validate:
   - game exists
   - sender belongs to the game
   - it does NOT need to be the sender's turn
2. If the game is not `active`, ignore the event without emitting anything (duplicate or late forfeit)
3. Set `status = 'finished'`
4. Set `winnerId = opponentId` (the player who did NOT forfeit)
5. Set `endedReason = 'forfeit'`
6. Persist final result
7. Emit `game:ended` to both players with `reason = 'forfeit'`
8. Clear any disconnect grace timers of the game

IMPORTANT:

- The status change is atomic (the update only matches an `active` game), so when a forfeit races a normal game end or a disconnect expiry, the first one wins and the other is ignored.
- A forfeit ends the game before the socket closes, so the later `disconnect` finds no active game and does nothing.
- If the forfeit event is lost and only the disconnect arrives, the disconnect rules below apply.

---

# Disconnect Rules (V1)

A disconnect does not end the game immediately. The player gets a grace period to return.

On socket `disconnect`:

1. Ignore if the user still has another connected socket (a user is online while at least one socket is connected)
2. Find the user's `active` game(s). If none, do nothing
3. Do NOT end the game. Start a timer of `MULTIPLAYER_RECONNECT_GRACE_MS` (env, default `60000`) per game and per player
4. Emit `game:opponent-status` to the opponent with `status = 'away'` and `graceEndsAt`

If the timer fires and the player did not return:

1. Set `status = 'abandoned'`
2. Set `endedReason = 'disconnect'`
3. Set `winnerId` to the remaining player
4. Persist final game state
5. Emit `game:ended` to the remaining player with:
   - `reason = 'opponent_disconnected'`
6. Clear the other player's timer if there is one

Rules:

- The opponent may keep playing during the grace period. If it is the away player's turn the game just waits
- If both players are away, each has its own timer. The first one to expire loses, the second finds the game not active and is ignored
- A game ending any other way (completed, school failure, forfeit) clears the timers of that game
- Timers are in memory. On a server restart active games are left as they are (accepted for V1)
- The in-progress turn (dice, held dice, rolls left) is client-only and is not restored after a resume

## Resume with `game:sync`

On `game:sync`:

1. Validate the sender is one of the game's players, otherwise emit `game:error`. Same for a game that does not exist
2. Game is `active`:
   - join the sending socket to the game room (`game:<gameId>`)
   - cancel the user's grace timer. If one was running, emit `game:opponent-status` with `status = 'returned'` to the opponent
   - emit `game:state-updated` to the sender only, with the full current `gameState`
   - if the opponent is currently away, emit `game:opponent-status` with `status = 'away'` to the sender
3. Game is `finished` or `abandoned`: emit `game:ended` to the sender only, with the stored result:
   - `reason` is the stored reason, except that a game abandoned because **this** user disconnected is reported as `'connection_lost'`
   - `winnerId` and `gameState` as stored

`game:sync` is read-only for the game and safe to receive repeatedly.

The `disconnect` of the old socket and the `connect` of the new one can arrive in either order. The "another socket is connected" check on disconnect and the timer cancel on sync together make both orders safe.

---

# Frontend State Architecture

## React Redux store (multiplayer only)

Recommended fields:

```ts
interface MultiplayerStoreState {
  socketConnected: boolean
  onlineUsers: OnlineUser[]

  incomingInvites: Array<{
    inviteId: string
    fromUser: BasicUser
  }>

  outgoingInvites: Array<{
    inviteId: string
    toUserId: string
  }>

  activeGameId: string | null
  activeGame: MultiplayerGameState | null

  lastError: string | null
}
```

IMPORTANT:
This store is for live multiplayer session state only.

---

## Local turn UI state (frontend only)

This state should NOT be stored inside `activeGame`.

Recommended local state:

- current dice values for the active turn
- selected dice indices
- selected category
- computed preview score

This can live:

- inside `MultiplayerGameBoard`
- or inside a dedicated `useMultiplayerTurnState` hook

IMPORTANT:
Temporary per-turn UI state must remain separate from the server-confirmed shared game state.

---

# Frontend Rendering Rules

## Active player view

If current user ID equals `currentTurnPlayerId`:

- show interactive turn controls
- allow roll / select / choose category / submit turn

## Waiting player view

If current user ID does NOT equal `currentTurnPlayerId`:

- show read-only board
- show waiting indicator
- disable all turn actions

IMPORTANT:
The waiting player should NOT see or interact with the other player's temporary local turn state in V1.

Only confirmed turn results are shared after submission.

---

# Frontend Socket Rules

## On connect

- mark `socketConnected = true`
- if there is an active game and no end result, emit `game:sync` with its `gameId`

## On disconnect

- mark `socketConnected = false`

## On `presence:online-users`

- replace `onlineUsers` in store

## On `invite:received`

- add to `incomingInvites`

## On `invite:status`

- remove or update matching pending invites
- if accepted, frontend may wait for `game:started`

## On `game:started`

- set `activeGameId`
- set `activeGame`
- navigate/render multiplayer board

## On `game:state-updated`

- replace `activeGame` entirely with latest server snapshot
- if current user is no longer active player, ensure local turn UI becomes inactive/reset

## On `game:opponent-status`

- `away`: show a short notice that the opponent lost connection and is expected back
- `returned`: hide the notice

## On `game:ended`

- show final message
- clear active multiplayer session after dismiss
- return to lobby

---

# Optional REST Endpoints (Recommended but Minimal)

These are optional V1 bootstrap endpoints.

## GET `/multiplayer/online-users`

Returns:

```ts
{
  users: OnlineUser[]
}
```

## GET `/multiplayer/users/invitable`

Auth required. Lets the lobby invite users who are offline (no socket, so absent from `presence:online-users`).

Query:

- `search` (optional): name prefix, case-insensitive, 2-50 characters

Returns currently online users (excluding the requester) first, then registered activated users: those whose name starts with `search` (by name), or without `search` the most recently seen ones (by `lastSeenAt`, then registration date). At most 20 registered users are read from the database:

```ts
{
  users: {
    userId: string
    username: string
    online: boolean
  }
  ;[]
}
```

## GET `/multiplayer/active-game`

Returns:

```ts
{
  game: MultiplayerGameState | null
}
```

IMPORTANT:

- These are only for initial load / refresh assistance
- Real-time updates remain socket-driven

---

# Recommended Backend Folder Structure

```txt
src/
  socket/
    index.ts
    auth.ts
    handlers/
      presence.handlers.ts
      invite.handlers.ts
      game.handlers.ts

  modules/
    multiplayer/
      models/
        Invite.ts
        MultiplayerGame.ts
      services/
        presence.service.ts
        invite.service.ts
        game.service.ts
      validators/
        invite.validators.ts
        game.validators.ts
      types/
        multiplayer.types.ts
```

---

# Recommended Frontend Folder Structure

```txt
src/
  features/
    multiplayer/
      api/
        multiplayerApi.ts
      socket/
        multiplayerSocket.ts
        multiplayerEvents.ts
      store/
        multiplayerStore.ts
      hooks/
        useMultiplayerSocket.ts
        useMultiplayerTurnState.ts
      components/
        OnlineUsersList.tsx
        InviteInbox.tsx
        MultiplayerGameBoard.tsx
        TurnBanner.tsx
      types/
        multiplayer.types.ts
      utils/
        multiplayerMappers.ts
        multiplayerValidators.ts
```

---

# Error Handling Rules

## Backend

For invalid socket events:

- reject gracefully
- optionally emit a generic error event OR use Socket.IO acknowledgements
- do not crash connection
- log enough context for debugging

## Frontend

On socket-related errors:

- set `lastError`
- show a toast or inline message
- keep the UI recoverable

Recommended:

- Prefer Socket.IO acknowledgements for action-based events (`invite:send`, `invite:accept`, `game:submit-turn`)

---

# V1 Non-Goals / Anti-Overengineering Rules

Do NOT implement the following in V1 unless explicitly planned later:

- syncing every dice roll
- syncing selected dice live
- reconnect resume
- spectator support
- in-game chat
- advanced anti-cheat
- shared package extraction before multiplayer is playable

The goal of V1 is a playable multiplayer version as quickly and safely as possible.

---

# V2 Upgrade Path (Future)

Recommended future improvements after V1 is stable:

1. Extract score calculation into a shared pure TypeScript module
2. Make backend fully authoritative for score calculation
3. Add reconnect/resume support
4. Add matchmaking
5. Add richer presence / busy status
6. Add live opponent roll playback if desired

IMPORTANT:
Do NOT block V1 on V2 work.

---

# Final Implementation Rules

1. Backend is authoritative for:
   - auth
   - presence
   - invites
   - game creation
   - turn order
   - game completion
   - disconnect endings

2. Frontend is authoritative in V1 only for:
   - temporary local turn UI
   - local score calculation before submission

3. Frontend must always treat:
   - `game:started`
   - `game:state-updated`
   - `game:ended`
     as the source of truth for shared multiplayer state.

4. If the current app already has:
   - existing category keys
   - existing scoring constants
   - existing saved results model
     these should be reused instead of inventing new ones, as long as both repos stay consistent.

---
