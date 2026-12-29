# SanaCare

A responsive health and wellness tracking prototype that brings daily habits, measurements, medicines and recovery notes into one dashboard. The project was rebuilt from saved design references and runs locally with a Node.js API and SQLite.

**[Explore the interactive demo](https://shivam11024210258.github.io/SanaCare/)** · [Run locally](#run-locally) · [Project structure](#project-structure)

> The online demo uses sample data in your browser session. It does not connect to the account backend or a live AI service. Please do not enter personal or medical information.

## Dashboard preview

Desktop dashboard with sample data

![SanaCare desktop dashboard showing daily habits and trends](docs/dashboard.png)

Mobile dashboard with sample data

<img src="docs/mobile.png" alt="SanaCare mobile dashboard" width="330">

## Features

- Daily habit tracking and selectable trend charts
- Weight, sleep, mood and body measurements
- Medicine schedules, meal planning and recovery journal
- Local accounts with separate SQLite records
- A local wellness guide and an optional configured AI connection
- Responsive layout, dark mode, keyboard command menu and undo for supported actions

## Technology

JavaScript · HTML · CSS · Node.js 24 · SQLite

## Project structure

- `frontend/` — application interface and assets
- `backend/` — Node.js API, account management and assistant integration
- `docs/` — browser-only portfolio demo and screenshots
- `START_SANACARE.bat` — Windows launcher

## Project status

This is a portfolio prototype. The full app runs locally. Public deployment, actual email delivery, AI provider integration and real-device camera use require further configuration and testing. It has not received a professional security or clinical review and should not be used for real patient data.

---

# SanaCare setup

This build runs locally or as one Render web service with one persistent disk. It uses Node.js 24, SQLite and Resend for password recovery. Public deployment and live email require your own accounts, a verified email domain and a Render paid web service with a persistent disk. Keep the repository private until you have reviewed the code and assets.

## Run locally

Install Node.js 24, extract the files, and run START_SANACARE.bat. Open http://127.0.0.1:3002. Local mode keeps data in data/account-build and does not send password recovery emails. Do not put real health records into a public service until your deployment, privacy and security review is complete.

## Connect GitHub to Render

1. Create a private GitHub repository and upload the contents of this extracted folder to the repository root. Keep .env and data outside GitHub. The included .gitignore excludes both.
2. In Render, create a Web Service and connect the repository. Choose Node and a paid service that supports a persistent disk. Set build command to `npm install` and start command to `npm start`. Select a unique service name. The generated address is normally https://YOUR-SERVICE-NAME.onrender.com. Check the address Render actually assigns.
3. Add a persistent disk with mount path /var/data. Set SANACARE_DATA_DIR to /var/data/sanacare. A disk is required: without it SQLite files disappear on redeploy. Use one instance only.
4. In Render Environment, set SANACARE_PUBLIC_ORIGIN to the exact HTTPS origin, for example https://YOUR-SERVICE-NAME.onrender.com, without a trailing slash. If you add a custom domain later, update this value to match the address users will use. The app accepts one public origin at a time.
5. Set RESEND_API_KEY and RESEND_FROM as described below. Add them in Render Environment, never in your GitHub repository. Deploy or redeploy after setting them. Render terminates HTTPS at its proxy. This app uses its configured origin to validate requests and sets the Secure flag on session cookies.
6. Visit your HTTPS address. Create a test account using an email inbox you control, add a test measurement, and test password recovery. Check that the old password and old sessions stop working. Restart the service and confirm the measurement remains.

## Configure Resend

1. Create a Resend account and add a domain you control under Domains. Add the DNS records Resend provides at your DNS provider, and wait for verification.
2. Create a sending-access API key limited to that domain. In Render Environment, set RESEND_API_KEY to the key and RESEND_FROM to a verified sender such as SanaCare <hello@your-domain.example>.
3. From SanaCare sign-in, choose Forgot password and use your test address. Check the inbox and spam folder. The link expires after 30 minutes and works once. If delivery fails, inspect Render logs for a generic delivery error and verify your domain, sender and key.

Never put an actual API key into a ZIP, GitHub commit, chat message or screenshot. The sender domain and website domain can be different.

## Backups and restore

The application stores the account registry and separate account databases together under SANACARE_DATA_DIR. Back up the whole directory, not individual databases. Stop the service and wait for it to exit before copying the directory, then keep the copy encrypted and access-controlled in a separate location. Restore to an empty directory while the service is stopped. Start the app with SANACARE_DATA_DIR pointing to the restored directory, then verify sign-in and records. Restore testing was performed locally with disposable data. Render disk snapshots may be useful, but verify the provider's current recovery procedure and test an independent backup for your own deployment. Never overwrite the only existing copy.

## Important limits

This is a rebuilt prototype. Password reset email delivery, a real Render disk, certificates, external AI, and real-device cameras have not been tested against live accounts. Email addresses are not verified at registration. The local guide only answers a small set of common app questions. The application has not received a professional security or clinical review and is not ready for public use with real patient data. Plan appropriate privacy, security, monitoring, recovery and legal review before launch.
