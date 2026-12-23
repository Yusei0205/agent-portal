const stateText = { done: 'Done', open: 'Not done', check: 'Check' };

/** The seven setup steps as rows: label, status and a Do it link on open steps. Shared by the dashboard and the project Overview. */
export function SetupSteps({ steps }) {
  return (
    <ul className="setup-steps">{steps.map((step) => (
      <li key={step.id}>
        <span>{step.label}{step.optional && ' (optional)'}</span>
        <span className={step.state === 'done' ? 'muted' : undefined}>{step.status}</span>
        {stateText[step.state] && <span className="sr-only">{stateText[step.state]}</span>}
        {(step.state === 'open' || step.state === 'check') && <a href={step.href} aria-label={`Do it: ${step.label}`}>Do it</a>}
      </li>
    ))}</ul>
  );
}
