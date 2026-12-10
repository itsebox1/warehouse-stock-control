// The lock service supplies fresh WebAuthn options and verifies the returned credential.
export async function platformUnlockAvailable() {
  const api = globalThis.PublicKeyCredential;
  if (!globalThis.isSecureContext || !api?.isUserVerifyingPlatformAuthenticatorAvailable ||
      !api.parseCreationOptionsFromJSON || !api.parseRequestOptionsFromJSON ||
      !api.prototype.toJSON) return false;
  return api.isUserVerifyingPlatformAuthenticatorAvailable().catch(() => false);
}

export async function enrolPlatformPasskey(options, signal) {
  const publicKey = PublicKeyCredential.parseCreationOptionsFromJSON(options);
  publicKey.authenticatorSelection = {
    ...publicKey.authenticatorSelection,
    authenticatorAttachment: 'platform',
    userVerification: 'required'
  };
  const credential = await navigator.credentials.create({publicKey, signal});
  if (!credential) throw new Error('Device unlock setup was cancelled.');
  return credential.toJSON();
}

export async function verifyPlatformPasskey(options, signal) {
  const publicKey = PublicKeyCredential.parseRequestOptionsFromJSON(options);
  if (!publicKey.allowCredentials?.length) throw new Error('Set up device unlock for this WSC account first.');
  publicKey.userVerification = 'required';
  publicKey.allowCredentials = publicKey.allowCredentials.map(credential => ({
    ...credential, transports: ['internal']
  }));
  const credential = await navigator.credentials.get({publicKey, signal});
  if (!credential) throw new Error('Device unlock was cancelled.');
  return credential.toJSON();
}
