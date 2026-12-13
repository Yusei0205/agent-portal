# Video generation evidence

Tested on Windows on 13 December 2026 using the working tree based on `480c39b`.
The fast-forward pull from `origin/main_v3` reported already up to date. Other local work was present.
The local portal at port 8787 served the Video UI, allowed same-origin and blob media, and returned HTTP 401 for an unauthenticated request to the video endpoint.

## Reproduce

Run `npm run build`, `npm run typecheck` and `npm run test:map:check`. The build and typecheck passed. The map reported zero errors and 64 warnings. In PowerShell, run

```powershell
$env:PLAYWRIGHT_CHANNEL='chrome'
npm.cmd run test:file -- test/web-video.test.ts test/video.test.ts test/help-content.test.ts test/portal-tools-guidance.test.ts test/output-files.test.ts
```

All 57 tests passed. See `qa/video-regression.log`. The browser test encodes and plays a portrait clip. Provider tests use simulated REST responses.

## Local evidence

- The real local renderer generated `qa/video-proof/motion-1797097698416.mp4` (4,671,419 bytes). Chrome decoded 1920 × 1080, 8.775 seconds. See `qa/video-proof-decode.log` and frames in `qa/video-proof/`.
- The compiled Create page on an isolated portal instance rendered and downloaded `qa/video-proof/portrait-kyuubit.mp4` (1,458,690 bytes). Chrome reported 1080 × 1920, 3.9685 seconds. See `qa/video-proof/create.png`.
- The same instance disabled paid generation without a key. A test engine supplied a storyboard and the real session runner and output API returned `motion-1797098818243.mp4` (778,193 bytes). See `qa/video-ui-check.log`. The sample files and logs are local QA artifacts.

## Incomplete verification

No live Gemini generation or billing was tested. A provider key and authorization for a paid test are required. Verify a real returned MP4 before claiming support in the connected environment. A real Codex turn choosing and writing the storyboard remains unverified. AgentCore rendering is outside this local path. Full repository QA was not run for this change.
