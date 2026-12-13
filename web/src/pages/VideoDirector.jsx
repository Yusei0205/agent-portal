import {useEffect,useMemo,useRef,useState} from 'react';
import {api} from '../lib/api.js';

const examples=[
  ['Product launch','Create a three-shot product reveal. Use my first image as the hero shot, highlight the benefits from the brief, then end with a short call to action. Slow camera push and ambient music.'],
  ['Space flight','A silver rocket with red fins and a blue window rising past a ringed planet and stars. Deep navy sky, violet horizon, orbit camera. No captions.'],
  ['Perfume reveal','Luxury perfume bottle turning slowly on a dark studio set, warm rim light, brushed gold cap, slow push in, ambient music.'],
];
const EFFORTS=[['','Model default'],['low','Low'],['medium','Medium'],['high','High'],['xhigh','Extra high'],['max','Max']];
const ENGINE_LABEL={'claude-code':'Claude','kiro':'Kiro','cursor':'Cursor',codex:'Codex'};
// Effort reaches the model for Codex and for Claude on the Anthropic API or Amazon Bedrock. Kiro and Cursor have no setting for it.
const NO_EFFORT=new Set(['kiro','cursor']);

async function readMaterial(file) {
  if(file.name.length>160) throw new Error('Use a shorter filename.');
  if(/\.(txt|md|csv)$/i.test(file.name)){
    if(file.size>48000) throw new Error('Use a shorter text brief.');
    const text=await file.text();
    if(!text.trim() || text.includes('\0')) throw new Error('Choose a non-empty UTF-8 text file.');
    return {name:file.name,text};
  }
  if(!['image/png','image/jpeg','image/webp'].includes(file.type)||file.size>3*1024*1024) throw new Error('Choose a PNG, JPEG or WebP up to 3 MB.');
  const url=await new Promise((resolve,reject)=>{
    const reader=new FileReader();
    reader.onload=()=>resolve(reader.result);
    reader.onerror=()=>reject(new Error('Could not read '+file.name));
    reader.readAsDataURL(file);
  });
  return {name:file.name,url,type:file.type};
}

const notesFor=files=>files.filter(f=>f.text).map(f=>f.name+'\n'+f.text).join('\n\n');

/** Sign-ins the director can use: the portal's own provider, each personal credential, and a connected Codex account. */
function providerChoices(summary) {
  const out=[{value:'auto',label:'Automatic (portal or personal default)',engine:null,credentialId:null}];
  for(const entry of summary){
    if(entry.engine==='codex'){
      if(entry.configured) out.push({value:'codex',label:'Codex · my ChatGPT account',engine:'codex',credentialId:'codex-account'});
      continue;
    }
    for(const c of entry.credentials||[]) if(!c.virtual)
      out.push({value:'cred:'+c.id,label:(ENGINE_LABEL[entry.engine]||entry.engine)+' · '+c.name,engine:entry.engine,credentialId:c.id});
  }
  return out;
}

