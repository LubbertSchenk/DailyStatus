# DailyStatus

DailyStatus is a private, self-hosted daily journal. Select a day in a year-at-a-glance calendar, choose a mood color, write a short reflection, and optionally attach up to five photos.

It uses a small Node.js server and stores entries in `data.json`, so there is no database or third-party account to configure.

## Features

- Full-year calendar view with previous, current, and next-year navigation
- Eight mood levels, from "Rough" to "Lovely"
- Daily notes with a 1,200-character limit
- Up to five photos per day
- Automatic image resizing and JPEG conversion
- Password-protected access
- 30-day login sessions
- Local JSON storage
- Responsive desktop and mobile interface
- Security headers, login rate limiting, request size limits, and input validation

## Requirements

- Node.js 18 or newer
- A browser with support for the HTML `<dialog>` element

No npm dependencies are required.

## Quick Start

1. Clone the repository:

   ```bash
   git clone https://github.com/LubbertSchenk/DailyStatus.git
   cd DailyStatus
   ```

2. Create a password hash:

   ```bash
   node server.mjs --hash-password "replace-with-a-strong-password"
   ```

3. Copy the environment template and add the generated hash:

   ```bash
   cp .env.example .env
   ```

   Your `.env` file should contain:

   ```dotenv
   DAILYSTATUS_PASSWORD_HASH=scrypt$...
   SESSION_SECRET=replace-with-a-long-random-value
   ```

   To generate a session secret, run:

   ```bash
   node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
   ```

4. Start the server:

   ```bash
   node server.mjs
   ```

5. Open <http://127.0.0.1:4173> and sign in.

The server listens on `127.0.0.1` by default, so it is not exposed outside the local machine unless you change `HOST`, use a tunnel, or put it behind a reverse proxy.

## Configuration

Configuration can be placed in a `.env` file or supplied as environment variables.

| Variable | Default | Description |
| --- | --- | --- |
| `DAILYSTATUS_PASSWORD_HASH` | Required | Recommended password storage format. Generate it with `node server.mjs --hash-password "your-password"` |
| `DAILYSTATUS_PASSWORD` | Empty | Plain-text password fallback for quick local testing. The hash option is recommended. |
| `SESSION_SECRET` | Built-in development key | Long random secret used to sign login sessions. Set this for a public deployment. |
| `HOST` | `127.0.0.1` | Network interface to bind |
| `PORT` | `4173` | HTTP port |
| `TRUST_PROXY` | `false` | Set to `1` or `true` only when running behind a trusted HTTPS reverse proxy |

At least one password option must be configured. The server refuses to start if neither `DAILYSTATUS_PASSWORD_HASH` nor `DAILYSTATUS_PASSWORD` is set.

## Running as a Service

For a desktop Mac, run it in a terminal:

```bash
node server.mjs
```

For a server that should keep running after you log out, use a process manager such as [systemd](https://systemd.io/), [PM2](https://pm2.keymetrics.org/), or macOS `launchd`.<br>We recommend PM2 for this step because it is lightweight and easy to configure for first time users.

## Nginx Reverse Proxy

An example Nginx configuration is included in `dailystatus.conf`.

Before using it:

1. Replace `subdomain.domain.extension` with your domain.
2. Update the HTTP or HTTPS/TLS sections for your server.
3. Set `TRUST_PROXY=1` in `.env`.
4. Enable HTTPS and set `SESSION_SECRET` to a long random value.

Keep Node.js bound to `127.0.0.1` when Nginx proxies to it.

## Data Storage

Entries are stored in `data.json`:

```json
{
  "entries": {
    "2027-01-01": {
      "mood": 6,
      "note": "A calm and productive start.",
      "photos": []
    }
  }
}
```

The frontend limits entries to:

- Mood values from `0` to `7`
- Notes up to 1,200 characters
- Five photos per day
- Maximum 3 MB per photo after encoding validation

Backing up `data.json` protects both journal text and embedded photo data. For an internet-facing deployment, also back up `.env` securely and never publish it.

## Project Files

| File | Purpose |
| --- | --- |
| `server.mjs` | Node.js HTTP server, authentication, API, and JSON storage |
| `index.html` | Journal and calendar interface |
| `login.html` | Password login page |
| `app.js` | Calendar rendering and browser-side interactions |
| `data.json` | Stored daily entries |
| `.env.example` | Environment configuration template |
| `dailystatus.conf` | Example Nginx reverse-proxy configuration |
| `styles.css` | Standalone stylesheet |
| `LICENSE` | MIT license |

## Security Notes

- The password is hashed with `scrypt` when `DAILYSTATUS_PASSWORD_HASH` is used.
- Login attempts are limited to five failures per IP during a 15-minute window.
- Sessions expire after 30 days.
- Session cookies are HTTP-only and use `SameSite=Lax`.
- Session cookies use `Secure` automatically for HTTPS requests.
- API and page access requires authentication.
- Journal data is not encrypted in `data.json`; protect the host and backups appropriately.

## AI Usage

There is AI used in this project. Please note that the code is reviewed by humans and tested by humans for bugs and security reasons.

## Version Number

This version is **V1.0.0**

## License

This project is licensed under the [MIT License](LICENSE).
