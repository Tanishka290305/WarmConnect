import {useState, type FormEvent} from 'react';
import {ArrowRight} from 'lucide-react';
import {cognitoEnabled, message, signIn, type PasswordChallenge} from './api';
import {cognito} from './cognito';
import {ErrorText} from './live';

const actions = {
  login: 'Sign in', signup: 'Create account', verify: 'Verify email',
  forgot: 'Send reset code', reset: 'Reset password', temporary: 'Set new password',
};
type Step = keyof typeof actions;

export default function EmailSignIn({onSignedIn}: {onSignedIn: () => void}) {
  const [step, setStep] = useState<Step>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [challenge, setChallenge] = useState<PasswordChallenge>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const username = email.trim();
  const needsCode = step === 'verify' || step === 'reset';
  const newPassword = step === 'signup' || step === 'reset' || step === 'temporary';

  function show(next: Step, hint = '') {
    setStep(next);
    setPassword('');
    setCode('');
    setError('');
    setNotice(hint);
    if (next !== 'temporary') setChallenge(undefined);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    setError('');
    try {
      switch (step) {
        case 'login':
        case 'temporary': {
          const next = await signIn(username, password, challenge);
          if (next) {
            setChallenge(next);
            show('temporary', 'Choose a new password to finish signing in.');
          } else {
            onSignedIn();
          }
          break;
        }
        case 'signup': {
          const result = await cognito('SignUp', {Username: username, Password: password, UserAttributes: [{Name: 'email', Value: username}]});
          if (result.UserConfirmed) show('login', 'Your account is ready. Sign in to continue.');
          else show('verify', 'Enter the verification code sent to your email.');
          break;
        }
        case 'verify':
          await cognito('ConfirmSignUp', {Username: username, ConfirmationCode: code.trim()});
          show('login', 'Email verified. Sign in to continue.');
          break;
        case 'forgot':
          await cognito('ForgotPassword', {Username: username});
          show('reset', 'Check your email for a password reset code.');
          break;
        case 'reset':
          await cognito('ConfirmForgotPassword', {Username: username, ConfirmationCode: code.trim(), Password: password});
          show('login', 'Password updated. Sign in with your new password.');
          break;
      }
    } catch (failure) {
      if (step === 'login' && failure instanceof Error && failure.name === 'UserNotConfirmedException') {
        show('verify', 'Verify your email to finish signing in. You can request a new code below.');
      } else if (step === 'login' && failure instanceof Error && failure.name === 'PasswordResetRequiredException') {
        show('forgot', 'Request a reset code to choose a new password.');
      } else {
        setError(message(failure));
      }
    } finally {
      setPending(false);
    }
  }

  async function resend() {
    setPending(true);
    setError('');
    try {
      await cognito('ResendConfirmationCode', {Username: username});
      setNotice('A new verification code has been sent to your email.');
    } catch (failure) {
      setError(message(failure));
    } finally {
      setPending(false);
    }
  }

  return <form onSubmit={submit} aria-label={actions[step]}>
    <label>Email address<input required type="email" autoComplete="username" placeholder="Enter your email"
      readOnly={needsCode || step === 'temporary' || pending} value={email} onChange={e => setEmail(e.target.value)}/></label>
    {notice && <p className="notice" role="status">{notice}</p>}
    {needsCode && <label>{step === 'reset' ? 'Reset code' : 'Verification code'}<input required autoComplete="one-time-code"
      inputMode="numeric" value={code} onChange={e => setCode(e.target.value)}/></label>}
    {(step === 'login' || newPassword) && <label>{newPassword ? 'New password' : 'Password'}
      <input key={step} required type="password" autoComplete={newPassword ? 'new-password' : 'current-password'}
        minLength={newPassword ? 12 : undefined} value={password} onChange={e => setPassword(e.target.value)}/>
      {newPassword && <small>Use at least 12 characters, including uppercase, lowercase, a number and a symbol.</small>}
    </label>}
    <ErrorText error={error}/>
    <button className="btn" disabled={pending || !cognitoEnabled}>{actions[step]} <ArrowRight size={16}/></button>
    {step === 'login' ? <div className="row">
      <button type="button" className="inline" disabled={pending} onClick={() => show('forgot')}>Forgot password?</button>
      <button type="button" className="inline" disabled={pending} onClick={() => show('signup')}>Create account</button>
    </div> : <div className="row">
      {step === 'verify' && <button type="button" className="inline" disabled={pending} onClick={resend}>Resend code</button>}
      <button type="button" className="inline" disabled={pending} onClick={() => show('login')}>Back to sign in</button>
    </div>}
  </form>;
}
