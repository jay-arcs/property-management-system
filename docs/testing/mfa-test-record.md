# MFA (Step C) Test Record

**Project:** Property Rental and Property Management System ("Haven")
**Recorded:** 2 December 2026
**Scope:** Multi-factor authentication (TOTP) browser screens (Steps C1 to C5) and the final verification (C6).
**Tester:** the project owner, on their own PC. The assistant could not see the PC, so every result marked "Passed" below is what the tester reported back after running the steps.

## How to read this record

| Result | Meaning |
|---|---|
| **Passed** | The tester ran the steps and reported the expected outcome. |
| **Passed (count)** | An automated test was run by the tester and the printed totals were reported. |
| **Observation** | Something noticed during testing that is not a failure of the expected result. |
| **Not run** | Not performed. Nothing is claimed. |

**Environment (as known).** Windows, VS Code, Windows PowerShell, Node.js and a local PostgreSQL server. Authenticator: Google Authenticator on the tester's phone. The PostgreSQL version and the browser name and version were **not recorded** during these tests. Application setting during tests: `MFA_REQUIRED=false`, except where noted (C3 phone enrollment, C5 re-enrollment and the C6 automated run used `true` for that run only).

**Test accounts.** `qa.admin@demo.test` (administrator, enrolled; its secret is kept only in the git-ignored file `tests/.mfa-secrets.json`) and `mfa.phone.test@demo.test` (tenant, enrolled on the tester's phone). Demo accounts were not enrolled.

---

## 1. Delivery and integrity checks

Each change was delivered as a ZIP of whole files. After copying, the tester compared the SHA-256 hash with the hash computed by the assistant, ran `node --check` on the files, and looked at `git diff --stat`.

| ID | Feature | Steps | Expected | Actual (as reported) | Result | Evidence |
|---|---|---|---|---|---|---|
| MFA-D1 | C1: `api.js`, `ui.js`, `app.css` | Replace files; `Get-FileHash`; `node --check` (api, ui); `git diff --stat` | Hashes match; no syntax output; only 3 files changed | All three hashes matched; no `node --check` output; 3 files, 130 insertions, 6 deletions | Passed | Commit `b284c09`; hashes start `5391E08D`, `7B787CF9`, `0D963DA1` |
| MFA-D2 | C2: `login.js` | Replace file; hash; `node --check`; `git diff --stat` | Hash matches; 1 file changed | Hash matched; no output; 145 insertions, 34 deletions | Passed | Hash starts `C17ABF17`; commit made (hash not shown to the assistant) |
| MFA-D3 | C3: `login.js` | Replace file; hash; `git diff --stat` | Hash matches; 89 insertions, 9 deletions | Hash matched; 89 insertions, 9 deletions. The `node --check` that was pasted ran against an older temp copy, so it is **not counted**. | Passed (hash and diff only) | Hash starts `74415070`; commit made (hash not shown) |
| MFA-D4 | C4: `account.js`, `app.js` | Replace files; hashes; `node --check` both; `git diff --stat` | Hashes match; 105 insertions, 4 deletions | Both hashes matched; no output; 105 insertions, 4 deletions | Passed | Commit `75e62ad`; hashes start `90C3CE30`, `64FD16D6` |
| MFA-D5 | C5: `routes/admin.js`, `pages/admin.js` | Replace files; hashes; `node --check` both; `git diff --stat` | Hashes match; 25 insertions, 6 deletions | Both hashes matched; no output; 25 insertions, 6 deletions | Passed | Commit `94d1436`; hashes start `D3F60DBC`, `B1DC2740` |

## 2. Step C1: foundation (browser)

| ID | Feature | Preconditions | Steps | Expected | Actual (as reported) | Result |
|---|---|---|---|---|---|---|
| MFA-C1-1 | Normal sign-in unchanged | C1 applied; hard refresh | Sign in as manager; open dashboard | Dashboard opens; no console errors | "No errors" | Passed |
| MFA-C1-2 | Existing dialog unchanged | Signed in | Properties, Add property | Dialog looks as before | "It looks as it is before" | Passed |
| MFA-C1-3 | Wrong password message | Signed out | Wrong password | "Invalid email or password.", not "session expired" | "It works" | Passed |
| MFA-C1-4 | Real expiry still logs out | Two tabs signed in | Sign out in tab B; click Leases in tab A | Sign-in page with "session expired" | "It works" | Passed |
| MFA-C1-5 | Wrong-code 401 keeps session | Signed in | Console call to `/api/auth/mfa/recovery` with a bad code | Status 401, code `MFA_NOT_PENDING`; still signed in | `401 'MFA_NOT_PENDING'`; "Yes still signed in" | Passed |
| MFA-C1-6 | 401 without a code logs out | Signed out elsewhere | Console `GET /api/dashboard` | `401 null`; sign-in page | `401 null`; "Yes" | Passed |
| MFA-C1-7 | `formDialog` `extra` option | Signed in | Console test dialog with `extra` | Hello, then extra block, then field | "Shows the Hello, then the Extra Block, then the field A" | Passed |
| MFA-C1-8 | New CSS loaded | Signed in | Console check for `.recovery-grid` | `true` | "True" | Passed |

## 3. Step C2: sign-in code and recovery-code steps

| ID | Feature | Preconditions | Steps | Expected | Actual (as reported) | Result |
|---|---|---|---|---|---|---|
| MFA-C2-A | Normal sign-in and wrong password unchanged | `MFA_REQUIRED=false` | Sign in as manager; then a wrong password | Dashboard; correct error message | "Works properly" | Passed |
| MFA-C2-B | Authenticator code step | `qa.admin` enrolled; code printed from secret file | Sign in; wrong code; correct code | Wrong code: error, same screen. Correct code: signed in | "Works properly" | Passed |
| MFA-C2-C | Recovery-code step | `qa.admin` recovery codes | Short code; then a valid recovery code | Short code: message. Valid code: signed in | "Works properly" | Passed |
| MFA-C2-D | Pending sign-in expiry | Wait on code screen | Enter a code after the pending session expires | Return to password step with expiry message | Not run at C2. Later run as **MFA-C6-G3-5**. | See C6 |

## 4. Step C3: first-time setup and recovery codes

| ID | Feature | Preconditions | Steps | Expected | Actual (as reported) | Result |
|---|---|---|---|---|---|---|
| MFA-C3-1 | Enrollment with a real authenticator | New test user; `MFA_REQUIRED=true` for this test; Google Authenticator | Sign in; scan QR; enter 6-digit code | Setup screen shows QR; code accepted; recovery codes shown | QR scanned; the app gave a code; code accepted; recovery codes shown | Passed |
| MFA-C3-2 | Continue gated by checkbox | On recovery-codes screen | Look at button before ticking | Continue disabled until box ticked | "Yes" | Passed |
| MFA-C3-3 | After Continue | Box ticked | Press Continue | App opens; temporary password must be changed | "Yes, after that it required me to change my password" | Passed |
| MFA-C3-4 | Second sign-in needs code | Test user enrolled | Sign out; sign in | Code requested; phone code accepted | "Yes" | Passed |
| MFA-C3-5 | Code changes every 30 seconds | Authenticator open | Watch the app | New code about every 30 seconds | "It's working properly" | Passed |
| MFA-C3-6 | Download recovery codes | Recovery-codes screen | Download as text file | File saved | "I downloaded all the recovery codes" | Passed |
| MFA-C3-7 | Copy all | Recovery-codes screen | Copy all | Codes on clipboard | Not reported separately | Not run |

## 5. Step C4: Account page MFA card

| ID | Feature | Preconditions | Steps | Expected | Actual (as reported) | Result |
|---|---|---|---|---|---|---|
| MFA-C4-A | MFA card | Test user enrolled | Sign in; open Account | Card shows status, date and recovery codes left; other cards intact | "Works properly" | Passed |
| MFA-C4-B | Wrong password in a sensitive dialog | Account page | Create new recovery codes with a wrong password | Error in dialog; user stays signed in | "Works properly" | Passed |
| MFA-C4-C | Create new recovery codes | Account page | Correct password and fresh code; save codes; tick box; Done | New codes shown once; Done disabled until box ticked; card refreshes | "Works properly" | Passed |
| MFA-C4-C-OBS | Closing the codes dialog early | New-codes dialog open, box not ticked | Press Esc twice; click the X | (Design aim: stay open until saved) | Esc pressed twice, and the X, closed the dialog. The first Esc is blocked, a second one is not (browser behaviour). | **Observation** (see section 9) |
| MFA-C4-D | Replace authenticator | Test account enrolled (after C5 recovery) | Replace authenticator; scan; confirm new code | New authenticator works; old one refused | "Works properly" | Passed |
| MFA-C4-E | Low recovery-codes message | A few codes left | Sign in with a recovery code | Red message about codes left | "Works properly" | Passed |

## 6. Step C5: administrator Reset MFA

| ID | Feature | Preconditions | Steps | Expected | Actual (as reported) | Result |
|---|---|---|---|---|---|---|
| MFA-C5-A | Badges and buttons | Signed in as `qa.admin` | Open Users | MFA on/off badges; Reset MFA on other users with MFA; none on yourself | "Works properly" | Passed |
| MFA-C5-B | Wrong password in Reset MFA dialog | Reset MFA dialog | Wrong password and code | Error in dialog; admin stays signed in | "Works properly" | Passed |
| MFA-C5-C | Real reset | Reset MFA on `mfa.phone.test` | Correct password and fresh code | User's MFA reset; audit entry | "Works properly" | Passed |
| MFA-C5-D | Re-enroll after reset | `MFA_REQUIRED=true` for this test | Sign in as test user; scan QR; save codes | Setup screen; enrollment works | "Works properly" | Passed |
| MFA-C5-E | Unlock for an MFA lock | 5 wrong codes on test user | Admin opens Users; click Unlock | MFA locked badge and Unlock button; user can sign in after | "Works properly" | Passed |
| MFA-C5-F | Admin resets another administrator | A spare administrator enrolled | Admin A resets admin B | Reset succeeds with safeguards | Skipped by the tester | **Not run (optional)** |

## 7. Step C6: final verification

| ID | Feature | Preconditions | Steps | Expected | Actual (as reported) | Result |
|---|---|---|---|---|---|---|
| MFA-C6-G1 | No secrets tracked in Git | Project folder | `git ls-files` for `.env`, `tests/.mfa-secrets.json`, `uploads`, `backups` | Nothing printed | "No output" | Passed |
| MFA-C6-G1b | Database password | `roles.sql` holds a placeholder password | Change the real `pms_app` password | Real password differs from the file | "I already changed my password with my own words" | Passed (tester statement) |
| MFA-C6-G2a | Full automated MFA test | Server with `MFA_REQUIRED=true`, rate limits raised; test file in sync with database | `node tests/smoke-mfa.js` | All checks pass | **103 passed, 0 failed** | Passed (count) |
| MFA-C6-G2b | Secret scan of server console | Console log of the run above | `Select-String` for `otpauth\|secret\|recovery code` | Nothing printed | "Nothing printed" | Passed |
| MFA-C6-G3-1 | Password alone opens nothing | Pending sign-in | Open `/api/dashboard` and `/app.html#/dashboard` in a new tab | Refused; sign-in page | Reported as passed | Passed |
| MFA-C6-G3-2 | Session cookie flags and storage | Signed in | DevTools cookies and storage | `pms.sid` HttpOnly, SameSite Lax; no secrets in storage | Reported as passed | Passed |
| MFA-C6-G3-3 | MFA status answer has no secrets | Signed in | Network tab, `status` response | Only status fields | Reported as passed | Passed |
| MFA-C6-G3-4 | Replay protection | Enrolled account | Reuse a code within 30 seconds | Refused until the code changes | Reported as passed | Passed |
| MFA-C6-G3-5 | Pending sign-in expiry | Server with a 20-second expiry | Wait 30 seconds on the code screen; enter a valid code | Back to password step with expiry message | Reported as passed | Passed |

Checks C6-G3-1 to C6-G3-5 were reported together as "all five passed", without a separate observation per check.

## 8. Test-environment issue found during C6

| ID | What happened | Cause | Fix | Result |
|---|---|---|---|---|
| MFA-C6-ENV-1 | The first run of `smoke-mfa.js` stopped at its first sign-in: "401 That code is not correct". | The secret saved in `tests/.mfa-secrets.json` for `qa.admin` differed from the one in the database. The cause of the difference is **not confirmed**. | The file was re-synced from the database (a backup copy of the file was kept). The test was then re-run. | Resolved. Re-run: 103 passed, 0 failed. No application defect. |

## 9. Observations and design notes

| ID | Note | Status |
|---|---|---|
| OBS-1 | The "new recovery codes" dialog can be closed by a second Esc press or the X before the codes are saved. Codes are then lost, but the signed-in user can create new ones. | Accepted limitation. An optional "reopen if unsaved" change was offered and not applied. |
| OBS-2 | Signing in with a recovery code does not allow replacing the authenticator (that needs a current code). The recovery path for a lost phone is an administrator reset. | By design. The reset path was exercised in MFA-C5-C and MFA-C5-D. |
| OBS-3 | Before C5, the Users page could not unlock a user locked by wrong MFA codes. | Fixed in C5 and checked in MFA-C5-E. |
| OBS-4 | Before C5, the admin MFA reset returned a 401 without an error code, which would sign the admin out on a mistyped password. | Fixed in C5 and checked in MFA-C5-B. |
| OBS-5 | PowerShell shows "NativeCommandError" for the harmless Node message `injected env ... from .env`. | Harmless display issue. |

## 10. Assistant pre-delivery checks (stand-in tests)

Before each delivery the assistant ran automated browser or Node tests in its own sandbox, against **stand-in servers**, not the real application. They are listed only to show what was checked before delivery. They are **not evidence about the real system**.

| Delivery | What was run | Result reported by the assistant |
|---|---|---|
| C2 | Login page browser tests | 31 of 31 checks passed |
| C3 | Setup and recovery-codes browser tests, plus C2 regression | 38 of 38, and C2 31 of 31 |
| C4 | Account page browser tests | 40 of 40 |
| C5 | Backend route tests (stand-in router, database and bcrypt) and Users page browser tests | 15 of 15 and 29 of 29 |

## 11. Results from earlier work (not re-run in this session)

These were reported in the project handover report from the previous development session and are **not re-run or re-verified here**: `unit-mfa.js` 37 passed; `unit-mfa-flow.js` 29 passed; `smoke-mfa.js` 103 passed and expiry run 3 passed; `smoke-properties.js` 23 passed; `smoke-leasing.js` 49 passed; `smoke-finance.js`, `smoke-ops.js`, `smoke-admin.js` and `smoke-contracts.js` "all passed" (exact counts not recorded).

## 12. Not run

- Admin resets another administrator (MFA-C5-F, optional).
- Automated accessibility scan and screen-reader test of the MFA screens.
- HTTPS and the `Secure` cookie flag (the application is tested over plain HTTP on localhost).
- Backup and restore (next phase).
- Re-running the other smoke tests and unit tests in this session.
