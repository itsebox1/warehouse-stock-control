import {
  EmailAuthProvider,
  TotpMultiFactorGenerator,
  getMultiFactorResolver,
  multiFactor,
  onAuthStateChanged,
  reauthenticateWithCredential,
  reload,
  sendEmailVerification,
  signInWithEmailAndPassword
} from 'https://www.gstatic.com/firebasejs/12.19.0/firebase-auth.js';

function cancelled(message = 'Verification cancelled.') {
  return new DOMException(message, 'AbortError');
}

function requireAccount(auth, user) {
  if (!user || auth.currentUser?.uid !== user.uid) {
    throw cancelled('The signed-in account changed. Sign in again.');
  }
}

function element(tag, text) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  return node;
}

const errors = {
  'auth/invalid-credential': 'The password was not accepted. Try again.',
  'auth/wrong-password': 'The password was not accepted. Try again.',
  'auth/invalid-verification-code': 'That code was not accepted. Enter the current code from your authenticator.',
  'auth/code-expired': 'The verification request expired. Start verification again.',
  'auth/session-expired': 'The verification request expired. Start verification again.',
  'auth/invalid-multi-factor-session': 'The verification request expired. Start verification again.',
  'auth/requires-recent-login': 'Your sign-in expired. Start verification again.',
  'auth/too-many-requests': 'Too many attempts. Wait a while before trying again.',
  'auth/network-request-failed': 'Unable to reach the sign-in service. Check the connection and try again.',
  'auth/operation-not-allowed': 'Authenticator verification is unavailable. Contact your WSC administrator.',
  'auth/mfa-enrollment-not-found': 'The authenticator on this account changed. Start verification again.'
};

function describe(error) {
  return errors[error.code] || error.message || 'Verification failed. Try again.';
}

let questionNumber = 0;

// Each challenge owns its input until submission or cancellation. A changed
// Firebase account, or leaving the page, discards the entire challenge.
function ask(auth, options) {
  const {user, email, title, description, kind, submitLabel, submit, setup, factors = []} = options;
  const id = 'wsc-auth-question-' + (++questionNumber);
  const dialog = element('dialog');
  dialog.setAttribute('aria-labelledby', id);
  dialog.setAttribute('aria-describedby', id + '-description');
  dialog.style.cssText = 'box-sizing:border-box;width:min(92vw,28rem);max-height:85dvh;overflow:auto;border:1px solid #a7bac8;border-radius:12px;padding:1.25rem;background:#f4f7fa;color:#17384d;text-align:left;';
  const form = element('form');
  form.style.cssText = 'display:grid;gap:.8rem;margin:0;';
  const heading = element('h2', title);
  heading.id = id;
  heading.style.margin = '0';
  const instructions = element('p', description);
  instructions.id = id + '-description';
  instructions.style.margin = '0';
  form.append(heading, instructions);
  let factorSelect;
  if (factors.length > 1) {
    const label = element('label', 'Authenticator');
    label.htmlFor = id + '-factor';
    factorSelect = element('select');
    factorSelect.id = label.htmlFor;
    for (const [index, factor] of factors.entries()) {
      factorSelect.add(new Option(factor.displayName || ('Authenticator ' + (index + 1)), factor.uid));
    }
    form.append(label, factorSelect);
  }
  setup?.(form);

  let input;
  if (kind) {
    const password = kind === 'password';
    const label = element('label', password ? 'WSC password' : 'Six-digit verification code');
    label.htmlFor = id + '-answer';
    input = element('input');
    input.id = label.htmlFor;
    input.required = true;
    input.type = password ? 'password' : 'text';
    input.autocomplete = password ? 'current-password' : 'one-time-code';
    input.style.cssText = 'width:100%;box-sizing:border-box;padding:.65rem;font-size:16px;';
    if (password) {
      const username = element('input');
      username.type = 'email';
      username.name = 'username';
      username.autocomplete = 'username';
      username.value = user.email;
      username.hidden = true;
      form.append(username);
    } else {
      input.inputMode = 'numeric';
      input.pattern = '[0-9]{6}';
      input.maxLength = 6;
    }
    form.append(label, input);
  }

  const status = element('p');
  status.setAttribute('role', 'status');
  status.style.margin = '0';
  const actions = element('div');
  actions.style.cssText = 'display:flex;flex-wrap:wrap;gap:.5rem;';
  const confirm = element('button', submitLabel);
  confirm.type = 'submit';
  const cancel = element('button', 'Cancel');
  cancel.type = 'button';
  actions.append(confirm, cancel);
  form.append(status, actions);
  dialog.append(form);
  document.body.append(dialog);

  return new Promise((resolve, reject) => {
    let done = false;
    let busy = false;
    let stopObserving = () => {};
    function finish(callback, value) {
      if (done) return;
      done = true;
      stopObserving();
      window.removeEventListener('pagehide', leave);
      if (input) input.value = '';
      dialog.close();
      dialog.replaceChildren();
      dialog.remove();
      callback(value);
    }
    const leave = () => finish(reject, cancelled());
    const matches = current => user ? current?.uid === user.uid :
      !current || current.email?.toLowerCase() === email.toLowerCase();
    cancel.onclick = leave;
    dialog.addEventListener('cancel', event => {
      event.preventDefault();
      if (!busy) leave();
    });
    window.addEventListener('pagehide', leave, {once: true});
    stopObserving = onAuthStateChanged(auth, current => {
      if (!matches(current)) finish(reject, cancelled('The signed-in account changed.'));
    });
    form.onsubmit = async event => {
      event.preventDefault();
      if (busy || done) return;
      if (!matches(auth.currentUser)) return leave();
      const answer = input?.value || '';
      if (input) input.value = '';
      busy = true;
      confirm.disabled = cancel.disabled = true;
      status.textContent = 'Verifying…';
      try {
        const result = await submit(answer, factorSelect?.value || factors[0]?.uid);
        if (!matches(auth.currentUser)) return leave();
        finish(resolve, result);
      } catch (error) {
        const retry = ['auth/wrong-password', 'auth/invalid-credential', 'auth/invalid-verification-code', 'auth/network-request-failed', 'wsc/email-pending'].includes(error.code);
        if (!retry || done) {
          finish(reject, error.name === 'AbortError' ? error : new Error(describe(error)));
          return;
        }
        status.textContent = describe(error);
        input?.focus();
      } finally {
        busy = false;
        confirm.disabled = cancel.disabled = false;
      }
    };
    dialog.showModal();
    (input || confirm).focus();
  });
}

