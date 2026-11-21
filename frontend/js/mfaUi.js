// Pieces shared by the sign-in screens and the Account page: QR + manual key, and the one-time recovery codes.
import { h, toast } from './ui.js';
import { icon } from './icons.js';

export async function copyText(text, okMessage) {
  try { await navigator.clipboard.writeText(text); toast(okMessage); }
  catch { toast('Could not copy automatically. Select the text and copy it yourself.', 'error'); }
}

// The scan-or-type block used when turning MFA on and when replacing an authenticator
export function qrBlock(info) {
  return h('div', null,
    h('img', { class: 'qr', src: info.qrDataUrl, width: '200', height: '200', alt: `QR code that adds ${info.issuer} to your authenticator app` }),
    h('details', { class: 'manual-key' },
      h('summary', null, "Can't scan? Enter the key by hand"),
      h('p', { class: 'muted', style: 'margin:.5rem 0' }, `In your authenticator app choose "Enter a setup key". Use "${info.account}" as the account name, keep the type as "time based", and type this key:`),
      h('code', { class: 'secret', 'aria-label': 'Setup key' }, info.secret),
      h('button', { type: 'button', class: 'btn btn-secondary btn-sm', onClick: () => copyText(info.secret.replace(/\s/g, ''), 'Setup key copied.') }, 'Copy key')));
}

// The ten recovery codes, with copy and download. They are only ever shown once.
export function recoveryCodesBlock(codes, accountLabel) {
  const text = `${accountLabel} recovery codes\nCreated ${new Date().toLocaleString('en-PH')}\n\nEach code works once. Keep this file somewhere safe, away from your password.\n\n${codes.join('\n')}\n`;
  const download = () => {
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
    const a = h('a', { href: url, download: 'recovery-codes.txt' });
    document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return h('div', null,
    h('ol', { class: 'recovery-grid', 'aria-label': 'Your recovery codes' }, codes.map((c) => h('li', null, h('code', null, c)))),
    h('div', { class: 'btn-row' },
      h('button', { type: 'button', class: 'btn btn-secondary btn-sm', onClick: () => copyText(codes.join('\n'), 'Recovery codes copied.') }, 'Copy all'),
      h('button', { type: 'button', class: 'btn btn-secondary btn-sm', onClick: download }, icon('download', { size: 16 }), 'Download as a text file')));
}
