# Video generation evidence

AI director: the director model plans shots (provider, model and effort are chosen per request). The portal server renders them:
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