async function signInAttempt(auth, operation) {
  try {
    return {credential: await operation()};
  } catch (error) {
    if (error.code !== 'auth/multi-factor-auth-required') throw error;
    return {resolver: getMultiFactorResolver(auth, error)};
  }
}

function resolveChallenge(auth, attempt, identity) {
  if (attempt.credential) return attempt.credential;
  const resolver = attempt.resolver;
  const factors = resolver.hints.filter(hint => hint.factorId === TotpMultiFactorGenerator.FACTOR_ID);
  if (!factors.length) {
    throw new Error('This account uses a different verification method. Contact your WSC administrator to restore authenticator access.');
  }
  return ask(auth, {
    ...identity, title: 'Verify your sign-in', kind: 'code', factors, submitLabel: 'Verify',
    description: 'Enter the current WSC code from your authenticator. On iPhone, open Passwords and select your WSC account.',
    submit: (code, factorUid) => resolver.resolveSignIn(TotpMultiFactorGenerator.assertionForSignIn(factorUid, code))
  });
}

export async function authenticateWscAccount(auth, email, password) {
  const attempt = await signInAttempt(auth, () => signInWithEmailAndPassword(auth, email, password));
  return resolveChallenge(auth, attempt, {email});
}

async function verifyPassword(auth, user, description, allowRemember = false) {
  requireAccount(auth, user);
  const key = 'wsc-remember-morning:' + user.uid;
  const supported = allowRemember && window.PasswordCredential && navigator.credentials;
  const attemptPassword = password => signInAttempt(auth, () =>
    reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email, password)));
  let attempt;
  let remember;
  let pending;
  if (supported) {
    try {
      if (localStorage.getItem(key) === 'yes') {
        const saved = await navigator.credentials.get({password:true, mediation:'silent'});
        requireAccount(auth, user);
        if (saved?.type === 'password' && saved.id.toLowerCase() === user.email.toLowerCase()) {
          attempt = await attemptPassword(saved.password);
        }
      }
    } catch (error) {
      if (typeof error.code === 'string' && error.code.startsWith('auth/') && !['auth/wrong-password','auth/invalid-credential'].includes(error.code)) throw error;
    }
  }
  requireAccount(auth, user);
  if (!attempt) attempt = await ask(auth, {
    user, title:'Verify your WSC account', kind:'password', submitLabel:'Continue', description,
    setup(form) {
      if (!supported) return;
      remember = element('input');
      remember.type = 'checkbox';
      const label = element('label');
      label.append(remember, ' Remember my password for morning sign-in on this personal browser profile');
      form.append(label);
    },
    submit: async password => {
      const next = await attemptPassword(password);
      if (remember?.checked) pending = new PasswordCredential({id:user.email, password});
      else if (supported) { try { localStorage.removeItem(key); } catch {} }
      return next;
    }
  });
  requireAccount(auth, user);
  const result = await resolveChallenge(auth, attempt, {user});
  requireAccount(auth, user);
  if (pending) {
    try {
      await navigator.credentials.store(pending);
      requireAccount(auth, user);
      localStorage.setItem(key, 'yes');
    } catch { /* Browser policy can require manual password entry. */ }
  }
  return result;
}

