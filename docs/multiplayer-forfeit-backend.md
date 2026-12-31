# Multiplayer Forfeit Event — Backend Guide

## What this changes

The frontend now warns the user before leaving the `/multiplayer` route while a
game is in progress (swipe, browser back, NavBar link, any in-app `navigate()`).
Confirming the warning only navigates away. The opponent currently sees
`opponent_disconnected`, because there is no explicit "leave" signal and the
game ends only when the socket disconnects.

This task adds an explicit **forfeit** event so a player can leave an active
game on purpose and the opponent gets a clear result.

It also adds **reconnect/resume** support (part B below), which fixes a
separate problem: a player who minimises the PWA is dropped by the server and
comes back to a stuck, half-disabled board.

The frontend part is described in
[multiplayer-forfeit-frontend.md](./multiplayer-forfeit-frontend.md).

## Scope and order of work

| Part | What                                                 | Depends on   |
| ---- | ---------------------------------------------------- | ------------ |
| A    | `game:forfeit` event (sections 1–4)                  | nothing      |
| B    | Disconnect grace period + `game:sync` (sections 5–8) | part A types |

Part A and part B can be shipped separately. The frontend has a
backend-independent workaround for the stuck board, so part B is not a blocker
for it.

---

# Part A — Forfeit

## 1. New client → server event: `game:forfeit`

Follows the conventions of `game:submit-turn` and `game:school-failed`.

### Payload

```ts
{
  gameId: string
}
```

### Backend handling

On `game:forfeit`:

1. Validate:
   - game exists and is `active`
   - sender belongs to the game
   - it does NOT need to be the sender's turn
2. End the game:
   - set `status = 'finished'`
   - set `winnerId = opponentId` (the player who did NOT forfeit)
   - set `endedReason = 'forfeit'`
3. Persist the final state
4. Emit `game:ended` to both players

Duplicate or late forfeits (game already finished or abandoned) must be
ignored without emitting anything.

---

## 2. Type changes

### `GameEndReason`

**Before:**

```ts
type GameEndReason = 'completed' | 'opponent_disconnected'
```

**After** (includes the value added by part B):

```ts
type GameEndReason =
  'completed' | 'opponent_disconnected' | 'forfeit' | 'connection_lost'
```

Update both the backend type and the frontend copy in
`src/features/multiplayer/types.ts`. `GameEndedPayload` keeps its shape:

```ts
{
  gameId: string
  reason: 'forfeit'
  winnerId: string // the opponent of the player who forfeited
  gameState?: MultiplayerGameState
}
```

### Stored `endedReason`

Add `'forfeit'` to the allowed values of `endedReason` in the game model
(currently `'completed' | 'disconnect' | 'school-incomplete'`). Also make the
model and the shared `MultiplayerGameState` agree: the spec model lists only
`'completed' | 'disconnect'`.

---

## 3. Interaction with disconnect handling

- A forfeit ends the game before the socket closes, so the later `disconnect`
  handler must find no active game for that user and do nothing.
- Order on the client is: emit `game:forfeit`, then navigate. Navigation can
  unmount the multiplayer hook and disconnect the socket almost immediately,
  so the server must process the event even if the disconnect follows right
  away.
- If the forfeit event is lost and only the disconnect arrives, the
  disconnect flow still applies (part B: grace period, then
  `opponent_disconnected`).
- A forfeit received while the forfeiting player is inside a disconnect grace
  period (part B) is still valid, see section 7.

---

## 4. Edge cases

- **Forfeit while it is the opponent's turn:** valid, the game ends at once.
- **Forfeit racing a normal game end:** whichever is processed first wins. The
  second one hits the "game is not active" check and is ignored.
- **Forfeit racing a disconnect of the opponent:** same rule, first one wins.
- **Reconnect after forfeit:** the game is finished, `game:sync` (part B)
  answers with `game:ended`, the user is not put back into the game.

---

# Part B — Reconnect / resume

## 5. The problem

On mobile, minimising the PWA suspends the page. The socket stops answering
pings, the server sees a disconnect and, per the V1 rules, immediately sets the
game to `abandoned` and tells the opponent (`opponent_disconnected`).

When the user returns, socket.io reconnects with a **new socket**, but:

- the server no longer has an active game for that user
- the client still holds the old `activeGame` in Redux and shows the board
- nothing tells the client the game is over, so the board is stuck

A forfeit event does **not** fix this: the player did not choose to leave, the
connection just died, so no `game:forfeit` is ever sent.

## 6. Game state storage (what already exists)

The game document in MongoDB already holds the full state between turns
(`players`, `currentTurnPlayerId`, `turnNumber`, `moves`) and is persisted on
every `game:submit-turn`. Nothing new needs to be stored for resume.

