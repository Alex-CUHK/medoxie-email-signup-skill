---
name: medoxie-email-signup
description: Use when the user wants to register a new medoxie.com account via email. This skill automates the live website signup/login modal flow with Playwright and handles email verification code entry.
---

# Medoxie Email Signup

Use this skill when the task is creating a Medoxie account by email on the live site.

## Scope

- Works against live `https://www.medoxie.com` pages.
- Uses browser automation for dynamic Next.js UI and modal-based auth flow.
- Supports manual or scripted verification code input.

## Dependencies

Install once in the skill directory:

- `npm install playwright`
- `npx playwright install chromium`

## Run

```bash
node scripts/register_medoxie_email.mjs --email your-email@example.com --headful
```

With pre-supplied verification code:

```bash
node scripts/register_medoxie_email.mjs --email your-email@example.com --code 123456 --headful
```

## Recommended Workflow

1. Launch in `--headful` mode.
2. The script opens Medoxie and tries auth triggers (`Connect Wallet`, `Login`, `Sign Up`, etc.).
3. It switches to email auth, fills email, and submits.
4. If no `--code` is provided, it prompts in terminal for the verification code.
5. It writes a JSON run report and optional screenshot on errors.

## Options

- `--email <email>` (required)
- `--url <url>` (default `https://www.medoxie.com`)
- `--code <otp>` optional
- `--headful` run visible browser
- `--timeout-ms <ms>` (default `90000`)
- `--out <path>` (default `./medoxie-signup-result.json`)
- `--storage-state <path>` optional Playwright storage state

## Notes

- Keep usage compliant with Medoxie terms.
- This skill is intended for legitimate single-account onboarding.
