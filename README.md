# HireMatch – AI resume → roles, companies, salary

Stack: HTML/CSS/JS front end + Python (Flask) backend + Gemini API (free tier).

## Run locally
```bash
python -m venv venv
source venv/bin/activate        # Windows: venv\Scripts\activate
pip install -r requirements.txt
cp .env.example .env            # then put your GEMINI_API_KEY in .env
python app.py
```
Open http://127.0.0.1:8000

Run the app with Flask rather than VS Code Live Server; Live Server does not provide the API routes.
If you open HireMatch through a localhost development server, it redirects to the Flask app on port 8000.

## Get a free key
Sign up at https://aistudio.google.com/app/apikey, open API Keys, click Create API Key, paste it into `.env`.
Free-tier limits change; if the model name stops working, set `MODEL` in `.env` to one listed in Google AI Studio.

## Features
- Polished sign-in workspace gate with demo email sign-in and sign-out.
- Paste resume + projects, get best-fit roles, example companies, salary range, strengths and gaps.
- Light mode by default. The top-right theme button is Pro-only: free users see a subscription page.
- DEMO mode (default): Subscribe unlocks Pro with no payment, so you can test the flow.
- Real payments: set STRIPE_SECRET_KEY and STRIPE_PRICE_ID (a recurring price) in `.env`.

## Before going live
- Set a long random SECRET_KEY.
- Pro status is stored in a signed browser session. For real customers, store subscriptions
  in a database and verify them with Stripe webhooks.
- Deploy with gunicorn (`gunicorn app:app`) on Render, Railway, Fly.io, etc.
- The in-memory rate limit (10 analyses/hour/IP) resets on restart; use Redis for production.
