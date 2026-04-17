# Stock Analyzer Dashboard

A full-stack stock analysis dashboard built with FastAPI, React, Tailwind, SQLAlchemy, and Yahoo Finance market data, tuned for Indian market tickers on NSE and BSE.

## Features

- JWT authentication with bcrypt password hashing
- Personalized watchlist with CSV export
- Stock search by ticker or company name
- Indian stock symbol resolution for plain inputs like `TCS`, `INFY`, and `RELIANCE`
- Paper-trading account with buy/sell flows, holdings tracking, and cash balance
- P&L statement with realized and unrealized gains/losses
- Historical price charts with SMA, EMA, and Bollinger Bands overlays
- Technical analysis signals using RSI and MACD
- Fundamental analysis scoring using core market metrics
- Linear regression price prediction with confidence bounds
- Recent news feed with lightweight sentiment scoring
- Daily BUY/HOLD/SELL recommendations based on technical, forecast, momentum, and fundamentals
- Responsive dark/light dashboard UI

## Project Structure

```text
backend/
  app/
    auth.py
    config.py
    database.py
    main.py
    models.py
    schemas.py
    services.py
frontend/
  index.html
  static/
    css/styles.css
    js/app.js
.env.example
requirements.txt
README.md
```

## Backend API

- `POST /auth/signup`
- `POST /auth/login`
- `GET /auth/me`
- `GET /stocks/search?q=AAPL`
- `GET /stocks/{ticker}?period=6mo&forecast_days=14`
- `GET /predict/{ticker}?days=14`
- `GET /watchlist`
- `POST /watchlist`
- `DELETE /watchlist/{ticker}`
- `GET /watchlist/export/csv`
- `GET /portfolio`
- `POST /portfolio/buy`
- `POST /portfolio/sell`
- `GET /portfolio/pnl`
- `GET /recommendations/daily`

## Setup

### 1. Create a virtual environment

```bash
python3 -m venv .venv
source .venv/bin/activate
```

### 2. Install dependencies

```bash
pip install -r requirements.txt
```

### 3. Configure environment variables

```bash
cp .env.example .env
```

Use PostgreSQL by default with the sample `DATABASE_URL`, or switch to a local SQLite file for quick evaluation:

```env
DATABASE_URL=sqlite:///./stock_analyzer.db
```

### 4. Run the application

```bash
uvicorn backend.app.main:app --reload
```

Open `http://localhost:8000`.

## Notes

- The frontend is served directly by FastAPI and uses React with CDN-delivered libraries, so no Node.js step is required for local development.
- Market data is retrieved from Yahoo Finance search endpoints and `yfinance`.
- The search flow prioritizes Indian market listings and resolves plain symbols to Yahoo tickers like `.NS` and `.BO` when possible.
- Price prediction uses a simple linear regression model trained on recent closing prices. It is educational only and not investment advice.
- The fundamental score is a lightweight heuristic intended for quick comparison, not full valuation modeling.
- Buy and sell actions are implemented as a paper-trading account inside the app. They do not connect to a real brokerage.

## Hosting

### Recommended: Render + PostgreSQL

This project includes a `render.yaml` blueprint for a single web-service deployment.

1. Push this repository to GitHub.
2. Create a PostgreSQL database in Render.
3. Create a new Blueprint from `render.yaml` or create a Python Web Service from the repo.
4. Set `DATABASE_URL` to the Render PostgreSQL internal connection string.
5. Set `FRONTEND_ORIGIN` to your final Render service URL.
6. Deploy and open the generated URL.

### GitHub Push Checklist

1. Initialize git in the project folder.
2. Commit the source code.
3. Create a GitHub repository.
4. Add the GitHub remote.
5. Push the default branch.

Example:

```bash
git init
git add .
git commit -m "Initial stock analyzer dashboard"
git branch -M main
git remote add origin <your-github-repo-url>
git push -u origin main
```

Important for production:

- Do not use SQLite on hosts with ephemeral filesystems.
- Set a strong `SECRET_KEY`.
- Update `FRONTEND_ORIGIN` to your real Render/custom-domain URL.

### Example Render start command

```bash
uvicorn backend.app.main:app --host 0.0.0.0 --port $PORT
```

## Suggested Next Enhancements

- Add Redis caching for multi-instance deployments
- Add WebSocket streaming for live quote refreshes
- Add portfolio position tracking and P/L aggregation
