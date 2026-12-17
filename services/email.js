const nodemailer = require('nodemailer');

function configured() {
  return Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);
}

function createTransport() {
  if (!configured()) return null;
  return nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT || 587),
    secure: String(process.env.SMTP_SECURE).toLowerCase() === 'true',
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
  });
}

async function sendPossibleMatch(email, lostReport, foundReport) {
  const transport = createTransport();
  if (!transport) return { sent: false, reason: 'SMTP_NOT_CONFIGURED' };
  const appUrl = process.env.APP_URL || 'http://localhost:3000';
  const reportLink = appUrl + '/#matches';
  const text = [
    'A possible match was detected in FindIt.',
    '',
    'Your lost item: ' + lostReport.name,
    'Possible found item: ' + foundReport.name,
    'Description: ' + foundReport.description,
    'Found location: ' + foundReport.location,
    'Found date: ' + foundReport.date,
    '',
    'This is a possible match, not a confirmed recovery.',
    'Open FindIt to view the report and contact the finder:',
    reportLink
  ].join('\n');

  await transport.sendMail({
    from: process.env.SMTP_FROM || process.env.SMTP_USER,
    to: email,
    subject: 'Possible match found for ' + lostReport.name,
    text
  });
  return { sent: true };
}

module.exports = { configured, sendPossibleMatch };
