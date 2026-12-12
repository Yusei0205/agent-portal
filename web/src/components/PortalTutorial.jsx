import { useEffect, useRef, useState } from 'react';
import { Icon } from './Icon.jsx';
import { TUTORIAL_LESSONS } from '../lib/portal-tutorial.js';
import { HELP_TOPICS, pageHref } from '../lib/help-content.js';

const STORAGE_KEY = 'kyuubit-portal-tutorial-v1';
function readProgress() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
    return {
      lesson: TUTORIAL_LESSONS.some((l) => l.id === saved.lesson) ? saved.lesson : TUTORIAL_LESSONS[0].id,
      done: Array.isArray(saved.done) ? [...new Set(saved.done.filter((id) => TUTORIAL_LESSONS.some((l) => l.id === id)))] : [],
    };
  } catch { return { lesson: TUTORIAL_LESSONS[0].id, done: [] }; }
}

export function PortalTutorial({ projectId = '' }) {
  const [progress, setProgress] = useState(readProgress);
  const [step, setStep] = useState(0);
  const [explored, setExplored] = useState(false);
  const headingRef = useRef(null);
  const index = TUTORIAL_LESSONS.findIndex((l) => l.id === progress.lesson);
  const lesson = TUTORIAL_LESSONS[index];
  const current = lesson.steps[step];
  const link = pageHref(lesson.page, projectId);
  const allDone = TUTORIAL_LESSONS.every((l) => progress.done.includes(l.id));

  useEffect(() => {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(progress)); } catch { /* private browsing */ }
  }, [progress]);

  function selectLesson(id) {
    setProgress((old) => ({ ...old, lesson: id }));
    setStep(0); setExplored(false);
  }
  function selectStep(value) { setStep(value); setExplored(false); }
  function next() {
    if (step < lesson.steps.length - 1) { selectStep(step + 1); return; }
    setProgress((old) => ({
      lesson: TUTORIAL_LESSONS[Math.min(index + 1, TUTORIAL_LESSONS.length - 1)].id,
      done: [...new Set([...old.done, lesson.id])],
    }));
    setStep(0); setExplored(false);
    headingRef.current?.focus();
  }

  return (
    <section className="portal-tutorial" aria-label="Interactive portal tutorial">
      <header className="tutorial-intro">
        <div><span className="tutorial-eyebrow">LEARN BY DOING</span><h2>A little practice. A lot less reading.</h2>
          <p className="muted">Pick a lesson. Click the highlighted control. Try it in your project when you’re ready.</p></div>
        <div className="tutorial-progress"><span>{progress.done.length} of {TUTORIAL_LESSONS.length} lessons explored</span>
          <progress aria-label="Tutorial progress" value={progress.done.length} max={TUTORIAL_LESSONS.length} />
          {progress.done.length > 0 && <button className="btn btn-sm btn-ghost" onClick={() => { setProgress({ lesson: TUTORIAL_LESSONS[0].id, done: [] }); selectStep(0); }}>Reset progress</button>}
        </div>
      </header>
      {allDone && <p className="tutorial-finish" role="status"><Icon name="check" size={18} /> You’ve explored every lesson. Try a real task, or revisit any lesson below.</p>}
      <div className="tutorial-layout">
        <nav className="tutorial-lessons" aria-label="Tutorial lessons">
          {TUTORIAL_LESSONS.map((item, i) => (
            <button key={item.id} type="button" className={item.id === lesson.id ? 'is-active' : ''}
              aria-current={item.id === lesson.id ? 'step' : undefined} onClick={() => selectLesson(item.id)}>
              <span className="tutorial-lesson-number">{progress.done.includes(item.id) ? <Icon name="check" size={15} /> : String(i + 1).padStart(2, '0')}</span>
              <span>{item.title}</span>{progress.done.includes(item.id) && <span className="sr-only">Explored</span>}
            </button>
          ))}
        </nav>
        <article className="panel tutorial-card" aria-labelledby="tutorial-title">
          <div className="tutorial-card-head"><span className="tutorial-eyebrow">LESSON {index + 1} / {TUTORIAL_LESSONS.length}</span>
            <span className="muted small">About 1 minute</span></div>
          <h2 ref={headingRef} tabIndex={-1} id="tutorial-title">{lesson.title}</h2>
          <div className="tutorial-step-tabs" role="group" aria-label="Lesson steps">
            {lesson.steps.map((item, i) => <button key={item.label} type="button" aria-pressed={step === i}
              onClick={() => selectStep(i)}><span>{i + 1}</span>{item.label}</button>)}
          </div>
          <div className="tutorial-workspace">
            <div className="tutorial-practice" aria-label={`${lesson.screen} practice preview`}>
              <div className="tutorial-preview-bar"><Icon name={lesson.icon} size={16} /><strong>{lesson.screen}</strong><span>Practice preview</span></div>
              <div className="tutorial-preview-body">
                <div className="tutorial-preview-rail" aria-hidden="true"><Icon name="projects" size={20} /><Icon name="terminal" size={20} /><Icon name="knowledge" size={20} /><Icon name="settings" size={20} /></div>
                <div className="tutorial-preview-controls">
                  {lesson.steps.map((item, i) => <button key={item.label} type="button"
                    className={`tutorial-hotspot ${i === step ? 'is-active' : ''}`} aria-label={`Explore ${item.label}`}
                    onClick={() => { setStep(i); setExplored(true); }}>
                    <span className="tutorial-hotspot-number">{i + 1}</span><span><strong>{item.label}</strong><small>{item.example}</small></span>
                    {i === step && <Icon name="chevron-right" size={18} />}
                  </button>)}
                </div>
              </div>
              <p className="tutorial-preview-note">Illustrated controls. Clicking here changes no project data.</p>
            </div>
            <div className="tutorial-instruction" aria-live="polite">
              <span className="tutorial-eyebrow">STEP {step + 1} OF {lesson.steps.length}</span>
              <h3>{current.label}</h3><p>{current.text}</p>
              {explored ? <div className="tutorial-result"><Icon name="info" size={18} /><p>{current.result}</p></div>
                : <p className="tutorial-hint"><Icon name="chevron-right" size={16} /> Click control {step + 1} in the preview to see what happens.</p>}
            </div>
          </div>
          <footer className="tutorial-footer">
            <button type="button" className="btn btn-sm btn-outline" disabled={index === 0 && step === 0}
              onClick={() => { if (step > 0) selectStep(step - 1); else { selectLesson(TUTORIAL_LESSONS[index - 1].id); setStep(2); } }}>Back</button>
            <span className="muted small">Explore at your own pace</span>
            <button type="button" className="btn btn-sm btn-primary" onClick={next}>
              {step < lesson.steps.length - 1 ? 'Next step' : index < TUTORIAL_LESSONS.length - 1 ? 'Finish lesson & continue' : 'Finish tutorial'}<Icon name="chevron-right" size={14} />
            </button>
          </footer>
          <div className="tutorial-try">
            {link ? <a className="btn btn-sm btn-outline" href={link}>Try in the portal<Icon name="chevron-right" size={14} /></a>
              : <span className="muted small">Choose a project in the sidebar to try this in the portal.</span>}
            <details><summary>Need more detail?</summary><nav className="help-related" aria-label="Lesson reference">
              {lesson.topics.map((id) => <a key={id} href={`#/help/${id}`}>{HELP_TOPICS.find((t) => t.id === id)?.title || id}</a>)}
            </nav></details>
          </div>
        </article>
      </div>
      <p className="muted small">Lesson progress stays in this browser. These previews teach the controls; they don’t verify setup or complete real tasks.</p>
    </section>
  );
}
