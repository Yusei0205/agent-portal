// The test stand-in renderer, answering `check` as a renderer that lacks the Cinetic Python packages: AI director scenes
// still render, Cinetic films cannot load their packages.
if (process.argv[2] === 'check') {
  console.log(JSON.stringify({ ok: true, gpu: 'Fake GPU', freeform: true, cinetic: false, cineticError: "ModuleNotFoundError: No module named 'skia'" }));
} else {
  await import('../fixtures/fake-video-renderer.mjs');
}
