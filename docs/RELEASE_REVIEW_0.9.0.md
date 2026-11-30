# Brewlab 0.9.0 release review

This records the release-candidate checks for the household, sign-in, brew advice, freshness and
grind-adjustment overhaul. The earlier three-audit roadmap was deleted and could not be recovered
from the checkout or its Git history; the original findings therefore cannot be reconciled
item by item. This document records the checks and findings that can be verified now.

## Code and security

- Reviewed the candidate changes against 0.8.1, with particular attention to authentication,
  directory identity linking, reset links, authorization, shared data and upgrade behavior.
- Fixed unauthenticated writes reaching the public account-read path. Added a regression test.
- Fixed races when two requests enable sign-in, or the household changes while sign-in is being
  disabled. Added concurrency regression tests.
- Counted in-flight password checks toward the sign-in limit, so parallel attempts cannot bypass
  it. Added a parallel-attempt regression test.
- Updated Vite to 6.4.6, a Node-20-compatible release with a patched esbuild dependency. Both the
  complete and production-only `npm audit` reported no vulnerabilities at review time.
- Updated the separate browser-test harness to Playwright 1.55.1 to address the browser-download
  certificate-verification advisory; its temporary lockfile audit also passed.
- The tracked-file privacy test passed. Candidate commit messages and patches were scanned for the
  repository's known private terms and common credential patterns; no matches were found. These
  scans are limited to the terms and patterns they recognize and do not prove the absence of all
  private information or secrets.

## Upgrade and release checks

- `npm run typecheck`, build, catalog validation, and the unit/integration suite passed.
- The 0.8.1 upgrade rehearsal retained the demo rows, links, settings, photo and household owner;
  the pre-upgrade backup remained readable; export/restore and rollback passed.
- Clean-install onboarding passed 200/200 before the browser-test dependency update. A later run
  with Playwright 1.55.1 passed 197/200; three taste-preference/research checks failed and need
  investigation. The storage browser test covered freeze, thaw, history corrections, invalid
  dates and a bag without a roast date.
- The private seeded checklist passed 19/19 required and 12/12 additional items in a disposable
  container after adapting a temporary copy for current navigation and UI timing, setting its
  expected time zone, and replacing a rate-limited external page with a local non-product fixture.
  The original private checklist was not changed and needs those updates for repeatable runs.
- Release screenshots were regenerated from fictional demo data.
- The automated accessibility audit passed on phone and desktop in both themes, including the
  stash and storage dialogs. Automated checks do not replace a screen-reader or real-device review.
- The full responsive matrix passed on phone and foldable screens in both orientations, desktop,
  and a live fold/rotate sequence. The matrix was rerun after updating the browser-test harness;
  its results are recorded in the release handoff.
- The optional Docker WebKit run was not completed: pulling its browser image exhausted available
  disk space. The responsive and accessibility results above are from Chromium.

## Remaining decisions before publication

- The grind converter maps positions within method-specific grinder ranges. Changing the method
  can therefore change the result for the same source setting, and its displayed micron estimate
  is derived from the selected method rather than a measurement. Review the presentation and
  intended behavior before treating those values as physical grind-size conversions.
- Investigate the three failing taste-preference/research onboarding checks with the current
  browser-test dependency before publication.
- Review and approve the final candidate on Gitea and its public diff and history before pushing
  any branch to GitHub.
- Decide when to merge to GitHub `main`: that push triggers the workflow that publishes the
  `latest` container image, independently of the version tag. The `v0.9.0` tag triggers the
  GitHub Release and versioned image.
- The deleted prior roadmap and its original audit evidence are unavailable. Do not treat this
  review or the automated checks as proof that every historical finding was addressed.