export function VideoDirector({endpoint,portrait,busy,setBusy,controller}) {
  const [prompt,setPrompt]=useState('');
  const [files,setFiles]=useState([]);
  const [reading,setReading]=useState(false);
  const [seconds,setSeconds]=useState(10);
  const [plan,setPlan]=useState(null);
  const [frames,setFrames]=useState([]);
  const [video,setVideo]=useState(null);
  const [error,setError]=useState('');
  const [step,setStep]=useState('');
  const [progress,setProgress]=useState(0);
  const [renderer,setRenderer]=useState(null);
  const [summary,setSummary]=useState([]);
  const [provider,setProvider]=useState('auto');
  const [models,setModels]=useState([]);
  const [model,setModel]=useState('');
  const [effort,setEffort]=useState('');
  const [visuals,setVisuals]=useState('');
  const [paid,setPaid]=useState(false);
  const images=files.filter(f=>f.url);
  const choices=useMemo(()=>providerChoices(summary),[summary]);
  const footageReady=Boolean(renderer?.footage?.configured);
  const mode=visuals||(footageReady?'footage':'scene');
  const footage=mode==='footage';
  const clips=Math.max(1,Math.min(6,Math.round(seconds/5)));
  const choice=choices.find(c=>c.value===provider)||choices[0];
  const [log,setLog]=useState([]);

  function reset(){setVideo(null);setPlan(null);setFrames([]);setError('');setPaid(false);}
  useEffect(()=>{reset();},[portrait]);
  useEffect(()=>{
    api.get(endpoint).then(setRenderer).catch(e=>setRenderer({ok:false,error:e.message}));
    api.get('/api/credentials/summary').then(r=>setSummary(r.summary||[])).catch(()=>{});
  },[endpoint]);
  useEffect(()=>()=>{if(video) URL.revokeObjectURL(video.url);},[video]);
  // The server keeps a log of what it is doing; show it while a step runs and once more when it ends.
  useEffect(()=>{
    const read=()=>api.get(endpoint+'/progress').then(r=>{setProgress(Math.round(r.progress*100));setLog(r.log||[]);}).catch(()=>{});
    if(!busy){read();return;}
    read();
    const timer=setInterval(read,800);
    return ()=>clearInterval(timer);
  },[busy,endpoint]);
  useEffect(()=>{
    setModel('');setModels([]);
    if(!choice?.engine) return;
    let stale=false;
    const q=choice.credentialId&&choice.engine!=='codex'?'?credentialId='+encodeURIComponent(choice.credentialId):'';
    api.get('/api/engines/'+encodeURIComponent(choice.engine)+'/models'+q)
      .then(r=>{if(!stale)setModels(r.models||[]);}).catch(()=>{});
    return ()=>{stale=true;};
  },[choice?.value,choice?.engine,choice?.credentialId]);

  async function addFiles(input){
    const batch=Array.from(input.files);input.value='';
    if(!batch.length) return;
    setReading(true);setError('');
    try {
      if(files.length+batch.length>6) throw new Error('Choose up to six materials.');
      const next=[...files,...await Promise.all(batch.map(readMaterial))];
      if(notesFor(next).length>12000 || next.reduce((sum,f)=>sum+(f.url?.split(',')[1].length||0),0)>4194304)
        throw new Error('Use up to 3 MB of images combined and 12,000 characters of notes including filenames.');
      reset();setFiles(next);
    } catch(e){setError(e.message);} finally {setReading(false);}
  }

  const renderBody=(current)=>({plan:current,portrait,seconds,images:images.map(f=>({mime_type:f.type,data:f.url.split(',')[1]}))});

  async function preview(current,job){
    setStep('Rendering preview frames on the GPU…');
    const {frames:list}=await api.post(endpoint+'/preview',renderBody(current),job.signal);
    if(!job.signal.aborted) setFrames(list);
  }

  async function generate() {
    const job=controller.current=new AbortController();
    reset();setBusy(true);
    try {
      setStep('The director is planning your scenes…');
      const result=await api.post(endpoint+'/plan',{
        prompt:prompt.trim(),portrait,seconds,notes:notesFor(files),images:images.map(f=>f.name),
        credentialId:choice.credentialId,model:model||null,effort:!NO_EFFORT.has(choice.engine)&&effort?effort:null,visuals:mode,
      },job.signal);
      if(job.signal.aborted) return;
      setPlan(result);
      if(!footage) await preview(result,job);
    } catch(e){if(!job.signal.aborted)setError(e.message);}
    finally {setBusy(false);setStep('');}
  }

  async function refresh() {
    const job=controller.current=new AbortController();
    setBusy(true);setError('');setVideo(null);
    try { await preview(plan,job); }
    catch(e){if(!job.signal.aborted)setError(e.message);}
    finally {setBusy(false);setStep('');}
  }

  async function render() {
    const job=controller.current=new AbortController();
    setBusy(true);setError('');setVideo(null);setProgress(0);setStep('Rendering video…');
    try {
      const {data}=await api.post(endpoint+'/render',renderBody(plan),job.signal);
      if(job.signal.aborted) return;
      const blob=new Blob([Uint8Array.from(atob(data),c=>c.charCodeAt(0))],{type:'video/mp4'});
      setVideo({url:URL.createObjectURL(blob)});
    } catch(e){if(!job.signal.aborted)setError(e.message);}
    finally {setBusy(false);setStep('');}
  }

  async function makeFootage() {
    const job=controller.current=new AbortController();
    setBusy(true);setError('');setVideo(null);setProgress(0);setStep('Generating clips with the video model…');
    try {
      const {data}=await api.post(endpoint+'/footage',{plan,portrait,confirmCharge:true},job.signal);
      if(job.signal.aborted) return;
      const blob=new Blob([Uint8Array.from(atob(data),c=>c.charCodeAt(0))],{type:'video/mp4'});
      setVideo({url:URL.createObjectURL(blob)});
    } catch(e){if(!job.signal.aborted)setError(e.message);}
    finally {setBusy(false);setStep('');}
  }

  function editShot(i,change){setVideo(null);setPlan({...plan,shots:plan.shots.map((s,j)=>j===i?{...s,...change}:s)});}

  const visiblePrompt=prompt.trim();
  const unavailable=renderer&&!renderer.ok;
  return <>
    <fieldset disabled={busy||reading}>
      <label>Describe your video<textarea rows={5} maxLength={4000} value={prompt}
        placeholder="Try a short idea like a rocket passing Earth. Add details if you like…"
        onChange={e=>{reset();setPrompt(e.target.value);}}/></label>
      <div className="video-controls">{examples.map(([label,text])=>
        <button type="button" key={label} className="btn btn-sm" onClick={()=>{reset();setPrompt(text);}}>{label}</button>)}</div>
      <label className="btn video-file">Add supporting materials<input type="file" multiple accept="image/jpeg,image/png,image/webp,.txt,.md,.csv" onChange={e=>addFiles(e.target)}/></label>
      <small>Up to 6 files · JPG, PNG, WebP (3 MB total) · TXT, Markdown, CSV (12,000 characters)</small>
      {reading && <small role="status">Reading files…</small>}
      {files.map((f,i)=><div key={i} className="video-controls video-reference">
        {f.url ? <img src={f.url} alt="" width="54" height="40"/> : <small>Text</small>}
        <span>{f.url?'Image '+(images.indexOf(f)+1)+' · ':''}{f.name}</span>
        <button type="button" className="btn btn-sm" aria-label={'Remove '+f.name} onClick={()=>{reset();setFiles(files.filter(item=>item!==f));}}>Remove</button>
      </div>)}
      <div className="video-controls">
        <label>Visuals<select value={mode} onChange={e=>{reset();setVisuals(e.target.value);}}>
          <option value="footage">Realistic footage (video model)</option>
          <option value="scene">3D scene (ModernGL)</option>
        </select></label>
      </div>
      {footage&&!footageReady&&<p role="alert" className="error-note">Realistic footage needs a fal.ai API key. Set <code>PORTAL_VIDEO_FAL_KEY</code> on the server and restart the portal, or choose 3D scene.</p>}
      <div className="video-controls">
        <label>Director provider<select value={choice?.value||'auto'} onChange={e=>{reset();setProvider(e.target.value);}}>
          {choices.map(c=><option key={c.value} value={c.value}>{c.label}</option>)}
        </select></label>
        {choice?.engine && <label>Director model<select value={model} onChange={e=>{reset();setModel(e.target.value);}}>
          <option value="">Provider default</option>
          {models.map(m=><option key={m.id} value={m.id}>{m.label||m.id}</option>)}
        </select></label>}
        <label>Effort<select value={effort} disabled={NO_EFFORT.has(choice?.engine)} onChange={e=>{reset();setEffort(e.target.value);}}>
          {EFFORTS.map(([v,l])=><option key={v} value={v}>{l}</option>)}
        </select></label>
        <label>Duration<select value={seconds} onChange={e=>{reset();setSeconds(Number(e.target.value));}}>
          {[6,10,15,20,30].map(n=><option key={n} value={n}>{n} seconds</option>)}
        </select></label>
      </div>
      {NO_EFFORT.has(choice?.engine)&&<small>{ENGINE_LABEL[choice.engine]} has no effort setting; the director runs at its default.</small>}
      {!choice?.engine&&<small>Automatic uses your default sign-in. Effort applies when that is Claude (Anthropic API or Bedrock) or Codex; pick a provider to also choose the model.</small>}
      {footage
        ? <small>The director model writes a prompt for each {clips} clip. {renderer?.footage?.model||'A video model'} makes realistic 5-second clips, then FFmpeg adds captions and a synthesized soundtrack. The model receives your prompt, text and image filenames; images are not sent.</small>
        : <small>The director model plans the shots. A GPU renders them with ModernGL and GLSL, the soundtrack is synthesized, FFmpeg encodes the MP4. The model receives your prompt, text and image filenames. Images stay on this server.</small>}
      {unavailable && <p role="alert" className="error-note">The video renderer is not set up on this server{renderer.missing?.length?' (missing '+renderer.missing.join(', ')+')':''}{renderer.error?': '+renderer.error:''}. Install: <code>{renderer.install}</code></p>}
      <button type="button" className="btn btn-primary" disabled={!visiblePrompt||unavailable||!renderer||(footage&&!footageReady)}
        onClick={generate}>{plan?'Regenerate scenes':'Generate scenes'}</button>
    </fieldset>
    <div className="video-monitor">
      {!plan&&!video&&<div className="video-poster" style={{aspectRatio:portrait?'9/16':'16/9'}}>
        <small>AI DIRECTOR · {seconds}s{renderer?.gpu?' · '+renderer.gpu:''}</small>
        <strong>Start with a brief</strong>
      </div>}
      {busy&&<p role="status">{step}{step.startsWith('Rendering video')||step.startsWith('Generating clips')?' '+progress+'%':''}</p>}
      {busy&&<button type="button" className="btn" onClick={()=>controller.current.abort()}>Cancel</button>}
      {video&&<><video src={video.url} controls playsInline aria-label="Rendered video"/>
        <a className="btn btn-primary" download="kyuubit.mp4" href={video.url}>Download MP4</a>
        <small>Download before editing or leaving the tab.</small></>}
      {!video&&frames.length>0&&<div className="video-controls" aria-label="Preview frames">
        {frames.map(f=><img key={f.shot} src={'data:image/png;base64,'+f.data} alt={'Shot '+f.shot+' preview'}
          style={{width:portrait?'18%':'31%',aspectRatio:portrait?'9/16':'16/9',objectFit:'cover',borderRadius:6}}/>)}
      </div>}
      {plan&&!busy&&<>
        {plan.shots.map((shot,i)=><div className="video-controls" key={i}>
          <label>Shot {i+1}<input value={shot.caption} maxLength={100} placeholder="Optional caption" onChange={e=>editShot(i,{caption:e.target.value})}/></label>
          {footage&&<label>Video prompt<textarea rows={4} maxLength={1200} value={shot.prompt} onChange={e=>editShot(i,{prompt:e.target.value})}/></label>}
          {!footage&&images.length>0&&<label>Background<select value={shot.image} onChange={e=>editShot(i,{image:Number(e.target.value)})}>
            <option value={0}>Gradient</option>{images.map((f,j)=><option key={j} value={j+1}>{f.name}</option>)}</select></label>}
        </div>)}
        <label className="choice"><input type="checkbox" checked={plan.music} onChange={e=>{setVideo(null);setPlan({...plan,music:e.target.checked});}}/>Synthesized ambient music</label>
        {footage?<>
          <label className="choice"><input type="checkbox" checked={paid} onChange={e=>setPaid(e.target.checked)}/>I understand this sends {plan.shots.length} paid request(s) to the video provider and may take several minutes.</label>
          <div className="video-controls"><button type="button" className="btn btn-primary" disabled={!paid} onClick={makeFootage}>Generate video</button></div>
        </>:<>
        <div className="video-controls">
          <button type="button" className="btn" onClick={refresh}>Refresh preview</button>
          <button type="button" className="btn btn-primary" onClick={render}>Render video</button>
        </div>
        <small>Rendering runs on the server and takes a few seconds per second of video.</small></>}
      </>}
      {error&&<p className="error-note" role="alert">{error}</p>}
      {log.length>0&&<details className="video-log" open><summary>Behind the scenes</summary>
        <ol aria-label="Progress log">{log.map((l,i)=><li key={i}><time>{new Date(l.at).toLocaleTimeString()}</time> {l.text}</li>)}</ol></details>}
    </div>
  </>;
}
