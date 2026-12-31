# Operations guide

## Clean launch

    npm ci && npm run build && npm test && npm start     # laptop, port 3000
    node scripts/setup.cjs                               # network profile
    docker compose up -d --build --wait                  # port 8080

`GET /health` and the `X-Release` header name the release. Every publication records release, catalogue and model identifiers.

## Changing the catalogue

Replace `data/sky.json` before the service starts (rebuild the image under Compose), then open an unused campaign name. An invalid file stops the service with a plain reason. Existing campaigns keep the catalogue bound at their first decision.

## Interfaces added to the starter

| Interface | Purpose |
| --- | --- |
| `GET api/sky?campaign=` | Catalogue and forecasts bound to a campaign |
| `GET api/search`, `score`, `compare` with `campaign=` | Use that campaign's bound catalogue |
| `model=constant` or `model=current` | Preview with another forecast; nothing is saved |
| `GET api/compare?sites=` | Score a named plan beside the policies |
| `GET api/archive?station=` or `?zone=` | Forecast evaluation |
| `GET api/night/:id/export?at=` | Portable publication |

Errors have the form `{statusCode, message, request}`. A repeated command returns `X-Replayed: true`. Codes: 400 malformed, 401 not signed in, 403 role, 409 conflict, 503 database unavailable or campaign busy.

## Following one decision

1. In the browser network panel copy `X-Request-Id` and `X-Node` from the POST response.
2. Find that identifier in the log of the named replica. It shows actor, campaign, action, key and version, and never a password or token.
3. `SELECT version, actor, key, request FROM decision WHERE request = '...'`.

## Browser state after a refresh

Kept: sign-in for this tab, unsaved selection, typed readings and an unconfirmed command. Fetched again: campaign, catalogue, history and review. Previews are discarded. A link such as `/#/c/meridian/evidence?at=4` returns to that decision after signing in.

## The archivist's question

For decision n, the opening catalogue with frozen forecasts and journal entries 1 to n are sufficient; later measurements are not needed. `GET api/night/NAME/export?at=n` gives exactly that, and each entry carries its operator, catalogue and model. To resume after a restart only the campaign and decision tables are needed. Plans, scores, posteriors, verdicts and cached views can be regenerated.

## Redis unavailable

Reads and decisions continue. Each read loads the stored view from PostgreSQL, so database load rises by one indexed lookup per read. The `bypass` cache result counts them.
