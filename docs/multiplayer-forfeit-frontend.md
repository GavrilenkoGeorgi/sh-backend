# Multiplayer Forfeit + Stuck Board Fix — Frontend Plan

Backend counterpart: [multiplayer-forfeit-backend.md](./multiplayer-forfeit-backend.md)

## Summary

Two things in one plan:

1. **Forfeit** — when the user confirms leaving `/multiplayer` during a game,
   tell the server (`game:forfeit`) so the opponent gets a clear result.
2. **Stuck board** — when the PWA is minimised, the socket dies, the server
   ends the game, and on return the old `activeGame` is still in Redux, so the
   board is shown half disabled with no result. Forfeit does NOT fix this (no
   one pressed "leave"), a separate fix is needed.

Stuck board is fixed in two phases:

- **Phase 1 (frontend only, no backend needed):** a socket disconnect while a
  game is active is treated as "game ended, connection lost". This matches
  what the current backend does anyway (disconnect = game abandoned).
- **Phase 2 (needs backend part B):** the server keeps the game for a grace
  period; on reconnect the client emits `game:sync` and resumes the game or
  gets the final result. Phase 2 replaces the Phase 1 reducer logic.

Steps 1–3 can be done right now. Step 4 waits for the backend.

## IMPLEMENTATION_PLAN

### Step 1: Types, emitters, end-modal wording

Goal:

- the frontend knows the new end reasons and can emit `game:forfeit`
- the end modal shows correct text for forfeit and connection loss

Files:

- src/features/multiplayer/types.ts (update)
- src/features/multiplayer/socket/multiplayerSocket.ts (update)
- src/features/multiplayer/components/MultiplayerGameEndModal.tsx (update)
- src/i18n/en.json, uk.json, de.json, he.json (update)

Details:

- `GameEndReason` becomes
  `'completed' | 'opponent_disconnected' | 'forfeit' | 'connection_lost'`
- `endedReason` in `MultiplayerGameState`: add `'forfeit'`
- add `emitForfeit(gameId: string)` next to `emitSchoolFailed`, emitting
  `game:forfeit` with `{ gameId }`
- in `MultiplayerGameEndModal` add branches before the winner/tie logic:
  - `forfeit`: `winnerId === myId` → heading "Opponent left", message
    `${opponentName} left the game` (reuse `opponentLeft`); otherwise
    (the user is the one who forfeited) → heading "You left the game"
  - `connection_lost` → heading "Connection lost", message "The game ended
    because the connection was lost"
- new keys under `ui.multiplayer` in all four locales, e.g. `opponentForfeited`,
  `youForfeited`, `connectionLost`, `connectionLostMessage`. Reuse the
  existing `opponentLeft` where possible

Constraints:

- scores line (`myScore : opponentScore`) stays as is, it is already
  conditional on `gameState` being present
- keep the modal simple, no new components

---

### Step 2: Emit forfeit on navigation confirm

Goal:

- confirming the navigation warning during an active game sends the forfeit
  before the navigation proceeds

Files:

- src/components/layout/Modal/NavigationWarningModal.tsx (update)
- src/pages/Multiplayer.tsx (update)

Details:

- `NavigationWarningModal` is generic, so add an optional prop
  `onConfirm?: () => void`, called in the OK handler right before
  `blocker.proceed()`
- in `Multiplayer.tsx` pass
  `onConfirm={() => activeGame && emitForfeit(activeGame.gameId)}`
- do NOT clear `activeGame` locally. The server replies with `game:ended` to
  both players, `setGameEnded` stores it, and the user sees the "you left the
  game" modal when returning to `/multiplayer`. This also prevents a stale
  board on return

Constraints:

- the blocker is only active while `activeGame !== null && gameEndResult ===
null`, so the forfeit is never sent for a finished game
- verify `useMultiplayerSocket` is mounted at app level (not inside the
  multiplayer page), otherwise the `game:ended` reply is lost when the page
  unmounts. If it is page-level, the socket would also disconnect on
  navigation; in that case emit and navigate still works because the server
  handles the forfeit first (see backend section 3)

---

### Step 3: Phase 1 — fix the stuck board (frontend only)

Goal:

- after minimise/return (or any socket drop) the user sees a clear "connection
  lost" result instead of a half-disabled board
- the socket reconnects promptly when the app becomes visible again

Files:

- src/store/slices/multiplayerSlice.ts (update)
- src/hooks/useMultiplayerSocket.ts (update)

Details:

- in the `setSocketDisconnected` reducer: if `state.activeGame !== null` and
  `state.gameEndResult === null`, set
  `state.gameEndResult = { gameId: activeGame.gameId, reason: 'connection_lost', winnerId: state.opponent?.id, gameState: activeGame }`
  (keep the existing `socketConnected = false` and `onlineUsers = []`)
- no change needed in `Multiplayer.tsx`: while `socketConnected` is false the
  page shows `Fallback`, once the socket reconnects the existing
  `gameEndResult` check renders `MultiplayerGameEndModal`
