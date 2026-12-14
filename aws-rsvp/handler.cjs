const { SESv2Client, SendEmailCommand } = require('@aws-sdk/client-sesv2');

const MAX_BODY_BYTES = 8192;
const MAX_GUESTS = 100;
const SUBJECT = 'Matt & Bibi | Brisbane celebration RSVP';
const EMAIL_PATTERN = /^[a-z\d!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z\d!#$%&'*+/=?^_`{|}~-]+)*@(?:[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?\.)+[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/i;
const ses = new SESv2Client({ maxAttempts: 1 });

function isEmail(value) {
  return value.length <= 254 && value.indexOf('@') <= 64 && EMAIL_PATTERN.test(value);
}

function jsonResponse(statusCode, body, extraHeaders) {
  return {
    statusCode,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...extraHeaders,
    },
    body: JSON.stringify(body),
  };
}

function errorResponse(statusCode, error, headers) {
  return jsonResponse(statusCode, { success: false, error }, headers);
}

function parseRsvp(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;

  const { Name: name, email, Attendance: attendance, Note: note = '', _honey: honey = '' } = payload;
  if (typeof name !== 'string' || name.length > 120 || !name.trim() || /[\x00-\x1f\x7f]/.test(name)) return null;
  if (typeof email !== 'string' || !isEmail(email.trim())) return null;
  if (attendance !== 'Yes' && attendance !== 'No') return null;
  if (typeof note !== 'string' || note.length > 1000 || honey !== '') return null;

  let guestCount = 0;
  if (attendance === 'Yes') {
    const count = payload['Number attending'];
    guestCount = typeof count === 'string' && /^\d+$/.test(count) ? Number(count) : count;
    if (!Number.isInteger(guestCount) || guestCount < 1 || guestCount > MAX_GUESTS) return null;
  }

  return { name: name.trim(), email: email.trim(), attendance, guestCount, note: note.trim() };
}

exports.handler = async function handler(event) {
  if (event?.requestContext?.http?.method !== 'POST') {
    return errorResponse(405, 'method_not_allowed', { allow: 'POST' });
  }

  const allowedOrigin = process.env.RSVP_ORIGIN;
  if (!allowedOrigin) {
    console.error('RSVP origin configuration is missing');
    return errorResponse(503, 'mail_unavailable');
  }
  if (event.headers?.origin !== allowedOrigin) return errorResponse(403, 'origin_not_allowed');

  const contentType = event.headers?.['content-type']?.split(';', 1)[0].trim().toLowerCase();
  if (contentType !== 'application/json') return errorResponse(415, 'unsupported_media_type');

  if (typeof event.body !== 'string') return errorResponse(400, 'invalid_json');
  const maxEncodedLength = Math.ceil(MAX_BODY_BYTES / 3) * 4;
  const maxBodyLength = event.isBase64Encoded ? maxEncodedLength : MAX_BODY_BYTES;
  if (event.body.length > maxBodyLength) return errorResponse(413, 'body_too_large');

  const body = event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString('utf8') : event.body;
  if (Buffer.byteLength(body, 'utf8') > MAX_BODY_BYTES) return errorResponse(413, 'body_too_large');

  let payload;
  try {
    payload = JSON.parse(body);
  } catch {
    return errorResponse(400, 'invalid_json');
  }

  const rsvp = parseRsvp(payload);
  if (!rsvp) return errorResponse(400, 'invalid_rsvp');

  const sender = process.env.SES_FROM?.trim() ?? '';
  const recipients = (process.env.RSVP_RECIPIENTS ?? '').split(',').map((recipient) => recipient.trim());
  if (!isEmail(sender) || recipients.length > 50 || !recipients.every(isEmail)) {
    console.error('RSVP mail configuration is invalid');
    return errorResponse(503, 'mail_unavailable');
  }

  const message = [
    `Name: ${rsvp.name}`,
    `Email: ${rsvp.email}`,
    `Attending: ${rsvp.attendance}`,
    `Number attending: ${rsvp.guestCount}`,
    '',
    `Note: ${rsvp.note}`,
  ].join('\n');

  try {
    const result = await ses.send(new SendEmailCommand({
      FromEmailAddress: sender,
      Destination: { ToAddresses: recipients },
      ReplyToAddresses: [rsvp.email],
      Content: {
        Simple: {
          Subject: { Data: SUBJECT, Charset: 'UTF-8' },
          Body: { Text: { Data: message, Charset: 'UTF-8' } },
        },
      },
    }));

    if (result.MessageId) return jsonResponse(200, { success: true });
  } catch {
    console.error('RSVP mail could not be sent');
    return errorResponse(502, 'mail_failed');
  }

  console.error('RSVP mail was not acknowledged');
  return errorResponse(502, 'mail_failed');
};
