import nodemailer from 'nodemailer';
import { config } from './config.js';

let transport;
export const sentMail = [];

export function mailer() {
  if (!transport) {
    if (config.smtpUrl === 'json') transport = nodemailer.createTransport({ jsonTransport: true });
    else if (config.smtpUrl) transport = nodemailer.createTransport(config.smtpUrl);
  }
  return transport;
}

export async function sendMail(msg) {
  const t = mailer();
  if (!t) throw new Error('SMTP_URL is not set, so emails cannot be sent.');
  const info = await t.sendMail({ from: config.mailFrom, ...msg });
  if (config.smtpUrl === 'json') sentMail.push(JSON.parse(info.message));
  return info;
}
