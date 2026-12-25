/** Autonomous delivery's evidence for one PR: what was verified before the merge, or the decision it left for a person. */
export function MergeProof({ delivery, merged }) {
  if (delivery?.state === 'needs-decision') {
    return <p className="merge-proof merge-proof-decision" role="status"><strong>Needs a person:</strong> {delivery.message}</p>;
  }
  const proof = delivery?.proof;
  if (!proof) return merged ? <p className="muted small merge-proof">No verification proof recorded for this merge.</p> : null;
  const passed = proof.ciChecks.filter((c) => ['success', 'neutral', 'skipped'].includes(c.conclusion)).length;
  const sha = <code>{proof.reviewedSha.slice(0, 8)}</code>;
  return <details className="merge-proof">
    <summary>
      <span className="badge badge-ok">{proof.backfilled ? 'Proof recorded after merge' : 'Verified before merge'}</span>
      {' '}{proof.ciChecks.length ? <>{passed}/{proof.ciChecks.length} CI checks passed on {sha}</>
        : proof.noCi ? <>No CI on this repository. The reviewer's own checks passed on {sha}</>
          : <>No CI checks recorded on {sha}</>} · review round {proof.reviewRound}
      {proof.fixed.length > 0 && <> · {proof.fixed.length} fixed by reviewer</>}
    </summary>
    <dl>
      <dt>Review</dt>
      <dd>Commit <code>{proof.reviewedSha.slice(0, 8)}</code>, {proof.openFindings} open finding{proof.openFindings === 1 ? '' : 's'} (merge threshold {proof.threshold}).</dd>
      {proof.ciChecks.length > 0 && <><dt>CI on the reviewed commit</dt>
        <dd><ul>{proof.ciChecks.map((c, i) => <li key={i}>
          {c.url ? <a href={c.url} target="_blank" rel="noreferrer">{c.name}</a> : c.name}: {c.conclusion}
        </li>)}</ul></dd></>}
      {proof.fixed.length > 0 && <><dt>Fixed by the reviewer</dt>
        <dd><ul>{proof.fixed.map((f, i) => <li key={i}>{f.title}{f.file && <> (<code>{f.file}</code>)</>}</li>)}</ul></dd></>}
      {proof.reviewerChecks.length > 0 && <><dt>Reviewer's checks</dt>
        <dd><ul>{proof.reviewerChecks.map((v, i) => <li key={i}><code>{v.command}</code>: {v.result}{v.detail && ` · ${v.detail}`}</li>)}</ul></dd></>}
      {proof.mergeCommitSha && <><dt>Merge commit</dt><dd><code>{proof.mergeCommitSha.slice(0, 8)}</code></dd></>}
      <dt>Recorded</dt><dd>{new Date(proof.verifiedAt).toLocaleString()}</dd>
    </dl>
    {proof.backfilled && <p className="muted small">This PR merged before proof was stored; the CI results were read back from GitHub afterwards.</p>}
  </details>;
}
