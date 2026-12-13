// Self-contained so the session renderer and the browser use exactly the same frames.
export async function renderMotion({ scenes, portrait, theme, seconds, canvas, signal, onProgress }) {
  const surface = canvas || document.createElement('canvas');
  const w = surface.width = portrait ? 1080 : 1920;
  const h = surface.height = portrait ? 1920 : 1080;
  const ctx = surface.getContext('2d', { alpha: false });
  const mimeType = ['video/mp4;codecs=avc1.420028', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8']
    .find(type => window.MediaRecorder?.isTypeSupported(type));
  if (!mimeType || !surface.captureStream) throw new Error('This browser cannot encode video. Use a recent Chrome or Edge browser.');
  const images = await Promise.all(scenes.map(async scene => {
    if (!scene.image) return null;
    if (!/^data:image\/(png|jpeg|webp);base64,/.test(scene.image)) throw new Error('Choose a PNG, JPEG or WebP image.');
    const image = new Image();
    image.src = scene.image;
    await image.decode();
    return image;
  }));
  const [ink, accent, glow] = theme === 'dawn' ? ['#230f29','#ffcc85','#e64a67']
    : theme === 'mint' ? ['#021d25','#93ffba','#059c9e'] : ['#090a28','#9bdeff','#7051fa'];
  const tau = 2 * Math.PI;
  function frame(time) {
    const index = Math.min(scenes.length - 1, Math.floor(time / seconds));
    const t = time / seconds - index;
    const scene = scenes[index];
    const image = images[index];
    ctx.fillStyle = ink;
    ctx.fillRect(0,0,w,h);
    const x = w * (portrait ? .53 : .77) + 50 * Math.sin(time * .6);
    const y = h * (portrait ? .28 : .5) + 42 * Math.cos(time * .7);
    ctx.save();
    ctx.globalAlpha = Math.min(1, (1 - t) * 10, .15 + t * 9);
    if (image) {
      const scale = Math.max(w / image.width, h / image.height) * (1 + .10 * t);
      const iw = image.width * scale, ih = image.height * scale;
      ctx.drawImage(image,(w-iw)/2,(h-ih)/2,iw,ih);
      const wash = ctx.createLinearGradient(0,h,portrait ? 0 : w,portrait ? 0 : h);
      wash.addColorStop(0, ink); wash.addColorStop(.7, ink+'65'); wash.addColorStop(1, ink+'12');
      ctx.fillStyle = wash; ctx.fillRect(0,0,w,h);
    } else {
      const haze = ctx.createRadialGradient(x,y,25,x,y,950);
      haze.addColorStop(0,glow); haze.addColorStop(1,ink);
      ctx.fillStyle = haze; ctx.fillRect(0,0,w,h);
      ctx.save();
      ctx.translate(x,y);
      for (let i=0; i<42; i++) {
        const a = i/42;
        ctx.beginPath();
        ctx.ellipse(0,0,385 + 104 * a,130 + a * 240, time * .21 + a * (1.7 + .48 * Math.sin(time)),0,tau);
        ctx.strokeStyle = accent + '69'; ctx.lineWidth = 2; ctx.stroke();
        const phase = time * .76 + a * 3;
        ctx.fillStyle = accent;
        ctx.beginPath(); ctx.arc(Math.cos(phase) * 433, Math.sin(phase) * 433, 1 + a * a * 5,0,tau); ctx.fill();
      }
      ctx.restore();
    }
    const left = Math.round(w * .078);
    const width = portrait ? w - left*2 : w * .55;
    ctx.translate(left, (portrait ? .62 : .49) * h + 64 * (1 - Math.min(1,t*4))**3);
    ctx.fillStyle = accent;
    ctx.fillRect(0,-165,96,7);
    ctx.font = 'bold 30px sans-serif';
    ctx.fillText(String(index + 1).padStart(2,'0') + '   /   ' + String(scenes.length).padStart(2,'0'), 122,-152);
    ctx.fillStyle = '#ffffff';
    let size = 112;
    let lines;
    do {
      ctx.font = 'bold ' + size + 'px sans-serif';
      lines = [''];
      for (const word of scene.title.trim().split(/\s+/)) {
        const next = (lines.at(-1) + ' ' + word).trim();
        if (ctx.measureText(next).width > width && lines.at(-1)) lines.push(word);
        else lines[lines.length-1] = next;
      }
      size -= 4;
    } while ((lines.length > 3 || lines.some(line => ctx.measureText(line).width > width)) && size >= 40);
    lines.forEach((line,i) => ctx.fillText(line,0,-10 + i * (size + 14),width));
    ctx.restore();
    ctx.fillStyle = accent;
    ctx.fillRect(0,h-8,w * time / (seconds * scenes.length),8);
  }
  const stream = surface.captureStream(30);
  const parts = [];
  try {
    const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 6000000 });
    await new Promise((resolve,reject) => {
      let timer;
      const start = performance.now();
      const stop = () => {
        clearTimeout(timer);
        if (recorder.state !== 'inactive') recorder.stop();
      };
      recorder.ondataavailable = e => { if (e.data.size) parts.push(e.data); };
      recorder.onerror = e => { clearTimeout(timer); reject(e.error); };
      recorder.onstop = () => { signal?.removeEventListener('abort',stop); resolve(); };
      signal?.throwIfAborted();
      recorder.start();
      signal?.addEventListener('abort',stop,{once:true});
      function tick() {
        const elapsed = (performance.now()-start)/1000;
        const fraction = elapsed / (seconds * scenes.length);
        if (fraction >= 1) return stop();
        frame(elapsed);
        onProgress?.(Math.floor(fraction*100));
        timer = setTimeout(tick,1000/30);
      }
      tick();
    });
    signal?.throwIfAborted();
    if (!parts.length) throw new Error('The encoder produced an empty video.');
    return new Blob(parts,{type:mimeType.split(';')[0]});
  } finally {
    stream.getTracks().forEach(track => track.stop());
  }
}
