import { useEffect, useState } from 'react';
import { api } from '../../lib/api.js';
import { WizardProgress } from '../../components/WizardProgress.jsx';
import { DeployTarget } from './DeployTarget.jsx';
import { AdminAccount } from './AdminAccount.jsx';
import { ConfirmStep } from './ConfirmStep.jsx';

const STEPS = ['target', 'account', 'confirm'];

const STEP_LABELS = {
  target:   'Deploy',
  account:  'Account',
  confirm:  'Confirm',
};

/**
 * @param {{ onDone: () => void }} props
 */
export default function SetupWizard({ onDone }) {
  const [step, setStep] = useState('target');
  const [data, setData] = useState({
    target: 'local',
    name: '',
    email: '',
    password: '',
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  // Detect platform on mount
  useEffect(() => {
    api.get('/api/auth/detect-platform')
      .then((r) => {
        if (r.platform === 'cloud') {
          setData((d) => ({ ...d, target: 'cloud' }));
          setStep('target');
        }
      })
      .catch(() => {});
  }, []);

  const update = (patch) => setData((d) => ({ ...d, ...patch }));

  const next = () => {
    const idx = STEPS.indexOf(step);
    if (idx < STEPS.length - 1) setStep(STEPS[idx + 1]);
  };

  const back = () => {
    const idx = STEPS.indexOf(step);
    if (idx > 0) setStep(STEPS[idx - 1]);
  };

  const finish = async (finalData) => {
    setBusy(true);
    setError(null);
    try {
      await api.post('/api/auth/setup', {
        name: finalData.name,
        email: finalData.email,
        password: finalData.password,
      });
      window.location.hash = '#/settings?tab=provider&welcome=1';
      onDone();
    } catch (err) {
      setError(err.message || 'Setup failed');
      setBusy(false);
    }
  };

  return (
    <div className="wizard-outer">
      <div className="wizard-card">
        <div className="wizard-brand">
          <img src="/favicon.svg" alt="" width={26} height={26} />
          <span>Kyuubit Setup</span>
        </div>

        <WizardProgress steps={STEPS} current={step} labels={STEP_LABELS} />

        {error && (
          <div className="error-note" role="alert" style={{ marginBottom: '16px' }}>
            {error}
          </div>
        )}

        {step === 'target' && (
          <DeployTarget
            value={data.target}
            onChange={(target) => {
              update({ target });
              next();
            }}
          />
        )}

        {step === 'account' && (
          <AdminAccount
            data={data}
            onChange={update}
            onNext={next}
            onBack={back}
          />
        )}

        {step === 'confirm' && (
          <ConfirmStep
            data={data}
            onFinish={finish}
            onBack={back}
            busy={busy}
          />
        )}
      </div>
    </div>
  );
}
