# Immigration Navigator

[Live app](https://inavigator.jimmatsons.com/)

A U.S. immigration research app. It retrieves official government material, then uses the Claude API to explain it in plain language, with citations that open the quoted passage. Every link points to a U.S. government site.

General information only. It is not legal advice, and it does not decide eligibility.

## Run

Requires Node.js 20+. No `npm install` is needed.

```sh
cp .env.example .env     # then add your keys
npm start                # http://localhost:3000
npm test                 # offline tests, no API key or credit used
npm run check            # live test of each official source, no API credit used
```

| Setting | Needed | Notes |
|---|---|---|
| `ANTHROPIC_API_KEY` | Yes | From https://platform.claude.com |
| `CLAUDE_MODEL` | No | Writes the answer. Default `claude-sonnet-5-6`. |
| `CLAUDE_PLANNER_MODEL` | No | Plans the search. Default `claude-haiku-5-5`. |
| `PORT` | No | Default `3000`. |

## How it works

1. The question is checked for receipt numbers, A-Numbers, Social Security and passport numbers. If one is found, nothing is sent.
2. A small Claude model turns the question into search words and likely Title 8 section numbers. It supplies no answer text.
3. The app retrieves the U.S. Code, 8 CFR (eCFR), USCIS pages, EOIR precedent decisions and the Federal Register. Asylum questions always include their core statutes and regulations.
4. Claude explains those passages, and can search official government sites (listed in `lib/official.mjs`) for what is missing, such as court rulings or when a site blocks the app. The API returns which passage supports each cited statement, so the quotes are copied from the retrieved text, not written by the model.

## Code map

| File | Job |
|---|---|
| `server.mjs` | Local web server and `/api` routes |
| `lib/sources.mjs` | One retriever per official source |
| `lib/claude.mjs` | Search planning, answer request, citation parsing |
| `lib/official.mjs` | The allowed government domains |
| `lib/security.mjs` | Identifier screen, origin check, rate limit |
| `public/` | Browser interface |

## Limits

- Not a citator: it does not know if a case was overruled, stayed or limited.
- A citation shows where a statement came from. It does not prove the statement reads the source correctly, so open the quote.
- EOIR results are index summaries, not full decisions. Federal court rulings are found only if an official site publishes them.
- Web search costs about $10 per 1,000 searches plus tokens. It must be enabled for your API organization.
- If uscis.gov blocks the updates request, the panel uses a search of uscis.gov, which may not show the newest items.
- On your computer the server listens only locally. Online it uses one shared password, which suits private testing. A public launch needs per-user accounts and a privacy and legal review.
- The identifier screen catches common number formats, not names or personal stories.

## Host on cPanel (private testing)

1. In **Domains**, create a subdomain and turn on **Force HTTPS Redirect**. Check that it has an SSL certificate.
2. In **File Manager**, upload the zip to your home folder (not `public_html`) and extract it.
3. In **Setup Node.js App**, create an application: Node.js 20 or newer, mode Production, application root `us-immigration-navigator`, application URL your subdomain, startup file `app.cjs`.
4. Copy `.env.example` to `.env` (turn on *Show Hidden Files*), fill in `ANTHROPIC_API_KEY`, `PUBLIC_HOST` and `APP_PASSWORD`, and set its permissions to 600.
5. Restart the application. No `npm install` is needed.

The daily limit is counted per server process and resets on restart, so also set a spending limit in the Claude Console.
