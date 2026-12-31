# Release record

| Item | Value |
| --- | --- |
| Source | tag v2.0.0 in Umbra.bundle; baseline tag starter |
| Tests | 32 unit, 13 integration, 5 browser, all passing |
| Load and incident | evidence/drill.json |
| Alert | evidence/operations.json |
| Repository | https://github.com/romann292/FSWD_FINAL |
| Workflow run | https://github.com/romann292/FSWD_FINAL/actions/runs/52935457484 : tests, Compose launch, rehearsal, load run and container scan passed; publishing the image was denied by the registry |
| Load run on Compose | 1,000 operations, 0 unexpected failures, 500 requests per replica |
| Failed checks and fixes | First run: port 9090 already in use. Second run: container scan found a critical, fixable vulnerability; system packages patched and unused npm removed |
| Image digest | See the latest workflow run; not produced in the run above |
| Staging and examination deployment | Not performed |
| Rollback demonstration | Not performed; procedure in ops/release.sh |
