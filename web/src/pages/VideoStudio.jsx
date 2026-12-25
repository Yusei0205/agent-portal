import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { api } from '../lib/api.js';
import { renderMotion } from '../lib/video-render.js';
import '../styles/video-studio.css';
import { useMayEdit } from '../lib/useProjectAccess.js';
const VideoDirector = lazy(()=>import('./VideoDirector.jsx').then(m=>({default:m.VideoDirector})));

export function VideoStudio({projectId}) {
  const canEdit = useMayEdit();
  const [mode,setMode] = useState('director');
  const [portrait,setPortrait] = useState(false);
  const [theme,setTheme] = useState('night');
  const [seconds,setSeconds] = useState(4);
  const [scenes,setScenes] = useState([{title:'From idea to launch'},{title:'Review the changes'},{title:'Ship with confidence'}]);
  const [video,setVideo] = useState(null);
  const [error,setError] = useState('');
  const [busy,setBusy] = useState(false);
  const [progress,setProgress] = useState(0);
  const canvas = useRef(null);
  const controller = useRef(null);
  const local = mode === 'local';
  const endpoint = '/api/projects/' + projectId + '/video';

  useEffect(() => () => controller.current?.abort(),[]);
  useEffect(() => () => { if (video) URL.revokeObjectURL(video.url); },[video]);
  function updateScene(index,change) {
    setScenes(list=>list.map((scene,i)=>i===index ? {...scene,...change} : scene));
  }
  function attach(index,file) {
    if (!file) return;
    if (file.size > 5*1024*1024 || !['image/jpeg','image/png','image/webp'].includes(file.type)) {
      setError('Choose a JPEG, PNG or WebP up to 5 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => updateScene(index,{ image:reader.result });
    reader.onerror = () => setError('Could not read this image.');
    reader.readAsDataURL(file);
  }
  async function generate() {
    setBusy(true); setProgress(0); setVideo(null); setError('');
    const job = controller.current = new AbortController();
    try {
      const blob = await renderMotion({ scenes, theme, portrait, seconds, canvas:canvas.current, signal:job.signal, onProgress:setProgress });
      if (!job.signal.aborted) setVideo({url:URL.createObjectURL(blob),ext:blob.type === 'video/mp4' ? 'mp4' : 'webm'});
    } catch (e) {
      if (!job.signal.aborted) setError(e.message);
    } finally { setBusy(false); }
  }
  const ready = scenes.every(s=>s.title.trim());
  return <section className="video-studio" aria-label="Video studio">
    <fieldset disabled={busy} onChange={()=>{ setVideo(null); setError(''); }}>
      <div className="video-controls">
        {['director','cinetic','local'].map(value=><button type="button" key={value} className={'btn'+(value===mode?' btn-primary':'')}
          aria-pressed={value===mode} onClick={()=>{setMode(value);setError('');setVideo(null);}}>
          {{local:'Motion graphics',cinetic:'Cinetic',director:'AI director'}[value]}
        </button>)}
      </div>
      <div className="video-controls">
        <label>Format<select value={portrait?'portrait':'wide'} onChange={e=>{setPortrait(e.target.value==='portrait');}}>
          <option value="wide">16:9 Landscape</option><option value="portrait">9:16 Portrait</option>
        </select></label>
        {local && <>
          <label>Palette<select value={theme} onChange={e=>setTheme(e.target.value)}>
            <option value="night">Midnight</option><option value="mint">Lagoon</option><option value="dawn">Sunrise</option>
          </select></label>
          <label>Scene length<select value={seconds} onChange={e=>setSeconds(Number(e.target.value))}>
            {[2,3,4,5,6].map(n=><option key={n} value={n}>{n} seconds</option>)}
          </select></label>
        </>}
      </div>
      {local && <>
        <h3>Storyboard · {scenes.length * seconds}s</h3>
        {scenes.map((scene,index)=><div className="video-scene" key={index}>
          <label>Scene {index+1}<input value={scene.title} maxLength={72} placeholder="Add a short title" onChange={e=>updateScene(index,{title:e.target.value})}/></label>
          <div className="video-controls">
            {scene.image ? <><img src={scene.image} width="72" height="42" alt="Scene background"/>
              <button type="button" className="btn btn-sm" onClick={()=>{updateScene(index,{image:null});setVideo(null);}}>Clear image</button></> :
              <label className="btn btn-sm video-file">Add image<input type="file" accept="image/jpeg,image/png,image/webp" onChange={e=>{attach(index,e.target.files[0]);e.target.value='';}}/></label>}
            <button type="button" className="btn btn-sm" disabled={scenes.length===1}
              onClick={()=>{setScenes(scenes.filter((_,i)=>i!==index));setVideo(null);}}>Remove scene</button>
          </div>
        </div>)}
        <button type="button" className="btn" disabled={scenes.length>=6} onClick={()=>{setScenes([...scenes,{title:''}]);setVideo(null);}}>+ Add scene</button>
        <small>Silent HD video. Images stay in your browser. Keep this tab visible while recording.</small>
      {canEdit && (
        <button type="button" className="btn btn-primary" disabled={!ready} onClick={generate}>Render video</button>
      )}
      </>}
    </fieldset>
    {!local ? <Suspense fallback={<p role="status">Loading video studio…</p>}>
      <VideoDirector key={mode} cinetic={mode==='cinetic'} endpoint={endpoint} portrait={portrait} setPortrait={setPortrait} busy={busy} setBusy={setBusy} controller={controller}/>
    </Suspense> : <div className="video-monitor">
      <canvas ref={canvas} hidden={!busy} />
      {busy && <p role="status">Rendering {progress}%</p>}
      {busy && <button className="btn" onClick={()=>controller.current.abort()}>Cancel render</button>}
      {!busy && !video && <div className={'video-poster '+theme} style={{aspectRatio:portrait?'9/16':'16/9'}}>
        <small>SCENE 01</small><strong>{scenes[0].title}</strong>
      </div>}
      {error && <p role="alert" className="error-note">{error}</p>}
      {video && <><video src={video.url} controls playsInline aria-label="Rendered video"/>
        <a className="btn btn-primary" download={'kyuubit.'+video.ext} href={video.url}>Download {video.ext.toUpperCase()}</a>
        <small>Download before editing or leaving this tab.</small></>}
    </div>}
  </section>;
}
