const MAX_FAILS = 5;                   
const LOCK_MS = 15 * 60 * 1000;          

function make({ repo, totp, mfaCrypto, recovery, now = Date.now, issuer = 'Haven', required = true,
                pendingMs = 5 * 60 * 1000, replaceMs = 10 * 60 * 1000, recoveryCount = 10 }) {
  const userAad = (id) => `user:${id}`;
  const pendingAad = (id) => `pending:${id}`;
  const isLocked = (u) => !!u.mfa_locked_until && new Date(u.mfa_locked_until).getTime() > now();
  const describe = (secret, email) => ({ secret: totp.formatSecret(secret), otpauthUrl: totp.otpauthUrl({ secret, account: email, issuer }), issuer, account: email });

  function begin(session, userId, stage) { session.pending = { userId: String(userId), stage, expiresAt: now() + pendingMs }; }
  function pending(session, stage) {
    const p = session && session.pending;
    if (!p) return { error: 'none' };
    if (p.expiresAt <= now()) { delete session.pending; return { error: 'expired' }; }
    if (stage && p.stage !== stage) return { error: 'wrong_stage' };
    return { pending: p };
  }

  async function fail(u) {
    const r = await repo.recordMfaFailure(u.user_id, { maxFails: MAX_FAILS, lockMs: LOCK_MS });
    const locked = !!r && !!r.mfa_locked_until && new Date(r.mfa_locked_until).getTime() > now();
    return { reason: locked ? 'locked' : 'invalid', lockedUntil: locked ? r.mfa_locked_until : null };
  }
  const lockedResult = (u) => ({ ok: false, reason: 'locked', lockedUntil: u.mfa_locked_until });

  async function setup(session, u) {
    let secret;
    if (session.pending.secretEnc) secret = mfaCrypto.decrypt(session.pending.secretEnc, pendingAad(u.user_id));
    else { secret = totp.generateSecret(); session.pending.secretEnc = mfaCrypto.encrypt(secret, pendingAad(u.user_id)); }
    return describe(secret, u.email);
  }
  async function enroll(session, u, code) {
    if (isLocked(u)) return lockedResult(u);
    if (!session.pending.secretEnc) return { ok: false, reason: 'no_setup' };
    const secret = mfaCrypto.decrypt(session.pending.secretEnc, pendingAad(u.user_id));
    const step = totp.verify(secret, code, { nowMs: now() });
    if (step === null) return { ok: false, ...(await fail(u)) };
    const codes = recovery.generateSet(recoveryCount);
    const hashes = await Promise.all(codes.map((c) => recovery.hashCode(c)));
    await repo.enableMfa(u.user_id, mfaCrypto.encrypt(secret, userAad(u.user_id)), step, hashes);
    delete session.pending.secretEnc;
    return { ok: true, step, recoveryCodes: codes };
  }

  async function verify(u, code) {
    if (!u.mfa_enabled || !u.mfa_secret_enc) return { ok: false, reason: 'not_enrolled' };
    if (isLocked(u)) return lockedResult(u);
    const secret = mfaCrypto.decrypt(u.mfa_secret_enc, userAad(u.user_id));
    const step = totp.verify(secret, code, { nowMs: now(), lastStep: u.mfa_last_step });
    if (step === null) return { ok: false, ...(await fail(u)) };
    if (!(await repo.acceptStep(u.user_id, step))) return { ok: false, ...(await fail(u)) };   // a parallel request already used this step
    return { ok: true, step };
  }
  async function useRecovery(u, code) {
    if (!u.mfa_enabled) return { ok: false, reason: 'not_enrolled' };
    if (isLocked(u)) return lockedResult(u);
    const rows = await repo.unusedRecoveryHashes(u.user_id);
    let hit = null;
    for (const r of rows) { if (await recovery.verifyCode(code, r.code_hash) && !hit) hit = r; }   // check every code so timing does not reveal which one matched
    if (!hit) return { ok: false, ...(await fail(u)) };
    if (!(await repo.consumeRecoveryCode(hit.code_id, u.user_id))) return { ok: false, ...(await fail(u)) };
    await repo.resetMfaFailures(u.user_id);
    return { ok: true, remaining: await repo.countUnusedRecoveryCodes(u.user_id) };
  }

  async function reauth(u, password, code, verifyPassword) {
    if (!u.mfa_enabled || !u.mfa_secret_enc) return { ok: false, reason: 'not_enrolled' };
    if (isLocked(u)) return lockedResult(u);
    const passwordOk = await verifyPassword(String(password || ''), u.password_hash);
    const secret = mfaCrypto.decrypt(u.mfa_secret_enc, userAad(u.user_id));
    const step = totp.verify(secret, code, { nowMs: now(), lastStep: u.mfa_last_step });
    if (!passwordOk || step === null) return { ok: false, ...(await fail(u)) };   
    if (!(await repo.acceptStep(u.user_id, step))) return { ok: false, ...(await fail(u)) };
    return { ok: true, step };
  }

  async function regenerateCodes(u) {
    const codes = recovery.generateSet(recoveryCount);
    await repo.replaceRecoveryCodes(u.user_id, await Promise.all(codes.map((c) => recovery.hashCode(c))));
    return codes;
  }

  async function beginReplace(session, u) {
    const secret = totp.generateSecret();
    session.replace = { userId: String(u.user_id), secretEnc: mfaCrypto.encrypt(secret, pendingAad(u.user_id)), expiresAt: now() + replaceMs };
    return describe(secret, u.email);
  }
  
  async function confirmReplace(session, u, code) {
    const r = session.replace;
    if (!r || String(r.userId) !== String(u.user_id)) return { ok: false, reason: 'no_replace' };
    if (r.expiresAt <= now()) { delete session.replace; return { ok: false, reason: 'expired' }; }
    if (isLocked(u)) return lockedResult(u);
    const secret = mfaCrypto.decrypt(r.secretEnc, pendingAad(u.user_id));
    const step = totp.verify(secret, code, { nowMs: now() });
    if (step === null) return { ok: false, ...(await fail(u)) };
    await repo.replaceSecret(u.user_id, mfaCrypto.encrypt(secret, userAad(u.user_id)), step);
    delete session.replace;
    return { ok: true };
  }

  return { required, begin, pending, setup, enroll, verify, useRecovery, reauth, regenerateCodes, beginReplace, confirmReplace, MAX_FAILS, LOCK_MS };
}

module.exports = { make, MAX_FAILS, LOCK_MS };
