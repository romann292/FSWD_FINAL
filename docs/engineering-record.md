# Engineering record

## Definition of done

A story is done when its code is merged, `npm run check` and all three test suites pass, another person has reviewed it, and it is running in an identified release whose `/health` names that release.

## Changes with a repeatable check

`node scripts/baseline.cjs FOLDER` runs the same minimal inputs on any build. Results for the original starter and this release are in `evidence/baseline-starter.json` and `evidence/baseline-release.json`. To repeat on the original:

    git clone Umbra.bundle old && cd old && git checkout starter
    npm ci && npm run build

Then, from this release: `node scripts/baseline.cjs ../old`.

## Tolerances

Independent scores and posteriors must agree within 1e-9 to 1e-12, because both calculations use 64-bit floating point in a different order. Discrete decisions (chosen stations, verdicts, plan counts, contacts) must agree exactly.

## Isolated function and deployed system

`science.test.cjs` calls the custody rule directly. `service.test.cjs` sends the same kind of decision through nginx, authentication, validation, a transaction and the journal on two processes. Only the second can detect a race or a stale cache.

## Incident report: lost replica

- Symptom: one 502 response at the edge in the interrupted run.
- Evidence: `evidence/load-interrupted.json` (row with node `edge`) and `evidence/drill.json`.
- Cause: the west process was killed at operation 300 by the drill.
- Outcome: the client repeated the same key; the journal holds every issued key once.
- Corrective decision: nginx does not repeat POST requests; the client does, with its stored key.
- Recovery check: `npm run drill`.

## Assistance from AI

| Output considered | Evidence used to check it | Decision |
| --- | --- | --- |
| Clock offset must be subtracted | Paper's definition; Meridian Gul revision 2 matches H4 exactly | Accepted |
| One threshold per weather zone | Independent interval integration on 40 seeded campaigns | Accepted |
| Versioned cache keys | Reads through both replicas after a commit | Accepted |
| First load generator | Every GET failed because it carried a body | Corrected, then rerun |
| Duration returned with contacts | An original starter test failed | Moved to a separate function |
