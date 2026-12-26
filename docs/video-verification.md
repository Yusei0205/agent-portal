# Video generation evidence

AI director: the director model plans shots (provider, model and effort are chosen per request). A Claude plan sign-in runs through
Claude Code (one turn, no tools, text only, so preview frames get local checks), never the Messages API. The portal server renders them:
ModernGL and GLSL on the GPU, numpy for geometry and the synthesized soundtrack, Pillow for captions and previews,
FFmpeg for the MP4. The Gemini "AI footage" path and the browser Three.js renderer were removed.

Checked on Windows, 13 December 2026, NVIDIA GeForce RTX 5060 Ti, Python 3.14.0, moderngl 5.13.0, numpy 2.3.5,
Pillow 13.0.0, FFmpeg 9.0.2 (imageio-ffmpeg).

## Reproduce

```
pip install -r server/video-render/requirements.txt
npm run test:file -- test/video.test.ts test/video-render.test.ts test/web-video.test.ts test/text-model-effort.test.ts test/help-content.test.ts
```

`test/video-render.test.ts` renders for real (preview PNGs, H.264 + AAC MP4, a silent MP4 without an audio track, cancelling a render).
It skips with the reason where the renderer is not installed, except in CI, which installs it (Mesa software OpenGL) and fails if it is missing.
`test/video.test.ts` and `test/web-video.test.ts` use a stand-in renderer and stubbed models, so they need no GPU.

## Observed

- Real renderer through the portal's HTTP routes (`/preview`, `/render`) with a two-shot plan (space scene with Earth, rocket and ringed planet; studio scene
  with a lathed metal vase and a torus), 6 s landscape: preview 0.96 s, render 3.3 s. Result: H.264 1280×720, 30 fps, AAC 44.1 kHz stereo, 6.00 s, 1,149,092 bytes.
- A 6 s clip decoded with volumedetect: mean volume −16.3 dB, peak −3.2 dB, so the synthesized soundtrack is audible.
- Frames extracted from the MP4 show the shaded geometry, procedural textures (clouds and continents, brushed metal, gloss), captions and film grain.

## Incomplete verification

- No real director model call was made: provider, model and effort reach `callTextModel` (tested with an override), and `output_config.effort` reaches
  the Bedrock request (tested with a stub). The Anthropic Messages API body, Codex `model_reasoning_effort` and the Kiro and Cursor paths were not exercised against live services.
- Not run on Linux or with Mesa software rendering locally. CI covers that on its first run.
- The UI was tested with stubbed endpoints in headless Chromium; it was not driven against the live portal with a real sign-in.
- The full local `npm run qa:full` was not run (low memory); CI runs the suite.

## Custom scene programs and voice-over (added after the first release)

Evidence (this Windows machine, RTX 5060 Ti, Python 3.14, piper-tts 1.9.1):

- `render.py validate` accepts a lathe/extrusion "orca" program and rejects `import`, `__class__`, f-strings, `.format`, `.tofile`, huge arrays, bad colours, runtime errors and a missing `scene` (test/video-render.test.ts).
- A two-shot advert with the real Piper voice `en_US-lessac-medium` rendered in 36 s to a 7.4 s 640x360 MP4 with H.264 and AAC (shots stretched to fit the narration; mean volume -18.6 dB, peak -0.5 dB). The voice model was downloaded once (63 MB, Hugging Face rhasspy/piper-voices).
- CI and the test suite use `PORTAL_VIDEO_FAKE_VOICE=1` (a tone as long as the words would take) because tests must not use the network.

Gaps: the program checker is a whitelist plus a time limit inside the renderer subprocess, not an operating-system sandbox, so run the renderer in a container on a shared server. The director has not yet been run against a real model to write a program (only against stubs). Piper voice quality was not listened to by the author.

## Short-prompt workflow, 14 December 2026

Working tree based on eb91ec1, built asset main-MAOP36NG.js. The examples below are local evidence in the ignored qa folder.

