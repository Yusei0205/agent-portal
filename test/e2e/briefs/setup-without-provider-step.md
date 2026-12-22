# First-run setup without the provider step

Written by the builder for the tester. Describe behaviour, not code. No tests here.

## Who and where

The first person to open a fresh portal (no users yet), at the root URL.

## Flow

1. Pick where the portal runs (local or server/cloud).
2. Create the admin account.
3. Check the summary and press "Finish setup".

## Expected

- No step asks for a model provider, API key or AWS region. Local and cloud both show Deploy, Account, Confirm.
- There is no secret ARN/SSM path or S3 step. For cloud only, the summary names the environment variables that set the secret key and storage, and says to restart.
- The summary says the provider is chosen next under Settings › Model provider, and Demo mode is on until then.
- After finishing, the person is signed in on Settings › Model provider with a "Setup is done" note.
- The note stays after a reload of that address and is absent when Settings is opened from the menu.
- The portal's provider is Demo until changed.

## Ways it could go wrong

- Password under 10 characters or an invalid email: setup is refused with a message.
- A second visitor after setup: sees sign-in, not the wizard.

## Out of reach for E2E

Signing in to a real provider (Anthropic, Bedrock, Kiro).
