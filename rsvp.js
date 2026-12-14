const form = document.querySelector('#rsvp-form');
const attendance = form.elements.namedItem('Attendance');
const guestCount = form.elements.namedItem('Number attending');
const guestCountField = document.querySelector('#guest-count-field');
const status = document.querySelector('#rsvp-status');
const thanks = document.querySelector('#rsvp-thanks');
const emailLink = document.querySelector('#rsvp-email-link');
const submitButton = form.querySelector('button[type="submit"]');
const endpoint = form.dataset.rsvpApi;
const emailDraftLink = emailLink.getAttribute('href');

function updateGuestCount() {
  const attending = attendance.value === 'Yes';
  guestCountField.hidden = !attending;
  guestCount.disabled = !attending;
  guestCount.required = attending;
  if (attending && !guestCount.value) guestCount.value = '1';
}

form.addEventListener('change', updateGuestCount);
updateGuestCount();

function responses() {
  const answers = Object.fromEntries(new FormData(form));
  if (answers.Attendance === 'No') answers['Number attending'] = '0';
  return answers;
}

emailLink.addEventListener('click', () => {
  const answers = responses();
  const fields = [
    'Name: ' + (answers.Name || ''),
    'Email: ' + (answers.email || ''),
    'Attending: ' + (answers.Attendance || ''),
    'Number attending: ' + (answers['Number attending'] || ''),
    'Note: ' + (answers.Note || ''),
  ];
  emailLink.href = `${emailDraftLink}&body=${encodeURIComponent(fields.join('\r\n'))}`;
});

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (submitButton.disabled) return;
  const answers = responses();
  if (answers._honey) return;

  status.textContent = '';
  submitButton.disabled = true;
  submitButton.textContent = 'Sending…';
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 30000);

  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(answers),
      signal: controller.signal,
    });
    const result = await response.json();
    if (!response.ok || result?.success !== true) {
      throw new Error('Form service did not acknowledge the RSVP');
    }
    form.hidden = true;
    thanks.hidden = false;
    thanks.focus();
  } catch (error) {
    status.textContent = error.name === 'AbortError'
      ? 'The RSVP service didn’t respond in time. Choose “RSVP by email instead” to send your reply.'
      : 'The online RSVP service couldn’t confirm your reply. Choose “RSVP by email instead” to send your reply.';
  } finally {
    clearTimeout(timeout);
    submitButton.disabled = false;
    submitButton.textContent = 'Send RSVP';
  }
});

submitButton.disabled = !endpoint;