- In Chrome against an isolated signed-in portal project, choose AI director, landscape, 6 seconds, 1080p and Generate video. The prompt "An orca swimming peacefully with relaxing music" used real Kiro, local frame checks, ModernGL and FFmpeg. The MP4 played 180 frames in 6 seconds with audible music and surf. No narration was requested or generated. See qa/movie.log, qa/movie.json, qa/movie-frame.png and qa/movie-kyuubit.mp4 (SHA-256 FA178563FA230BC64EA4836726AC3426C8323CFA0D6ABD831670C90B465C26C5).
- Reused the scene directly through renderVideo, requested portrait 2160p with a supplied sentence and the installed Lessac voice, music and effects off. FFmpeg confirmed 2160 by 3840 H.264 at 30 fps and stereo AAC. The browser file-URL meter read zero. The extracted WAV was audible and contained the expected sentence. FFmpeg measured a -0.9 dB peak. See qa/movie-speaker.log and qa/movie-4k.mp4 (SHA-256 E56B50E8D9A8782EC7450E8D054BA887FD71D265E471DCC09AE3DECABF766E08).
- Build and typecheck passed. Test mapping had zero errors and warnings about local Python bytecode caches. With PLAYWRIGHT_CHANNEL=chrome, npm run test:file -- test/codex.test.ts test/video-footage.test.ts test/video-render.test.ts test/video.test.ts test/web-video.test.ts test/kiro-text-call.test.ts test/text-model-effort.test.ts test/help-content.test.ts reported 59 passes and one CI-only skip (qa/movie-tests.log).
- Incomplete live verification covers reference analysis, vision-based revision and the paid Wan provider. The vision response and fal.ai calls were simulated in tests. Recheck with an image-capable sign-in and a permitted billable clip before claiming live provider support. No full QA or CI result applies to this revision.

## Local Python and GLSL follow-up, 14 December 2026

Working tree on eb91ec1. Repeat the Chrome steps above with real Kiro, no footage key and the two prompts below. Inspect Scene code, play the preview to the end, then download and play the MP4. Each preview reported 1920 x 1080, six seconds, 180 frames, nonzero audio and empty narration. Both downloaded files independently reached the end in Chrome (qa/playback.log). Evidence files are local and ignored. Model output varies.

- "An orca swimming peacefully with relaxing music" produced Python motion using the articulated orca helper. See qa/cinema.json, qa/cinema.log, qa/cinema-frame.png and qa/cinema-kyuubit.mp4 (SHA-256 5A7353461E2661ED622381DD250F0DE322EC3D467D5126067610FBB14A617708). This run preceded the invalid-plan retry change.
- "A marble vase with gold trim turning slowly on a stone plinth, with relaxing music. Use Python scene code." initially returned an invalid plan. After adding validation feedback, a fresh run generated a custom lathe profile. See qa/vase.json, qa/vase.log, qa/vase-frame.png and qa/vase-kyuubit.mp4 (SHA-256 7A1ECD2B606D779FA590418E97D0C2709CC6E130E9053DDD3670D7BF14A4725A). The correction sequence itself was tested with scripted model replies.
- Final build main-HE6C4L7W.js served on port 8787 (HTTP 200). Both real generations used isolated test projects. The focused command above passed 60 tests with one CI-only skip (qa/cinema-tests.log). Typecheck passed. Mapping reported five warnings from three local Python caches and zero errors.
- The renders are stylized, with bright underwater dots and gold rings extending past the vase. No proof of photorealism, parity with a Codex reference, or live Codex account generation. No paid provider used.

## Proposed next experiment for realism

Keep the existing local renderer available. Prototype Blender Cycles on the
portal server with physically based materials, lighting and camera settings.
Use the same short orca and vase prompts above, without a separate video
generation service. Keep narration off unless the prompt requests it.