async function verifyEmail(auth, user) {
  if (user.emailVerified) return;
  await ask(auth, {
    user, title: 'Verify your email address', submitLabel: 'I’ve verified my email',
    description: 'Open the verification link sent to ' + user.email + ', then return here to continue.',
    setup: form => {
      const send = element('button', 'Send verification email');
      send.type = 'button';
      const info = element('span');
      info.setAttribute('role', 'status');
      send.onclick = async () => {
        send.disabled = true;
        try {
          requireAccount(auth, user);
          await sendEmailVerification(user);
          info.textContent = 'Verification email sent.';
        } catch (error) {
          info.textContent = describe(error);
          send.disabled = false;
        }
      };
      form.append(send, info);
    },
    submit: async () => {
      await reload(user);
      requireAccount(auth, user);
      if (!user.emailVerified) {
        const error = new Error('Your email is still awaiting verification. Open the link, then try again.');
        error.code = 'wsc/email-pending';
        throw error;
      }
      await user.getIdToken(true);
    }
  });
}

async function prepareAuthenticator(auth, user) {
  const secret = await TotpMultiFactorGenerator.generateSecret(await multiFactor(user).getSession());
  requireAccount(auth, user);
  const {QRCode, QRErrorCorrectLevel} = await import('./vendor/wsc-qrcode.js');
  requireAccount(auth, user);
  const qr = new QRCode(0, QRErrorCorrectLevel.M);
  qr.addData(new URL(secret.generateQrCodeUrl(user.email, 'Warehouse Stock Control')).href);
  qr.make();

  await ask(auth, {
    user, title: 'Set up your authenticator', kind: 'code', submitLabel: 'Confirm setup',
    description: 'Scan the QR code with your iPhone camera and select your WSC account in Passwords. Then enter the code it shows.',
    setup: form => {
      const qrCanvas = element('canvas');
      qrCanvas.setAttribute('role', 'img');
      qrCanvas.setAttribute('aria-label', 'Authenticator setup QR code. A setup key is also available below.');
      qrCanvas.style.cssText = 'max-width:100%;height:auto;justify-self:center;';
      const size = qr.getModuleCount();
      const scale = 4;
      qrCanvas.width = qrCanvas.height = (size + 8) * scale;
      const ctx = qrCanvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = 'white';
        ctx.fillRect(0, 0, qrCanvas.width, qrCanvas.height);
        ctx.fillStyle = 'black';
        for (let row = 0; row < size; row++) {
          for (let col = 0; col < size; col++) {
            if (qr.isDark(row, col)) ctx.fillRect((col+4)*scale, (row+4)*scale, scale, scale);
          }
        }
        form.append(qrCanvas);
      }
      const manual = element('details');
      manual.open = !ctx;
      const key = element('code', secret.secretKey);
      key.style.cssText = 'display:block;overflow-wrap:anywhere;user-select:all;';
      manual.append(element('summary', 'Enter a setup key instead'), element('p', 'In Passwords, open your WSC account, tap Edit, then Set Up Code. Enter this key.'), key);
      form.append(manual);
    },
    submit: code => multiFactor(user).enroll(TotpMultiFactorGenerator.assertionForEnrollment(secret, code), 'WSC authenticator')
  });
}

export async function verifyWscDay(auth, user, {admin}) {
  requireAccount(auth, user);
  let result = await verifyPassword(auth, user, 'Enter the WSC password for ' + user.email + '.', multiFactor(user).enrolledFactors.some(f => f.factorId === TotpMultiFactorGenerator.FACTOR_ID));
  if (admin) {
    await reload(user);
    requireAccount(auth, user);
    await verifyEmail(auth, user);
    requireAccount(auth, user);
    if (!multiFactor(user).enrolledFactors.some(factor => factor.factorId === TotpMultiFactorGenerator.FACTOR_ID)) {
      await prepareAuthenticator(auth, user);
      requireAccount(auth, user);
      result = await verifyPassword(auth, user, 'Authenticator setup is complete. Confirm your sign-in for today with your password and the current authenticator code.');
    }
  }
  requireAccount(auth, user);
  const token = await user.getIdTokenResult(true);
  requireAccount(auth, user);
  if (admin && (token.signInSecondFactor !== TotpMultiFactorGenerator.FACTOR_ID || !user.emailVerified)) {
    throw new Error('Administrator verification was not completed. Start verification again.');
  }
  return result;
}
