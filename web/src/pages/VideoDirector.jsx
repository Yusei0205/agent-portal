import {useEffect,useMemo,useRef,useState} from 'react';
import {api} from '../lib/api.js';
import { useMayEdit } from '../lib/useProjectAccess.js';

const examples=[
  ['Orca echo','An orca swimming underwater with its calls echoing.'],
  ['Product launch','Create a three-shot product reveal. Use my first image as the hero shot, highlight the benefits from the brief, then end with a short call to action. Slow camera push and ambient music.'],
  ['Space flight','A silver rocket with red fins and a blue window rising past a ringed planet and stars. Deep navy sky, violet horizon, orbit camera. No captions.'],
  ['Perfume reveal','Luxury perfume bottle turning slowly on a dark studio set, warm rim light, brushed gold cap, slow push in, ambient music.'],
];
const filmExamples=[
  ['Launch film','Launch film for Fieldnote, an app that turns a voice memo from a site visit into a checked report. Show one spoken sentence becoming the right line of the report.'],
  ['Feature film','Show our new text wrap: a headline flows around the river in a brochure photo, then around a second photo. Use my first image as the photo.'],
  ['Explainer','Explain why we do not see a solar eclipse every month. Show what the Moon\u2019s shadow does. Make the answer clear without sound.'],
];
const FILM_KINDS=[['launch','Launch'],['feature','Feature'],['update','Product update'],['explainer','Explainer']];
const FILM_MAX_SECONDS=60;
const EFFORTS=[['','Model default'],['low','Low'],['medium','Medium'],['high','High'],['xhigh','Extra high'],['max','Max']];
const ENGINE_LABEL={'claude-code':'Claude','kiro':'Kiro','cursor':'Cursor',codex:'Codex'};
// Effort reaches the model for Codex and for Claude on the Anthropic API or Amazon Bedrock. Kiro and Cursor have no setting for it.
const NO_EFFORT=new Set(['cursor']);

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

