/**
 * @param {{
 *   data: object,
 *   onFinish: (data: object) => void,
 *   onBack: () => void,
 *   busy: boolean,
 * }} props
 */
export function ConfirmStep({ data, onFinish, onBack, busy }) {
  const rows = [
    { label: 'Deploy target', value: data.target === 'cloud' ? 'Server / cloud' : 'Local PC / laptop' },
    { label: 'Admin name',    value: data.name },
    { label: 'Admin email',   value: data.email },
  ];

  return (
    <div>
      <div className="wizard-heading">
        <h1>Review your choices</h1>
        <p>Check everything looks right, then finish setup.</p>
      </div>

      <table className="confirm-table">
        <tbody>
          {rows.map((row) => (
            <tr key={row.label}>
              <th scope="row">{row.label}</th>
              <td>{row.value}</td>
            </tr>
          ))}
        </tbody>
      </table>

      {data.target === 'cloud' && (
        <p className="muted">
          The secret key and file storage are set with environment variables, not here:{' '}
          <code>SECRET_KEY_ARN</code> or <code>PORTAL_SECRET_KEY_SSM_PATH</code>, and <code>STORAGE_BACKEND=s3</code> with{' '}
          <code>STORAGE_S3_BUCKET</code>. Restart the portal after changing them, and set the key before you add any
          credentials: credentials saved under another key can't be read. Keep the portal behind your reverse proxy,
          not reachable directly from the internet.
        </p>
      )}

      <p className="muted">Next you'll choose how agents run under Settings › Model provider. Demo mode is on until then.</p>

      <div className="wizard-actions">
        <button type="button" className="btn btn-ghost" onClick={onBack} disabled={busy}>
          Back
        </button>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => onFinish(data)}
          disabled={busy}
        >
          {busy ? 'Setting up…' : 'Finish setup'}
        </button>
      </div>
    </div>
  );
}
