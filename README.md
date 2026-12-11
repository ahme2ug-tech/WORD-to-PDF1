# Word to PDF Converter

Node.js + Express backend, LibreOffice headless for conversion, plain HTML/CSS/JS frontend.

## Structure

```
word-to-pdf/
├── server.js          API: upload, convert, download, auto-delete
├── package.json
├── Dockerfile         Node 20 + LibreOffice + fonts
├── .dockerignore
├── .gitignore
├── README.md
└── public/
    ├── index.html     Converter page (AdSense placeholders)
    ├── style.css      Light/dark responsive design
    ├── app.js         Upload, progress bar, download
    └── privacy.html   Privacy policy template
```

## Run locally

Option A, with Docker (no other installs needed):

```
docker build -t word-to-pdf .
docker run --rm -p 3000:3000 word-to-pdf
```

Option B, without Docker:

1. Install Node 18+ and LibreOffice (`sudo apt install libreoffice-writer` on Ubuntu, `brew install --cask libreoffice` on Mac).
2. If `soffice` is not on your PATH, set `SOFFICE_PATH` (Mac: `/Applications/LibreOffice.app/Contents/MacOS/soffice`).
3. `npm install` then `npm start`.

Open http://localhost:3000

## Deploy on Render

1. Push this folder to a GitHub repository.
2. Render dashboard → New → Web Service → connect the repo.
3. Runtime: **Docker** (Render detects the Dockerfile). Leave start command empty.
4. Health check path: `/healthz`.
5. Deploy. Use at least 1 GB RAM for reliable conversions (LibreOffice is heavy). The free tier sleeps when idle and may run out of memory on big files.

## Deploy on Railway

1. Push to GitHub. Railway → New Project → Deploy from GitHub repo.
2. Railway detects the Dockerfile and builds it automatically.
3. Service → Settings → Networking → Generate Domain.

## Settings (environment variables)

| Name | Default | Meaning |
|------|---------|---------|
| `PORT` | 3000 | Set by the host |
| `MAX_CONCURRENT` | 2 | Simultaneous conversions. Lower it on small servers |
| `SOFFICE_PATH` | soffice | Path to LibreOffice |

## Security built in

- Only .doc/.docx accepted, checked by extension and by file signature (magic bytes)
- Random UUID filenames on disk; user filenames are never used as paths
- 10 MB upload limit
- Rate limit: 15 conversions per 15 minutes per IP
- Isolated LibreOffice profile per job, 60 second timeout
- Original upload deleted immediately; PDFs deleted after 10 minutes, plus a sweeper for leftovers
- Helmet security headers
- Download IDs validated as UUIDs

## Notes

- Job records are kept in memory, so run **one instance** only. For several instances, add shared storage (e.g. Redis + S3).
- Files are stored in the container's temp folder, which is wiped on restart anyway.

## Adding Google AdSense

1. Get your site approved by AdSense (it needs the privacy policy page, real content and some traffic).
2. In `public/index.html`, paste the AdSense `<script>` in the `<head>` and your ad unit code in the two `.ad` boxes.
3. Helmet's default CSP blocks Google's scripts. In `server.js`, replace `app.use(helmet());` with:

```js
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", 'https://pagead2.googlesyndication.com', 'https://*.googlesyndication.com', 'https://*.adtrafficquality.google'],
      frameSrc: ['https://googleads.g.doubleclick.net', 'https://*.googlesyndication.com'],
      imgSrc: ["'self'", 'data:', 'https:'],
      connectSrc: ["'self'", 'https:'],
    },
  },
}));
```

4. Edit `public/privacy.html`: fill in the date, email and the advertising section.

## Ideas to earn from it

Free tier with the limits above, then a paid plan (larger files, no ads, bulk). Add landing pages like "docx to pdf" and "doc to pdf" for search traffic.