- "Back to lobby" already calls `clearGameEnd()`, which resets `activeGame`
- reconnect on return: in `useMultiplayerSocket` add a
  `visibilitychange` listener (this is a real `useEffect` use, DOM API
  subscription). When `document.visibilityState === 'visible'` and
  `isAuthenticated` and `!multiplayerSocket.connected`, call
  `connectMultiplayerSocket()`. Remove the listener in the cleanup. Mobile
  browsers throttle the built-in socket.io reconnect timers while hidden, this
  makes the reconnect immediate
- logout path is unaffected: `resetMultiplayerState` runs right after the
  disconnect and clears everything

Constraints:

- a short network blip during a game also ends the game on the client. This
  is the same as the server behaviour today (disconnect = abandoned), so the
  two sides stay consistent
- do not add timers or extra state, the reducer change is enough
- `connectMultiplayerSocket` already guards on `multiplayerSocket.active`, do
  not duplicate the guard

---

### Step 4: Phase 2 — resume with `game:sync` (after backend part B)

Goal:

- a returning player resumes the same game if they came back within the
  grace period, otherwise sees the final result
- the opponent sees that the other player is away

Files:

- src/features/multiplayer/types.ts (update)
- src/features/multiplayer/socket/multiplayerSocket.ts (update)
- src/hooks/useMultiplayerSocket.ts (update)
- src/store/slices/multiplayerSlice.ts (update)
- src/features/multiplayer/components/MultiplayerGameBoard.tsx (update)
- src/i18n/\*.json (update)

Details:

- remove the Phase 1 logic from `setSocketDisconnected` (the game is no longer
  ended on disconnect)
- add `emitGameSync(gameId)` → `game:sync` with `{ gameId }`
- in `handleConnect`, if there is an active game and no end result, call
  `emitGameSync`. `handleConnect` runs outside React render, so read the
  state through `store.getState()` (import the store the same way other
  non-component code does) or pass a ref; do not add the game to the effect
  dependencies (that would resubscribe all listeners on every turn)
- no new handlers are needed for the sync reply: `game:state-updated` and
  `game:ended` are already handled. The in-progress turn is not restored; the
  board resets to a fresh turn state when `updateGameState` arrives. Check that
  `useMultiplayerTurn` resets dice/roll count on a state update for the same
  turn (it is client-local state and may be stale after resume)
- new server event `game:opponent-status`
  `{ gameId, status: 'away' | 'returned', graceEndsAt?: string }`:
  - add `GameOpponentStatusPayload` type
  - add `opponentAway: boolean` to the multiplayer slice, with
    `setOpponentAway(boolean)`, cleared in `clearGameEnd`, `clearActiveGame`
    and `resetMultiplayerState`
  - show a short notice on the board while `opponentAway` is true
    ("Opponent lost connection, waiting for them to return"), plain text, no
    countdown in V1
- while the socket is disconnected the page still shows `Fallback`, no change

Constraints:

- do not start this step until the backend implements part B, otherwise
  `game:sync` goes unanswered and the board would be stuck again (the backend
  would have to be at least answering `game:error`)
- keep `connection_lost` handling in the end modal, the server uses it for
  players who return after the grace period

---

## Key decisions

- **Forfeit is separate from the stuck board.** Forfeit is an intentional
  action; minimising is an accidental connection loss. Both end up in the same
  end modal but have different reasons.
- **Phase 1 first.** It is a few lines, needs no backend, and removes the
  worst symptom (the stuck board) immediately.
- **Game state is already stored between turns** on the backend (MongoDB game
  document, saved on every turn). What is missing for real resume is the grace
  period and the `game:sync` rejoin, not more storage. The current dice/roll of
  an unfinished turn are client-only and are not restored.

## Potential pitfalls

- Stale `activeGame` in Redux is the root cause of the stuck board: any new
  path that ends a game on the server must also produce a `game:ended` (or the
  client-side equivalent) so the client clears it
- Phase 1 ends the game on any disconnect, including a flaky network; this is
  intentional until Phase 2
- Forfeit emitted right before navigation: if the socket is closed immediately
  after, the event can be lost; the server falls back to the disconnect flow
- Re-roll exploit in Phase 2 (minimise to get fresh dice) is accepted in V1
- RTL (he) text for the new messages should be checked visually by the human
  developer

## Checklist

- [ ] Step 1: types, `emitForfeit`, modal branches, translations (en, uk, de, he)
- [ ] Step 2: `onConfirm` in `NavigationWarningModal`, forfeit on OK
- [ ] Step 3: `setSocketDisconnected` ends the game, `visibilitychange` reconnect
- [ ] Update `docs/multiplayer-v1-spec.md`: event list, `GameEndReason`, disconnect rules, "Forfeit rules"
- [ ] Step 4 (after backend part B): `game:sync` on connect, `game:opponent-status` notice
