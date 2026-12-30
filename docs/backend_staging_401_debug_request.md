# Staging: every protected request returns 401 after login

Message for the backend debugger agent (`C:\github\sh-backend`, branch `mult-invites-sh-49`).

## Symptoms

- Frontend: `https://staging--sharlushka.netlify.app`. Backend: `https://sh-staging-9c388a5201a5.herokuapp.com`. Different sites, so every API call is cross-site and credentialed (`credentials: 'include'`).
- Login succeeds. Then `GET /multiplayer/users/invitable` returns 401, and `POST /users/refresh` returns 401.
- Other protected requests also return 401, so it is not specific to the new routes.
- The frontend then clears the session and redirects to `/login`. This is the designed behaviour for a failed refresh.

## What I verified

- Calling staging with no cookies returns:
  - `/multiplayer/users/invitable` -> `401 {"message":"Not authorized, no token."}` (thrown by `protect` in `authMiddleware.ts`)
  - `/users/refresh` -> `401 {"message":"Refresh token missing."}`
- CORS is fine. The response has `Access-Control-Allow-Origin: https://staging--sharlushka.netlify.app` and `Access-Control-Allow-Credentials: true`, so `CLIENT_URL` on staging is correct.
- The frontend `netlify.toml` staging URLs point at the right Heroku host.
- The invite/push backend commits (`703f321`, `3aecb1e`) do not touch `authMiddleware`, `userController` cookie code, `tokenService` or CORS. The only change in `index.ts` is mounting `/push`.

So the server receives no `accessToken` or `refreshToken` cookie. Either the cookies are never stored by the browser, or the browser does not send them cross-site.

## Hypotheses, most likely first

1. **`NODE_ENV` is not `production` on the staging Heroku app.** In `userController.ts` the cookie options are `sameSite: isProd ? 'none' : 'lax'` and `secure: isProd`. On staging with `NODE_ENV` unset or `staging`, the cookies are `SameSite=Lax` and not `Secure`, so the browser does not send them on cross-site fetches. This gives 401 on every protected route and "Refresh token missing" on refresh. Fix: set `NODE_ENV=production` on staging, or derive the flag from a dedicated variable (e.g. `COOKIE_CROSS_SITE=true`) instead of `NODE_ENV`.
2. **Another login path sets legacy cookies.** `src/utils/generateToken.ts` sets `jwt` and `refreshToken` with `sameSite: 'strict'`. Confirm it is not used by the login or refresh flow.
3. **Missing `app.set('trust proxy', 1)` behind the Heroku router.** `secure` cookies can be dropped when Express thinks the request is plain HTTP. Check whether `trust proxy` is set.
4. **Browser-level third-party cookie blocking** (not a code issue). Check in a clean profile with no extensions.

## Please verify

- `heroku config -a <staging app>` for `NODE_ENV` and `CLIENT_URL`.
- The `Set-Cookie` headers returned by `POST /users/login` on staging. They need `HttpOnly; Secure; SameSite=None`.
- Whether the staging app was redeployed recently with different env vars. Staging presumably worked before.
- After the fix, log in on staging, open `/multiplayer`, and confirm that `invitable`, `incoming`, `outgoing` and `/push/subscribe` return 200.

## Frontend side

No frontend change is needed. `baseQueryWithReauth` handles 401 by trying refresh once and logging out if that fails.
