# FindIt - Lost & Found Portal

A vanilla HTML/CSS/JavaScript frontend with an Express, SQLite, Socket.IO, Multer and Nodemailer backend.

## Install

```bash
npm install
cp .env.example .env
npm start
```

Open `http://localhost:3000`.

## Environment variables

Copy `.env.example` to `.env` and configure:

- `PORT`: HTTP port (default `3000`)
- `SESSION_SECRET`: Long random session secret
- `APP_URL`: Public application URL
- `SMTP_HOST`: SMTP server host
- `SMTP_PORT`: SMTP server port
- `SMTP_SECURE`: `true` for implicit TLS, otherwise `false`
- `SMTP_USER`: SMTP account username
- `SMTP_PASS`: SMTP account password or Gmail App Password
- `SMTP_FROM`: Optional sender header

## Gmail SMTP

1. Enable 2-Step Verification on the Gmail account.
2. Create a Gmail App Password.
3. Set `SMTP_USER` to the Gmail address.
4. Set `SMTP_PASS` to the App Password.
5. Use `SMTP_HOST=smtp.gmail.com`, `SMTP_PORT=587`, and `SMTP_SECURE=false`.

No email is sent until SMTP variables are configured. If SMTP is not configured, match records and notification records are retained with a `skipped` status.

## Database

SQLite data is stored in `database/findit.sqlite`. The schema initializes automatically when the server starts.

Uploaded images are stored in `uploads/`.

Existing browser `findit-items-v1` LocalStorage records are offered for import after registration or login and are removed only after a successful import.
