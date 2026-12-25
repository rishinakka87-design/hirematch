"""HireMatch backend: serves the site and calls the Gemini API (free tier)."""
import json
import os
import time
import re
from collections import defaultdict

from dotenv import load_dotenv
from flask import Flask, jsonify, redirect, request, send_from_directory, session, render_templates

load_dotenv()

app = Flask(__name__, static_folder="static", static_url_path="/static")
app.secret_key = os.getenv("SECRET_KEY", "dev-only-change-me")

@app.route("/")
def home():
    return render_template("index.html")

MODEL = os.getenv("MODEL", "gemini-3.5-flash-lite")
STRIPE_KEY = os.getenv("STRIPE_SECRET_KEY")
STRIPE_PRICE = os.getenv("STRIPE_PRICE_ID")
STRIPE_ON = bool(STRIPE_KEY and STRIPE_PRICE)
if STRIPE_ON:
    import stripe
    stripe.api_key = STRIPE_KEY

_client = None
_hits = defaultdict(list)  # simple in-memory rate limit: ip -> timestamps
LIMIT, WINDOW = 10, 3600   # 10 analyses per hour per IP

SYSTEM = (
    "You are an honest, experienced career analyst. Reply with ONLY valid JSON, "
    "no markdown, no commentary."
)

PROMPT = """Analyze this candidate and return JSON with exactly this shape:
{{"level":"short seniority label",
"summary_skills":["top 8 skills"],
"salary_min":number,"salary_max":number,
"salary_note":"one sentence on what drives the range",
"jobs":[{{"title":"role","fit":0-100,"companies":["5 real example companies or company types"],"why":"one sentence"}}],
"strengths":["3-4 items"],
"gaps":["3-4 concrete things to learn or do to earn more"]}}
Rules: 4 jobs sorted by fit. Salary is ANNUAL in {currency}, whole numbers, realistic for the
candidate's location and experience. Be honest, not flattering.
Location: {location}
Target role: {goal}
RESUME:
{resume}
PROJECTS:
{projects}"""


def get_client():
    global _client
    if _client is None:
        from google import genai
        _client = genai.Client(api_key=os.getenv("GEMINI_API_KEY", "").strip())
    return _client


def rate_limited(ip):
    now = time.time()
    _hits[ip] = [t for t in _hits[ip] if now - t < WINDOW]
    if len(_hits[ip]) >= LIMIT:
        return True
    _hits[ip].append(now)
    return False


@app.get("/")
def index():
    return send_from_directory("static", "index.html")


@app.get("/api/status")
def status():
    user = session.get("user")
    return jsonify(
        pro=bool(session.get("pro")),
        demo=not STRIPE_ON,
        signedIn=bool(user),
        user=user,
    )


@app.post("/api/signin")
def signin():
    data = request.get_json(silent=True) or {}
    email = (data.get("email") or "").strip().lower()[:254]
    name = (data.get("name") or "").strip()[:80]

    if not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", email):
        return jsonify(error="Enter a valid work email."), 400

    if not name:
        name = email.split("@", 1)[0].replace(".", " ").replace("_", " ").replace("-", " ").title()

    session["user"] = {"name": name, "email": email}
    return jsonify(user=session["user"])


@app.post("/api/signout")
def signout():
    session.pop("user", None)
    return jsonify(signedIn=False)


@app.post("/api/subscribe")
def subscribe():
    if STRIPE_ON:
        s = stripe.checkout.Session.create(
            mode="subscription",
            line_items=[{"price": STRIPE_PRICE, "quantity": 1}],
            success_url=request.host_url + "subscribe/success?session_id={CHECKOUT_SESSION_ID}",
            cancel_url=request.host_url,
        )
        return jsonify(url=s.url)
    session["pro"] = True  # DEMO mode: no payment taken
    return jsonify(demo=True)


@app.get("/subscribe/success")
def subscribe_success():
    if STRIPE_ON:
        try:
            s = stripe.checkout.Session.retrieve(request.args.get("session_id", ""))
            if s.status == "complete":
                session["pro"] = True
        except Exception:
            pass
    return redirect("/")


@app.post("/api/analyze")
def analyze():
    if not session.get("user"):
        return jsonify(error="Please sign in to analyze a profile."), 401
    data = request.get_json(silent=True) or {}
    resume = (data.get("resume") or "").strip()[:15000]
    if len(resume) < 80:
        return jsonify(error="Please paste a bit more of your resume."), 400
    gemini_key = os.getenv("GEMINI_API_KEY", "").strip()
    if not gemini_key or gemini_key == "your-gemini-api-key":
        return jsonify(error="Server has no GEMINI_API_KEY set."), 500
    if rate_limited(request.remote_addr):
        return jsonify(error="Too many requests. Please try again later."), 429

    currency = data.get("currency") if data.get("currency") in {"USD", "INR", "EUR", "GBP", "CAD", "AUD", "AED"} else "USD"
    prompt = PROMPT.format(
        currency=currency,
        location=(data.get("location") or "not given")[:100],
        goal=(data.get("goal") or "not given")[:100],
        resume=resume,
        projects=(data.get("projects") or "none given")[:8000],
    )
    try:
        from google.genai import types
        resp = get_client().models.generate_content(
            model=MODEL,
            contents=prompt,
            config=types.GenerateContentConfig(
                system_instruction=SYSTEM,
                max_output_tokens=1800,
                temperature=0.3,
                response_mime_type="application/json",
            ),
        )
        text = resp.text or ""
        result = json.loads(text[text.find("{"): text.rfind("}") + 1])
        result["currency"] = currency
        return jsonify(result)
    except json.JSONDecodeError:
        return jsonify(error="The AI returned an unreadable answer. Please try again."), 502
    except Exception as e:  # network, auth, overload, etc.
        app.logger.exception("analyze failed")
        status_code = getattr(e, "code", None)
        if status_code == 401:
            message = "Gemini rejected the API key. Verify it in Google AI Studio; newly created authorization keys can take a minute to activate."
        elif status_code == 403:
            message = "Gemini denied API access. Check the key's project permissions and API access."
        elif status_code == 404:
            message = "The configured Gemini model was not found. Check the MODEL setting."
        elif status_code == 429:
            message = "Gemini quota or rate limit reached. Check the project's quota and try again later."
        elif isinstance(status_code, int) and status_code >= 500:
            message = "Gemini is temporarily unavailable. Please try again later."
        elif status_code == 400:
            message = "Gemini rejected the request. Check the configured model and API key access."
        elif "getaddrinfo failed" in str(e).lower():
            message = "Could not reach Gemini because DNS lookup failed. Check your internet or DNS connection and try again."
        else:
            message = "Gemini request failed. Check the server log for details."
        return jsonify(error=message), 502


if __name__ == "__main__":
    app.run(debug=True, port=8000)
