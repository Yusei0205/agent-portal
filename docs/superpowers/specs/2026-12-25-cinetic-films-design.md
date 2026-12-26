# Cinetic films in Video Studio

Approved in conversation on 25 December 2026. Source: [Cinetic v3](https://github.com/Leonxlnx/cinetic) (MIT).

**Why.** Type a brief in the portal and get a polished launch, feature, update or explainer film, not only 3D scenes.

**What.** A third mode, Cinetic, beside AI director and Motion graphics. The chosen model follows a condensed Cinetic guide and writes
one Python script; the portal checks, previews, reviews and renders it at 1080p60 with a synthesized score or voice-over, and keeps
the MP4 with its script.

**Approaches**

- **Mode in Video Studio (chosen).** Reuses the director loop, renderer, voice and gallery. Admins only for now.
- Skill for agents in project sessions. Smaller, but no video page, and every runner image would need the rendering tools.

**Decisions**

- A film is a free-form script with `cinetic: true` on its shot, so it runs in the same subprocess, under the same limits and the same
  admin switch. The checks are not a security boundary; opening films to everyone needs real isolation first.
- Scripts get a `cinetic` object (`server/video-render/cinetic/kit.py`) instead of `cv2`, `skia` or font files, so the import list does
  not grow.
- Before acceptance a film draws 16 frames at full size: this finds mistakes in every scene and scripts too slow to finish.
- Pace: passages of 3 s or more with almost no change go back to the model twice at most, then become a note.
- At most 60 seconds, 720p or 1080p. The 25 MB limit stays.

**Left out.** The music catalogue (each recording has its own licence), the older Remotion kit and its brand logos, Cinetic's
stand-alone review pages, and the AWS Lambda portal, which has no renderer.