export const MIN_SECONDS=5, MAX_SECONDS=300;
/** 45 → "45 seconds", 95 → "1 min 35 s", 300 → "5 min". */
export function durationLabel(s){
  if(s<60) return s+' seconds';
  const m=Math.floor(s/60), r=s%60;
  return m+' min'+(r?' '+r+' s':'');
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

// Only the user's own prompt can request speech. Never infer it from a file or an advert.
function requestedVoice(prompt){
  const speech=/\b(?:voice[ -]?over|narrat(?:e|ed|ion|or)|spoken (?:commentary|dialogue|words))\b|旁白|配音/i;
  if(!speech.test(prompt)||/\b(?:narration|voice[ -]?over)[ -]free\b|\b(?:narration|voice[ -]?over)\s*(?:off|disabled|not needed|not required)\b/i.test(prompt)||/\b(?:no|without|avoid|omit|disable|remove|never|don't|do not|skip)\b[^.!?\n]{0,45}\b(?:voice|voiceover|narrat\w*|spoken)|\b(?:silent|music only|instrumental only)\b|(?:无|不要|不用|没有)(?:任何)?(?:旁白|配音)/i.test(prompt))return null;
  if(/mandarin|chinese|中文|旁白|配音/i.test(prompt))return 'zh_CN-huayan-medium';
  if(/spanish/i.test(prompt))return 'es_ES-davefx-medium';
  if(/french/i.test(prompt))return 'fr_FR-siwis-medium';
  if(/german/i.test(prompt))return 'de_DE-thorsten-medium';
  const male=/\bmale\b/i.test(prompt);
  if(/british/i.test(prompt))return male?'en_GB-alan-medium':'en_GB-jenny_dioco-medium';
  return male?'en_US-ryan-medium':'en_US-lessac-medium';
}

/** cinetic: direct a motion design film (server/video-cinetic.ts) instead of a scene. */
export function VideoDirector({endpoint,portrait,setPortrait,busy,setBusy,controller,cinetic=false}) {
  const canEdit = useMayEdit();
  const [prompt,setPrompt]=useState('');
  const [files,setFiles]=useState([]);
  const [reading,setReading]=useState(false);
  const [seconds,setSeconds]=useState(cinetic?20:10);
  const [kind,setKind]=useState('launch');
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
  const [modelError,setModelError]=useState('');
  const [model,setModel]=useState('');
  const [effort,setEffort]=useState('');
  const [freeform,setFreeform]=useState(false);
  const [timeoutMin,setTimeoutMin]=useState(15);
  const voice=requestedVoice(prompt);
  const [resolution,setResolution]=useState(1080);
  const [adjustment,setAdjustment]=useState('');
  const [shareImages,setShareImages]=useState(false);
  const [review,setReview]=useState(null);
  const [confirmed,setConfirmed]=useState(false);
  const [scriptOpen,setScriptOpen]=useState(false);
  const [includeFootage,setIncludeFootage]=useState(false);
  const images=files.filter(f=>f.url);
  const choices=useMemo(()=>providerChoices(summary),[summary]);
  const choice=choices.find(c=>c.value===provider)||choices[0];
  const [log,setLog]=useState([]);
  const [library,setLibrary]=useState({videos:[],bytes:0});
  const [playing,setPlaying]=useState('');
  const [deleting,setDeleting]=useState('');
  /** The right-hand column: the current generation (Progress) or the saved videos (Gallery). */
  const [view,setView]=useState('progress');
  const loadLibrary=()=>api.get(endpoint+'/library').then(r=>setLibrary(Array.isArray(r?.videos)?r:{videos:[],bytes:0})).catch(()=>{});
  useEffect(()=>{loadLibrary();},[endpoint]);
  async function removeVideo(id){
    if(deleting!==id){setDeleting(id);return;}
    try{await api.delete(endpoint+'/library/'+id);if(playing===id)setPlaying('');}catch(e){setError(e.message);}
    setDeleting('');loadLibrary();
  }

  function reset(){setAdjustment('');setConfirmed(false);setReview(null);setVideo(null);setPlan(null);setFrames([]);setError('');}
  // A restored job sets its own format, which must not clear it.
  const restoring=useRef(false);
  useEffect(()=>{if(restoring.current)restoring.current=false;else reset();},[portrait]);
  useEffect(()=>{
    api.get(endpoint).then(setRenderer).catch(e=>setRenderer({ok:false,error:e.message}));
    api.get('/api/credentials/summary').then(r=>setSummary(r.summary||[])).catch(()=>{});
  },[endpoint]);
  useEffect(()=>()=>{if(video) URL.revokeObjectURL(video.url);},[video]);
  // A director job runs on the server apart from this page: after a refresh, follow it if it is still running, then show its
  // plan, review and preview frames again (the brief too).
  useEffect(()=>{
    let gone=false;
    const job=new AbortController();
    (async()=>{
      let d=(await api.get(endpoint+'/progress').catch(()=>null))?.director;
      // The other mode's job is not this page's result.
      if(gone||!d||!!d.cinetic!==cinetic) return;
      if(cinetic) setKind(d.cinetic);
      if(d.prompt) setPrompt(p=>p||d.prompt);
      if(d.seconds) setSeconds(d.seconds);
      if(d.portrait!==portrait){restoring.current=true;setPortrait(d.portrait);}
      if(d.busy){
        controller.current=job;
        setBusy(true);setStep('The director is planning your scenes…');
        while(d?.busy&&!gone&&!job.signal.aborted){
          await new Promise(r=>setTimeout(r,1500));
          d=(await api.get(endpoint+'/progress').catch(()=>null))?.director;
        }
        if(!gone){setBusy(false);setStep('');}
      }
      if(gone||job.signal.aborted||!d) return;
      if(d.plan){
        setPlan(d.plan);setReview(d.review);
        setBusy(true);
        try{await preview(d.plan,job,{portrait:d.portrait,seconds:d.seconds});}
        catch(e){if(!gone)setError(/\bcinetic\.images\b/.test(d.plan.shots[0].script||'')?'Uploaded images are not kept after a reload. Add them again, then choose Refresh preview.':e.message);}
        finally{if(!gone){setBusy(false);setStep('');}}
      } else if(d.error&&d.error!=='Cancelled.') setError(d.error);
    })();
    return ()=>{gone=true;job.abort();};
  },[endpoint]);
  // The server keeps a log of what it is doing; show it while a step runs and once more when it ends.
  useEffect(()=>{
    const read=()=>api.get(endpoint+'/progress').then(r=>{setProgress(Math.round(r.progress*100));setLog(r.log||[]);}).catch(()=>{});
    if(!busy){read();return;}
    read();
    const timer=setInterval(read,800);
    return ()=>clearInterval(timer);
  },[busy,endpoint]);
  useEffect(()=>{
    setModel('');setModels([]);setModelError('');
    if(!choice?.engine) return;
    let stale=false;
    const q=choice.credentialId&&choice.engine!=='codex'?'?credentialId='+encodeURIComponent(choice.credentialId):'';
    api.get('/api/engines/'+encodeURIComponent(choice.engine)+'/models'+q)
      .then(r=>{if(!stale){setModels(r.models||[]);setModelError(r.error||'');}})
      .catch(e=>{if(!stale)setModelError(e.message||'Could not load the models.');});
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
      setShareImages(false);setFiles(next);
    } catch(e){setError(e.message);} finally {setReading(false);}
  }

  const renderBody=(current)=>({title:prompt.trim().slice(0,200)||undefined,plan:current,portrait,seconds,resolution,voice:voice||null,images:images.map(f=>({mime_type:f.type,data:f.url.split(',')[1]}))});

  async function preview(current,job,saved={}){
    setStep('Rendering preview frames on the GPU…');
    const {frames:list}=await api.post(endpoint+'/preview',{...renderBody(current),...saved},job.signal);
    if(!job.signal.aborted) setFrames(list);
  }

  async function generate(refine=false,request=adjustment.trim()) {
    const job=controller.current=new AbortController();
    if(refine){setConfirmed(false);setError('');}
    else reset();
    setBusy(true);
    try {
      setStep('The director is planning your scenes…');
      const {plan:result,review:report}=await api.post(endpoint+'/direct',{
        ...(renderer?.footage && includeFootage ? {includeFootage:true}:{}),
        ...(refine?{refine:{plan,request}}:{}),
        shareImages,references:renderBody(null).images,
        prompt:prompt.trim(),portrait,seconds,notes:notesFor(files),images:images.map(f=>f.name),
        credentialId:choice.credentialId,model:model||null,effort:!NO_EFFORT.has(choice.engine)&&effort?effort:null,voice:voice||null,freeform:!cinetic&&freeform&&!!renderer?.freeformAllowed,...(cinetic?{cinetic:kind}:{}),timeoutMinutes:timeoutMin,
      },job.signal);
      if(job.signal.aborted) return;
      setAdjustment('');setVideo(null);setFrames([]);setPlan(result);setReview(report);
      await preview(result,job);
      if(!job.signal.aborted&&!report.issues.length) await encode(result,job);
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

  async function encode(current,job,paid=false){
    setStep('Rendering video...');
    const body=renderBody(current);
    if(paid){body.confirmClips=current.shots.length;setConfirmed(false);}
    const {data}=await api.post(endpoint+(paid?'/footage':'/render'),body,job.signal);
    if(job.signal.aborted)return;
    const blob=new Blob([Uint8Array.from(atob(data),c=>c.charCodeAt(0))],{type:'video/mp4'});
    setVideo({url:URL.createObjectURL(blob),paid});loadLibrary();
  }

  async function render(paid=false) {
    const job=controller.current=new AbortController();
    setBusy(true);setError('');setVideo(null);setProgress(0);setStep('Rendering video…');
    try {
      await encode(plan,job,paid);
    } catch(e){if(!job.signal.aborted)setError(e.message);}
    finally {setBusy(false);setStep('');}
  }

  function editShot(i,change){setConfirmed(false);setReview(null);setFrames([]);setVideo(null);setPlan({...plan,shots:plan.shots.map((s,j)=>j===i?{...s,...change}:s)});}

  const visiblePrompt=prompt.trim();
  const filmsOff=cinetic&&renderer?.ok&&!renderer.freeformAllowed;
  const filmsMissing=cinetic&&renderer?.ok&&!filmsOff&&renderer.cinetic===false;
  const unavailable=renderer&&(!renderer.ok||filmsOff||filmsMissing);
  return <>
    <fieldset disabled={busy||reading}>
      {cinetic&&<label>Film type<select value={kind} onChange={e=>setKind(e.target.value)}>
        {FILM_KINDS.map(([v,l])=><option key={v} value={v}>{l}</option>)}</select></label>}
      <label>Describe your video<textarea rows={5} maxLength={4000} value={prompt}
        placeholder={cinetic?'Who is it for, what does the product change, and what should they remember?':'Try a short idea like a rocket passing Earth. Add details if you like…'}
        onChange={e=>{setPrompt(e.target.value);}}/></label>
      <div className="video-controls">{(cinetic?filmExamples:examples).map(([label,text])=>
        <button type="button" key={label} className="btn btn-sm" onClick={()=>{setPrompt(text);}}>{label}</button>)}</div>
      {canEdit && (
        <label className="btn video-file">Add supporting materials<input type="file" multiple accept="image/jpeg,image/png,image/webp,.txt,.md,.csv" onChange={e=>addFiles(e.target)}/></label>
      )}
      <small>Up to 6 files · JPG, PNG, WebP (3 MB total) · TXT, Markdown, CSV (12,000 characters)</small>
      {reading && <small role="status">Reading files…</small>}
      {files.map((f,i)=><div key={i} className="video-controls video-reference">
        {f.url ? <img src={f.url} alt="" width="54" height="40"/> : <small>Text</small>}
        <span>{f.url?'Image '+(images.indexOf(f)+1)+' · ':''}{f.name}</span>
        <button type="button" className="btn btn-sm" aria-label={'Remove '+f.name} onClick={()=>{setShareImages(false);setFiles(files.filter(item=>item!==f));}}>Remove</button>
      </div>)}
      <div className="video-controls">
        <label className="video-duration">Duration: {durationLabel(seconds)}
          <input type="range" min={MIN_SECONDS} max={cinetic?FILM_MAX_SECONDS:MAX_SECONDS} step={5} value={seconds} aria-valuetext={durationLabel(seconds)}
            onChange={e=>{setSeconds(Number(e.target.value));}}/>
        </label>
        <label>Quality<select value={resolution} onChange={e=>{setVideo(null);setResolution(Number(e.target.value));}}>
          <option value={720}>720p</option><option value={1080}>1080p Full HD</option>{!cinetic&&<option value={2160}>4K UHD</option>}
        </select></label>
      </div>
      {images.length>0&&<label className="choice"><input type="checkbox" checked={shareImages} onChange={e=>{setShareImages(e.target.checked);}}/>Share images and preview frames with the selected model for visual analysis</label>}
      <details><summary>Advanced settings</summary>
      <div className="video-controls">
        <label>Director provider<select value={choice?.value||'auto'} onChange={e=>{setProvider(e.target.value);}}>
          {choices.map(c=><option key={c.value} value={c.value}>{c.label}</option>)}
        </select></label>
        {choice?.engine && <label>Director model<select value={model} onChange={e=>{setModel(e.target.value);}}>
          <option value="">Provider default</option>
          {models.map(m=><option key={m.id} value={m.id}>{m.label||m.id}</option>)}
        </select>{modelError&&<small role="alert">{modelError}</small>}</label>}
        <label>Effort<select value={effort} disabled={NO_EFFORT.has(choice?.engine)} onChange={e=>{setEffort(e.target.value);}}>
          {EFFORTS.map(([v,l])=><option key={v} value={v}>{l}</option>)}
        </select></label>
        {!cinetic&&(renderer?.freeformAllowed
          ?<label className="choice"><input type="checkbox" checked={freeform} onChange={e=>setFreeform(e.target.checked)}/>Free-form script mode (experimental): the AI writes and runs its own Python render script. It runs on this server with basic limits, and the script is deleted when the video is done.</label>
          :<small>Free-form script mode is off: it runs AI-written Python on this server. An admin can allow it in <a href="#/settings?tab=tools">Settings › Tools › Video renderer</a>.</small>)}
        <label>Director time limit<select value={timeoutMin} onChange={e=>setTimeoutMin(Number(e.target.value))}>
          {[5,10,15,30,45,60,90,120].map(n=><option key={n} value={n}>{n} minutes</option>)}
        </select></label>
      </div>
      {NO_EFFORT.has(choice?.engine)&&<small>{ENGINE_LABEL[choice.engine]} has no effort setting; the director runs at its default.</small>}
      {!choice?.engine&&<small>Automatic uses your default sign-in. Effort applies when that is Claude (Anthropic API, Bedrock or a Claude plan) or Codex; pick a provider to also choose the model.</small>}
      {!cinetic&&renderer?.footage&&<label className="choice"><input type="checkbox" checked={includeFootage} onChange={e=>{setIncludeFootage(e.target.checked);}}/>Also prepare optional paid footage prompts</label>}
      </details>
      {cinetic&&<small>The AI writes a script that this server renders at 60 frames a second, with its own score. Upload screenshots or a logo to put the real product in the film. Images reach the script even when they are not shared with the model.</small>}
      {!cinetic&&<small>Python and GLSL render on this server. Only your selected AI model plans and reviews the scene.</small>}
      <small>{voice?'Narration requested. The voice downloads on first use.':'No narration. Ask for a voice-over in your prompt to add one.'} Compatible models review preview frames. Text-only connections use local checks. Reviews and retries can use extra model credits.</small>
      {filmsOff&&<p role="alert" className="error-note">Cinetic films are off or not open to you: they run AI-written Python on this server, so only admins can make them, after an admin allows free-form scripts in <a href="#/settings?tab=tools">Settings › Tools › Video renderer</a>.</p>}
      {filmsMissing&&<p role="alert" className="error-note">Cinetic films cannot load their Python packages on this server ({renderer.cineticError}). <a href="#/settings?tab=tools">Install them in Settings › Tools › Video renderer</a>.</p>}
      {renderer&&!renderer.ok && <p role="alert" className="error-note">The video renderer is not set up on this server{renderer.missing?.length?' (missing '+renderer.missing.join(', ')+')':''}{renderer.error?': '+renderer.error:''}. <a href="#/settings?tab=tools">Install it in Settings › Tools › Video renderer</a>, or run <code>{renderer.install}</code></p>}
      {renderer?.ok&&renderer.freeformAllowed&&renderer.freeform===false&&freeform&&<p role="alert" className="error-note">Free-form scripts cannot load their Python packages on this server ({renderer.freeformError}). <a href="#/settings?tab=tools">Fix it in Settings › Tools › Video renderer</a>.</p>}
      {canEdit && <button type="button" className="btn btn-primary" disabled={!visiblePrompt||unavailable||!renderer||(!cinetic&&freeform&&renderer.freeformAllowed&&renderer.freeform===false)} onClick={()=>generate()}>Generate video</button>}
    </fieldset>
    <div className="video-monitor">
      <div className="tab-bar" role="tablist" aria-label="Video views">
        {[['progress','Progress'],['gallery','Gallery'+(library.videos.length?' ('+library.videos.length+')':'')]].map(([id,label])=>
          <button key={id} type="button" role="tab" aria-selected={view===id} className={'tab-btn'+(view===id?' is-active':'')} onClick={()=>setView(id)}>{label}</button>)}
      </div>
      {view==='gallery'&&<>
      <section className="video-library" aria-label="Your videos"><strong>Your videos</strong> <small>{library.videos.length} saved on this server, {(library.bytes/1048576).toFixed(1)} MB. Delete the ones you no longer need.</small>
        <ul>{library.videos.map(v=><li key={v.id}>
          {/* The video is its own thumbnail: the browser loads only its start and shows the frame at 1 s (#t=1). Play swaps in controls. */}
          {playing===v.id
            ?<video src={endpoint+'/library/'+v.id} controls autoPlay playsInline aria-label={'Saved video: '+v.title}/>
            :<video src={endpoint+'/library/'+v.id+'#t=1'} preload="metadata" muted playsInline aria-label={'Thumbnail: '+v.title}/>}
          <span className="video-card-title" title={v.title}>{v.title}</span>
          <small>{v.seconds}s · {(v.bytes/1048576).toFixed(1)} MB · {new Date(v.createdAt).toLocaleString()}</small>
          <div className="video-card-actions">
            <button type="button" className="btn btn-sm" onClick={()=>setPlaying(playing===v.id?'':v.id)}>{playing===v.id?'Stop':'Play'}</button>
            <a className="btn btn-sm" download="kyuubit.mp4" href={endpoint+'/library/'+v.id}>Download</a>
            {v.script&&<a className="btn btn-sm" download="kyuubit-film.py" href={endpoint+'/library/'+v.id+'/script'}>Script</a>}
            {canEdit && <button type="button" className="btn btn-sm" aria-label={(deleting===v.id?'Confirm delete ':'Delete ')+v.title} onClick={()=>removeVideo(v.id)}>{deleting===v.id?'Confirm delete':'Delete'}</button>}
          </div>
        </li>)}</ul>
        {library.videos.length===0&&<p>No saved videos yet. Rendered videos appear here.</p>}</section>
      </>}
      {view==='progress'&&<>
      {!plan&&!video&&<div className="video-poster" style={{aspectRatio:portrait?'9/16':'16/9'}}>
        <small>{cinetic?'CINETIC':'AI DIRECTOR'} · {seconds}s{renderer?.gpu?' · '+renderer.gpu:''}</small>
        <strong>Start with a brief</strong>
      </div>}
      {busy&&<p role="status">{step}{step.startsWith('Rendering video')?' '+progress+'%':''}</p>}
      {busy&&<button type="button" className="btn" onClick={()=>{controller.current.abort();api.post(endpoint+'/direct/cancel',{}).catch(()=>{});}}>Cancel</button>}
      {video&&<><video src={video.url} poster={frames[0]&&!video.paid?'data:image/png;base64,'+frames[0].data:undefined} controls playsInline aria-label="Rendered video"/>
        <a className="btn btn-primary" download="kyuubit.mp4" href={video.url}>Download MP4</a>
        <small>Download before editing or leaving the tab.</small></>}
      {!video&&frames.length>0&&<div className="video-controls" aria-label="Preview frames">
        {frames.map(f=><img key={f.shot+':'+f.at} src={'data:image/png;base64,'+f.data} alt={'Shot '+f.shot+' preview'+(f.at!=null?' at '+Math.round(f.at*100)+'%':'')}
          style={{width:portrait?'18%':'31%',aspectRatio:portrait?'9/16':'16/9',objectFit:'cover',borderRadius:6}}/>)}
      </div>}
      {review&&<div role="status"><strong>{review.reviewed?'AI visual review':'Local frame checks only'}</strong> / {review.revisions} revisions
        {review.issues.length>0?<p>{review.issues.join(' ')} Automatic export paused. Review the shots before rendering.</p>:<p>No issues flagged.</p>}
        {review.timedOut&&!busy&&<><p>The director ran out of time before the checks passed. Continue from this plan with a fresh time limit.</p>
          <button type="button" className="btn btn-primary" disabled={unavailable} onClick={()=>generate(true,('Fix the remaining issues: '+review.issues.join(' ')).slice(0,1200))}>Continue revising</button></>}</div>}
      {plan&&!busy&&<>
        <div className="video-controls">
          <label>Refine this scene<textarea rows={2} maxLength={1200} value={adjustment} placeholder="Soften the sunlight and keep the same movement" onChange={e=>setAdjustment(e.target.value)}/></label>
          <button type="button" className="btn" disabled={!adjustment.trim()||reading||unavailable} onClick={()=>generate(true)}>Apply changes</button>
        </div>
        {cinetic&&<details open={scriptOpen} onToggle={e=>setScriptOpen(e.currentTarget.open)}><summary>Edit the film script</summary>
          <textarea aria-label="Film script" className="video-code" rows={18} spellCheck={false} maxLength={60000} value={plan.shots[0].script} onChange={e=>editShot(0,{script:e.target.value})}/>
          <small>Choose Refresh preview to check an edit, then Render video.</small></details>}
        {!cinetic&&plan.shots.map((shot,i)=><div className="video-controls" key={i}>
          <label>Shot {i+1}<input value={shot.caption} maxLength={100} placeholder="Optional caption" onChange={e=>editShot(i,{caption:e.target.value})}/></label>
          {voice&&<label>Narration {i+1}<textarea rows={2} maxLength={600} value={shot.narration||''} placeholder="What the voice says in this shot" onChange={e=>editShot(i,{narration:e.target.value})}/></label>}
          {(shot.program||shot.canvas||shot.script)&&<details><summary>{shot.script?'Render script':'Scene code '+(i+1)}</summary><pre className="video-code">{shot.script||shot.canvas||shot.program}</pre></details>}
          {images.length>0&&<label>Background<select value={shot.image} onChange={e=>editShot(i,{image:Number(e.target.value)})}>
            <option value={0}>Gradient</option>{images.map((f,j)=><option key={j} value={j+1}>{f.name}</option>)}</select></label>}
        </div>)}
        {!cinetic&&<label className="choice"><input type="checkbox" checked={plan.music} onChange={e=>{setVideo(null);setPlan({...plan,music:e.target.checked});}}/>{voice?'Quiet music under the voice':'Synthesized ambient music'}</label>}
        <div className="video-controls">
          <button type="button" className="btn" onClick={refresh}>Refresh preview</button>
          <button type="button" className="btn btn-primary" onClick={()=>render()}>Render video</button>
        </div>
        {includeFootage&&renderer?.footage&&<details><summary>Realistic footage · optional</summary>
          {!renderer?.footage?<p>Set PORTAL_VIDEO_FAL_KEY and restart the server to enable Wan on fal.ai.</p>:
            !plan.shots.every(s=>s.footage)?<p>Choose Generate video again to create footage prompts.</p>:<>
              <p>Review what will go to fal.ai. One 720p source clip per shot, retimed and scaled to your output. The preview and review above cover the local render only.</p>
              {plan.shots.map((s,i)=><label key={i}>Clip {i+1}<textarea rows={4} value={s.footage} maxLength={1200} onChange={e=>{setConfirmed(false);setPlan({...plan,shots:plan.shots.map((v,j)=>i===j?{...v,footage:e.target.value}:v)});}}/></label>)}
              <label className="choice"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>Send these prompts and pay for {plan.shots.length} clip(s). Cancelling may still incur charges.</label>
              <button className="btn" type="button" disabled={!confirmed||plan.shots.some(s=>s.footage.trim().length<10)} onClick={()=>render(true)}>Generate paid footage</button>
            </>}
        </details>}
      </>}
      {error&&<p className="error-note" role="alert">{error}</p>}
      {log.length>0&&<details className="video-log" open><summary>Behind the scenes</summary>
        <ol aria-label="Progress log">{log.map((l,i)=><li key={i}><time>{new Date(l.at).toLocaleTimeString()}</time> {l.text}</li>)}</ol></details>}
      </>}
    </div>
  </>;
}
