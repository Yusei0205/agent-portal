import { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api.js';
import { renderMotion } from '../lib/video-render.js';
import '../styles/video-studio.css';

export function VideoStudio({projectId}) {
  const [mode,setMode] = useState('local');
  const [portrait,setPortrait] = useState(false);
  const [theme,setTheme] = useState('night');
  const [seconds,setSeconds] = useState(4);
  const [scenes,setScenes] = useState([{title:'From idea to launch'},{title:'Review the changes'},{title:'Ship with confidence'}]);
  const [prompt,setPrompt] = useState('');
  const [access,setAccess] = useState(null);
  const [confirmed,setConfirmed] = useState(false);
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
  useEffect(() => {
    if (!local) api.get(endpoint).then(setAccess).catch(e=>setAccess({error:e.message}));
  },[local,endpoint]);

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
      let blob;
      if (local) {
        blob = await renderMotion({ scenes, theme, portrait, seconds, canvas:canvas.current, signal:job.signal, onProgress:setProgress });
      } else {
        const {data} = await api.post(endpoint,{prompt,portrait,confirmCharge:confirmed});
        blob = new Blob([Uint8Array.from(atob(data),c=>c.charCodeAt(0))],{type:'video/mp4'});
      }
      if (!job.signal.aborted) setVideo({url:URL.createObjectURL(blob),ext:blob.type === 'video/mp4' ? 'mp4' : 'webm'});
    } catch (e) {
      if (!job.signal.aborted) setError(e.message);
    } finally { setBusy(false); setConfirmed(false); }
  }
  const ready = local ? scenes.every(s=>s.title.trim()) : access?.configured && confirmed && prompt.trim();
  return <section className="video-studio" aria-label="Video studio">
    <fieldset disabled={busy} onChange={()=>{ setVideo(null); setError(''); }}>
      <div className="video-controls">
        {['local','ai'].map(value=><button type="button" key={value} className={'btn'+(value===mode?' btn-primary':'')}
          aria-pressed={value===mode} onClick={()=>{setMode(value);setError('');setVideo(null);setConfirmed(false);}}>
          {value==='local'?'Motion graphics':'AI footage'}
        </button>)}
      </div>
      <div className="video-controls">
        <label>Format<select value={portrait?'portrait':'wide'} onChange={e=>{setPortrait(e.target.value==='portrait');setConfirmed(false);}}>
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
      {local ? <>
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
      </> : <>
        <label>Describe your shot<textarea rows={6} value={prompt} maxLength={4000} placeholder="Subject, action, camera movement, lighting and sound" onChange={e=>{setPrompt(e.target.value);setConfirmed(false);}}/></label>
        {access?.configured ? <label className="choice"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>
          Send this prompt to Google Gemini Omni and allow one billable generation.</label>
          : <p role="status">{access?.error || (access ? 'Set PORTAL_VIDEO_GEMINI_KEY on the server and restart the portal to enable Gemini Omni.' : 'Checking provider…')}</p>}
      </>}
      <button type="button" className="btn btn-primary" disabled={!ready} onClick={generate}>{local?'Render video':'Generate AI video'}</button>
    </fieldset>
    <div className="video-monitor">
      <canvas ref={canvas} hidden={!busy || !local} />
      {busy && <p role="status">{local?'Rendering '+progress+'%':'Generating footage… Stay on this page.'}</p>}
      {busy && local && <button className="btn" onClick={()=>controller.current.abort()}>Cancel render</button>}
      {!busy && !video && <div className={'video-poster '+theme} style={{aspectRatio:portrait?'9/16':'16/9'}}>
        <small>{local?'SCENE 01':'GEMINI OMNI'}</small><strong>{local?scenes[0].title:'Text to video'}</strong>
      </div>}
      {error && <p role="alert" className="error-note">{error}</p>}
      {video && <><video src={video.url} controls playsInline aria-label="Rendered video"/>
        <a className="btn btn-primary" download={'kyuubit.'+video.ext} href={video.url}>Download {video.ext.toUpperCase()}</a>
        <small>Download before editing or leaving this tab.</small></>}
    </div>
  </section>;
}
