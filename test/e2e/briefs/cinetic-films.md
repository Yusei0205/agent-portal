# Cinetic films

Written by the builder for the tester. Describe behaviour, not code. No tests here.

## Who and where

A portal admin, in a project under **Library → Decks and video → Video → Cinetic** (next to AI director and Motion graphics).
The AI model writes a Python script for a short motion design film; the server checks it, renders it at 60 frames a second and
keeps the MP4 with its script. The switch that allows it is **Settings › Tools › Video renderer → Allow free-form scripts
(admins only)**. It is off on a new portal.

API: `/api/projects/:id/video` (status), `/direct`, `/direct/cancel`, `/progress`, `/preview`, `/render`, `/library`,
`/library/:vid/script`.

## Flow

1. Open Cinetic. While the switch is off, the page says so, links to the setting and Generate video stays disabled.
2. The admin allows it in Settings and comes back.
3. Choose a film type (Launch, Feature, Product update, Explainer), write a brief or pick an example, choose landscape or portrait,
   a duration of 5 to 60 seconds (20 at first) and 720p or 1080p. Optionally add pictures and notes.
4. Generate video. The page shows progress, six preview frames, what the check found, then the finished film with a download.
5. Optionally open **Edit the film script**, change it, Refresh preview, Render video. Or describe a change and Apply changes.
6. Under **Gallery** the film is listed with Play, Download, **Script** and Delete.

## Expected

- The film is an MP4 at 60 fps of the chosen length, size and shape, with sound.
- Uploaded pictures can appear in the film even when "Share images…" is not ticked.
- Script downloads the exact Python that made that film. AI director videos have no Script button.
- After a reload during or after planning, the Cinetic tab shows that film again; the AI director tab does not show it, and the
  other way round.
- A stretch of 3 seconds or more where almost nothing changes is sent back to the model, at most twice; then the film is accepted
  with a note under Behind the scenes.
- Asking for narration in the brief adds a voice-over; without it there is none.
- AI director and Motion graphics work as before.

## Ways it could go wrong

- The switch is off, or the person is a project owner but not an admin: every way to run a film script answers 403 and says where to
  allow it (`/direct`, `/direct` with a previous film to refine, `/preview`, `/render`).
- The model's script has a mistake, imports something not allowed, is too slow, or its title does not fit: the model is asked to fix
  it, up to three attempts, then the page says it could not write a working script. Nothing hangs.
- More than 60 seconds is refused with 400. An unknown film type is refused with 400.
- The edited script has an error: the page shows the line and the problem; the previous film stays in the gallery.
- Another project owner asks for the script of a film that is not theirs, or of a video in another project: 404. A project editor or
  viewer gets 403, as on every video library route: the library is for owners and admins.
- A film uses uploaded pictures and the page is reloaded: pictures are not kept, so the page asks to add them again; the script stays.
- Deleting the film removes the script too.
- The renderer lacks the Cinetic packages: the Cinetic tab says so and links to Install; AI director still works.

## Out of reach for E2E

- What a real AI model writes, and whether the film is good.
- The real Piper voice (it downloads once from the internet). `PORTAL_VIDEO_FAKE_VOICE=1` puts a tone in its place.
- The renderer needs Python with `server/video-render/requirements.txt` and OpenGL. `test/fixtures/fake-video-renderer.mjs` can stand in
  (`PORTAL_VIDEO_PYTHON`, `PORTAL_VIDEO_RENDERER`) for the page and route flows.
