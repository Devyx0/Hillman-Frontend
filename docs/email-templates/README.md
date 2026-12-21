# Supabase Auth email templates

Branded HTML for the emails Supabase Auth sends (invitations, password resets…). They live in the Supabase
dashboard, not in the app: **Authentication → Emails → Templates**. For each template, paste the subject and the
whole content of its HTML file, then save.

| Supabase template      | Subject                                        | File                   |
|------------------------|------------------------------------------------|------------------------|
| Invite user            | Votre invitation à Hillman Centrale            | `invite.html`          |
| Reset password         | Choisissez un nouveau mot de passe             | `reset-password.html`  |
| Change email address   | Confirmez votre nouvelle adresse courriel      | `change-email.html`    |
| Magic link             | Votre lien de connexion à Hillman Centrale     | `magic-link.html`      |
| Confirm signup         | Confirmez votre adresse courriel               | `confirm-signup.html`  |

Notes

- `{{ .ConfirmationURL }}` is the accept / reset link: keep it in the button and the copy-the-link line.
- The invitation greets the person by first name: the backend sends `first_name` / `last_name` with the invite
  (`{{ .Data.first_name }}`), and falls back to « Bonjour, » without it.
- French first, with a short English paragraph at the bottom.
- The logo is drawn in HTML (no image), so it shows even when the mail client blocks images.
- The sender name and address come from **Authentication → Emails → SMTP Settings**, not from these files. With
  Supabase's built-in sender they still come from `noreply@mail.app.supabase.io`, with a low hourly limit.
