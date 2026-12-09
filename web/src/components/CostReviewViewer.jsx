import { Markdown } from './Markdown.jsx';

/**
 * A cost review as a person reads it: title, summary, the monthly total, the possible saving and the findings.
 * Props: review (the derived spec of one version), onCorrectAssumptions (opens the re-run form with the assumptions filled in).
 */

function money(n) {
  return `$${Number(n).toLocaleString('en-US', { maximumFractionDigits: 0 })}`;
}

function formatRange(range, suffix = '') {
  if (!range) return 'n/a';
  return range.low === range.high ? `${money(range.low)}${suffix}` : `${money(range.low)}–${money(range.high)}${suffix}`;
}

export function CostReviewViewer({ review, onCorrectAssumptions }) {
  if (!review) return null;
  const findings = review.findings || [];
  const assumed = review.assumedCount ?? 0;
  return (
    <article className="stack" aria-label={review.title}>
      <h2>{review.title}</h2>
      {review.summary && <Markdown text={review.summary} />}
      <dl className="row gap-sm" style={{ flexWrap: 'wrap' }}>
        <div>
          <dt className="muted small">Total per month</dt>
          <dd><strong>{formatRange(review.totals?.monthly)}</strong></dd>
        </div>
        <div>
          <dt className="muted small">Possible saving per month</dt>
          <dd><strong>{formatRange(review.totals?.saving)}</strong></dd>
        </div>
        <div>
          <dt className="muted small">Assumed values</dt>
          <dd>
            <strong>{assumed}</strong>
            {assumed > 0 && onCorrectAssumptions && (
              <> <button type="button" className="btn-link" onClick={onCorrectAssumptions}>Correct and re-run</button></>
            )}
          </dd>
        </div>
      </dl>
      <section aria-label="Findings">
        <h3>Findings ({findings.length})</h3>
        {!findings.length ? (
          <p className="muted">No findings.</p>
        ) : (
          <ul>
            {findings.map((f) => (
              <li key={f.id}>
                <strong>{f.title}</strong>
                <span className="muted small"> · {f.category} · {f.severity}{f.saving ? ` · saves ${formatRange(f.saving, '/mo')}` : ''}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </article>
  );
}

export default CostReviewViewer;
