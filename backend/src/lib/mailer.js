import nodemailer from 'nodemailer'

let cachedTransporter = null

export function getSmtpConfig() {
  const host = String(process.env.SMTP_HOST || '').trim()
  const port = Number(process.env.SMTP_PORT || 465)
  const secure = process.env.SMTP_SECURE !== undefined
    ? String(process.env.SMTP_SECURE).toLowerCase() === 'true'
    : port === 465
  const user = String(process.env.SMTP_USER || '').trim()
  const pass = String(process.env.SMTP_PASS || '').trim()
  const from = String(process.env.SMTP_FROM || (user ? `Sound It DJ <${user}>` : 'Sound It DJ <contact@sounditdj.cloud>')).trim()
  const appBaseUrl = String(process.env.APP_BASE_URL || 'https://sounditdj.cloud').replace(/\/+$/, '')

  return { host, port, secure, user, pass, from, appBaseUrl }
}

export function isSmtpConfigured() {
  const cfg = getSmtpConfig()
  return Boolean(cfg.host && cfg.user && cfg.pass)
}

function getTransporter() {
  if (!isSmtpConfigured()) return null
  if (cachedTransporter) return cachedTransporter
  const cfg = getSmtpConfig()
  cachedTransporter = nodemailer.createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.secure,
    auth: {
      user: cfg.user,
      pass: cfg.pass,
    },
  })
  return cachedTransporter
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function wrapEmailLayout({ title, subtitle, bodyHtml, ctaLabel, ctaUrl, footerNote }) {
  return `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:24px;background:#00101D;font-family:-apple-system,BlinkMacSystemFont,'Inter','Segoe UI',sans-serif;color:#E6EEF8;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;margin:0 auto;background:#061726;border:1px solid #163047;border-radius:16px;overflow:hidden;">
    <tr>
      <td style="padding:28px 32px;border-bottom:1px solid #163047;background:#04121F;">
        <div style="font-size:18px;font-weight:700;letter-spacing:0.06em;color:#FAE1AF;">SOUND IT DJ</div>
        <div style="font-size:12px;color:#95CDFB;margin-top:4px;">${escapeHtml(subtitle)}</div>
      </td>
    </tr>
    <tr>
      <td style="padding:32px;">
        <h1 style="margin:0 0 14px;font-size:22px;font-weight:700;color:#FFFFFF;">${escapeHtml(title)}</h1>
        <div style="font-size:14px;line-height:1.65;color:#C2D4E8;">${bodyHtml}</div>
        ${
          ctaLabel && ctaUrl
            ? `<div style="margin:28px 0 12px;">
                <a href="${escapeHtml(ctaUrl)}" style="display:inline-block;padding:13px 26px;background:#FAE1AF;color:#00101D;text-decoration:none;font-weight:700;font-size:14px;border-radius:10px;">
                  ${escapeHtml(ctaLabel)}
                </a>
              </div>`
            : ''
        }
        ${
          ctaUrl
            ? `<p style="margin:14px 0 0;font-size:12px;color:#7E9AB7;word-break:break-all;">Or open this link in your browser:<br><a href="${escapeHtml(ctaUrl)}" style="color:#95CDFB;">${escapeHtml(ctaUrl)}</a></p>`
            : ''
        }
      </td>
    </tr>
    <tr>
      <td style="padding:18px 32px;border-top:1px solid #163047;font-size:12px;color:#7E9AB7;background:#04121F;">
        ${escapeHtml(footerNote || 'Questions? Reach us at contact@sounditdj.cloud')}
      </td>
    </tr>
  </table>
</body>
</html>`
}

export async function sendVerificationEmail({ to, name, token }) {
  const transporter = getTransporter()
  if (!transporter) {
    return { sent: false, reason: 'smtp_not_configured' }
  }
  const cfg = getSmtpConfig()
  const verifyUrl = `${cfg.appBaseUrl}/verify-email?token=${encodeURIComponent(token)}`
  const displayName = escapeHtml(name || 'DJ')

  const html = wrapEmailLayout({
    subtitle: 'Confirm your email address',
    title: `Welcome to Sound It DJ, ${name || 'DJ'}`,
    bodyHtml: `
      <p style="margin:0 0 12px;">Thanks for creating your account on <strong>sounditdj.cloud</strong>.</p>
      <p style="margin:0;">Please confirm your email address using the button below. Once verified, we will send your welcome email and you can sign right into the desktop app.</p>
    `,
    ctaLabel: 'Confirm Email Address',
    ctaUrl: verifyUrl,
    footerNote: 'This link expires in 24 hours. Need help? Email contact@sounditdj.cloud.',
  })

  await transporter.sendMail({
    from: cfg.from,
    to,
    replyTo: 'contact@sounditdj.cloud',
    subject: 'Confirm your Sound It DJ account',
    text: `Hi ${displayName},\n\nThanks for signing up on sounditdj.cloud.\nConfirm your email address by visiting:\n${verifyUrl}\n\nThis link expires in 24 hours.\n`,
    html,
  })

  return { sent: true, verifyUrl }
}

export async function sendWelcomeEmail({ to, name }) {
  const transporter = getTransporter()
  if (!transporter) {
    return { sent: false, reason: 'smtp_not_configured' }
  }
  const cfg = getSmtpConfig()
  const downloadUrl = `${cfg.appBaseUrl}/download`

  const html = wrapEmailLayout({
    subtitle: 'Your account is confirmed',
    title: `You are ready to spin, ${name || 'DJ'}`,
    bodyHtml: `
      <p style="margin:0 0 12px;">Your email has been confirmed and your <strong>Sound It DJ</strong> account is now active.</p>
      <p style="margin:0 0 12px;">You can now download the Mac or Windows desktop app and sign in with your verified email and password to sync your library, cue points, beatgrids, and cloud tools.</p>
      <ul style="margin:12px 0;padding-left:18px;color:#C2D4E8;">
        <li>Retina-HD 3-Band, RGB &amp; Blue waveforms</li>
        <li>Automatic BPM, musical key &amp; beatgrid analysis</li>
        <li>Rekordbox, Serato, Traktor, VirtualDJ &amp; USB CDJ export</li>
      </ul>
    `,
    ctaLabel: 'Download Desktop App',
    ctaUrl: downloadUrl,
    footerNote: 'Support & feedback: contact@sounditdj.cloud',
  })

  await transporter.sendMail({
    from: cfg.from,
    to,
    replyTo: 'contact@sounditdj.cloud',
    subject: 'Welcome to Sound It DJ — Account Confirmed',
    text: `Welcome to Sound It DJ, ${name || 'DJ'}!\n\nYour email is confirmed. Download the desktop app at:\n${downloadUrl}\n\nThen open Sound It DJ and sign in with your email and password.\n\nSupport: contact@sounditdj.cloud\n`,
    html,
  })

  return { sent: true }
}
