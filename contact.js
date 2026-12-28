"use strict";

// Paste the access key from https://web3forms.com between the quotes to switch the form on.
// Messages go to whichever inbox the key was sent to. The key is safe to be public.
const WEB3FORMS_KEY = "5d331811-6153-46f0-99bf-01f760fb6875";

document.getElementById("contact-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.target;
  const button = form.querySelector("button");
  const status = document.getElementById("contact-status");
  if (!WEB3FORMS_KEY) {
    status.textContent = "This form isn't switched on yet, so your message wasn't sent.";
    return;
  }

  const { name, email, message, botcheck } = form.elements;
  button.disabled = true;
  status.textContent = "Sending…";
  try {
    const response = await fetch("https://api.web3forms.com/submit", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({
        access_key: WEB3FORMS_KEY, subject: "New message from UFO King", from_name: "UFO King",
        name: name.value, email: email.value, message: message.value, botcheck: botcheck.checked,
      }),
    });
    const result = await response.json();
    if (!response.ok || !result.success) throw new Error(result.message || `HTTP ${response.status}`);
    form.reset();
    status.textContent = "Message sent. Thanks for getting in touch!";
  } catch (err) {
    console.error(err);
    status.textContent = "Your message didn't send. Check your connection and try again.";
  } finally {
    button.disabled = false;
  }
});

document.getElementById("contact-toggle").addEventListener("click", ({ currentTarget }) => {
  const form = document.getElementById("contact-form");
  form.hidden = !form.hidden;
  currentTarget.setAttribute("aria-expanded", !form.hidden);
});