Have a vision-capable director inspect low-resolution frames from the start,
middle and end of each shot. Check anatomy, contact between objects, material
appearance, framing and motion continuity. Allow a bounded revision pass before
the full render and keep the before and after previews for comparison.

This is a proposal. Compare the rendered clips with the original Codex
reference and current ModernGL output at the same resolution and duration.
Record render time, GPU memory use, visible defects and playback evidence
before deciding whether to make Cycles the default.

## Single-prompt orca benchmark (macOS, 14 December 2026)

Run `npm run build` to package the Python worker. The current build compiles the shared CPU rasterizer in scene.cpp with Apple clang++ on macOS or c++ on Linux when available. It handles ordinary meshes, animated surface grids, material layers and compound scenes. Image plates, spacecraft and specialized planets retain their OpenGL shaders, which may be slow on the offline Apple Software Renderer. The worker still needs an OpenGL context. The development server can load the native library after a full build. Set PORTAL_VIDEO_OFFLINE_GL=0 to prevent offline context fallback.

For the bundled worker, run:

```sh
python3 dist/video-render/render.py check
PORTAL_VIDEO_RENDERER="$PWD/dist/video-render/render.py" npm run test:file -- --test-name-pattern='single swimming orca' test/video-render.test.ts
```

The live benchmark passed the prompt “can you create a 3d orca animation along with it's voice echo” to directVideo with 18 seconds, landscape and no images. An isolated test adapter used a signed-in local Codex app server with tools disabled. The first response exceeded the mesh budget. The second passed validation and supplied one scene and 20 audio cues. The prompt guidance was then updated to include the mesh budget. The isolated portal HTTP preview and render tests reused the accepted plan with the bundled worker. FFmpeg decoded 540 H.264 frames, 1920×1080 at 30 fps, 18.00 seconds, AAC stereo, 5,125,743 bytes. This does not verify the portal sign-in, browser UI, live automated visual critique, or other subjects.

## General scene benchmark (macOS, 14 December 2026)

Two six-second landscape prompts went through directVideo using the same isolated live Codex adapter, without reference images or custom assets.

- “A luxury wristwatch commercial” required one plan correction. The accepted scene generated a watch face, strap, dial markings, crown and moving hands.
- “A blue butterfly gently flapping its wings” passed program validation on the first attempt. The scene recalculates wing geometry as the pose changes.

Both programs use g.sheet with the same rasterizer. They received six local review frames each and were replayed through the authenticated HTTP preview route on a disposable test server. The watch was also exported through the HTTP render route. No live model critique or browser interaction was used in these two tests. No watch or butterfly assets or prompt routing were added to the application.

The shared regression test exercises an animated surface plus a separate solid, moves geometry outside the view and checks that local review flags it. Run after building with the renderer dependencies installed.

```sh
PORTAL_VIDEO_RENDERER="$PWD/dist/video-render/render.py" npm run test:file -- --test-name-pattern='waving|single swimming orca|local director renders|a moving organic' test/video-render.test.ts
```

## Cinetic films (Linux, Mesa software OpenGL, 25 December 2026)

The built portal was driven in Chromium: the Cinetic tab with the switch off, the switch on, a 15-second landscape launch film from brief to
gallery, a hand edit with an error, a reload, and delete. The model was a stand-in that answered in order with a script using a forbidden
import, a film with a slow passage and a corrected film. The first was refused, the second was returned with a pacing note and the third was
rendered. FFmpeg decoded 900 H.264 frames, 1920×1080 at 60 fps, 15.00 seconds, AAC stereo, -16.6 LUFS, 1,503,681 bytes. Generate video to
finished film took 17 seconds on 4 cores.

Checked directly against the worker: a portrait film with an uploaded PNG and narration, with a tone in place of the voice; a script about
twice too slow; narration that does not fit or is not a plain list; a missing image; a title too wide; an error only late in the film; and
Chinese and Japanese titles with `fonts-noto-cjk`.

This does not verify what a live model writes, the real Piper voice in a film, or the Docker image.