Not stored, and not restored: the **in-progress turn** (current dice, held
dice, rolls left) lives only on the client. After a resume the player's turn
restarts with fresh dice. This allows a player to re-roll by minimising the
app. Accepted for V1; if it matters later, persist `rollsLeft` + `dice` on the
game document.

socket.io `connectionStateRecovery` is NOT used: it only covers very short
drops and does not survive a suspended mobile page reliably.

## 7. Disconnect grace period

Replaces the "disconnect ends the game immediately" rule of the V1 spec.

On socket `disconnect`:

1. Ignore if the user still has another connected socket (multi-tab is allowed,
   a user is online while at least one socket is connected)
2. Find the user's `active` game. If none, do nothing
3. Do NOT end the game. Mark the player as away and start a timer of
   `MULTIPLAYER_RECONNECT_GRACE_MS` (env, default `60000`), keyed by `gameId`
4. Emit `game:opponent-status` to the opponent (new event, below) with
   `status = 'away'` and `graceEndsAt`

If the timer fires and the player did not return:

1. Set `status = 'abandoned'`, `endedReason = 'disconnect'`,
   `winnerId = opponentId`
2. Persist
3. Emit `game:ended` to the opponent with `reason = 'opponent_disconnected'`
   (same payload as today)

If the player returns in time (see `game:sync`): clear the timer, mark the
player as present, emit `game:opponent-status` with `status = 'returned'` to
the opponent.

Rules:

- `game:submit-turn` and `game:school-failed` from the **away** player's
  stale socket cannot happen (the socket is gone), nothing to do
- The opponent may keep playing normally during the grace period. If it is the
  away player's turn the game just waits
- If both players are away, each has its own timer, the first one to expire
  loses, the second timer finds the game not active and is ignored
- A `game:forfeit` from a player who is away is not possible (no socket), but a
  forfeit from the **present** player ends the game and must clear both timers
- Timers are in memory. On server restart active games are left as is; that is
  acceptable for V1 (optionally sweep `active` games with a stale `updatedAt`
  on boot)

### New server → client event: `game:opponent-status`

```ts
{
  gameId: string
  status: 'away' | 'returned'
  graceEndsAt?: string // ISO date, only for 'away'
}
```

## 8. New client → server event: `game:sync`

The client emits it right after every socket `connect` **if it believes it has
an active game**.

### Payload

```ts
{
  gameId: string
}
```

### Backend handling

1. Validate the sender is one of the game's players. Otherwise emit
   `game:error` and stop
2. Game is `active`:
   - join the new socket to the game room (same as in `game:started`)
   - cancel the user's grace timer, emit `game:opponent-status`
     (`returned`) to the opponent
   - emit `game:state-updated` to the sender with the full current
     `gameState` (the existing event, the client already handles it)
3. Game is `finished` or `abandoned`:
   - emit `game:ended` to the sender only, with the stored result:
     - `reason`: the stored reason, except that a game abandoned because
       **this** user disconnected is reported as `'connection_lost'`
     - `winnerId`, `gameState` as stored
4. Game not found: emit `game:error` with a clear message

`game:sync` is idempotent and safe to receive repeatedly.

### Ordering note

The `disconnect` of the old socket and the `connect` of the new one can arrive
in either order. Step 1 of the grace period (another connected socket exists)
and step 2 of `game:sync` (clear the timer) together make both orders safe.

---

## 9. Edge cases (part B)

- **Return after the grace period:** game is `abandoned`, `game:sync` replies
  with `game:ended` (`connection_lost`), the user sees the result instead of a
  stuck board
- **Return exactly as the timer fires:** whichever runs first wins; the other
  hits the "game is not active" check
- **User logs out or is deleted during the grace period:** treat as a normal
  expiry, no special handling
- **Same user connects from a second device and syncs:** allowed, the latest
  socket joins the room

---

## 10. Spec updates

Update `docs/multiplayer-v1-spec.md`:

- event list: `game:forfeit`, `game:sync`, `game:opponent-status`
- `GameEndReason` and the game model `endedReason`
- "Disconnect Rules (V1)": replace "does NOT support reconnect/resume" with the
  grace period rules above, add a "Forfeit rules" section
- remove "Reconnect/resume active game" from the out-of-scope list

## 11. Test checklist

- forfeit by the player whose turn it is / is not
- duplicate forfeit is ignored, no second `game:ended`
- disconnect → opponent gets `away`, no `game:ended` yet
- disconnect → timer expires → opponent gets `game:ended`, game `abandoned`
- disconnect → `game:sync` in time → timer cleared, sender gets
  `game:state-updated`, opponent gets `returned`
- `game:sync` after expiry → sender gets `game:ended` with `connection_lost`
- `game:sync` by a non-player is rejected
- disconnect of one of two sockets of the same user does not start a timer
