import logging
import time
from datetime import datetime, timedelta, timezone
from typing import Any

from .config import get_settings

logger = logging.getLogger("stock-analyzer")
settings = get_settings()
INDIAN_EXCHANGES = {"NSI", "NSE", "BSE"}
INDIAN_SUFFIXES = (".NS", ".BO")
DEFAULT_RECOMMENDATION_UNIVERSE = [
    "RELIANCE.NS",
    "TCS.NS",
    "INFY.NS",
    "HDFCBANK.NS",
    "ICICIBANK.NS",
    "SBIN.NS",
    "ITC.NS",
    "LT.NS",
    "BHARTIARTL.NS",
    "ASIANPAINT.NS",
]


class TTLCache:
    def __init__(self, ttl_seconds: int):
        self.ttl_seconds = ttl_seconds
        self._store: dict[str, tuple[float, Any]] = {}

    def get(self, key: str):
        item = self._store.get(key)
        if not item:
            return None
        expires_at, value = item
        if expires_at < time.time():
            self._store.pop(key, None)
            return None
        return value

    def set(self, key: str, value: Any):
        self._store[key] = (time.time() + self.ttl_seconds, value)


search_cache = TTLCache(settings.stock_cache_ttl_seconds)
details_cache = TTLCache(settings.stock_cache_ttl_seconds)
quote_cache = TTLCache(120)


def _is_indian_symbol(symbol: str | None) -> bool:
    if not symbol:
        return False
    upper_symbol = symbol.upper()
    return any(upper_symbol.endswith(suffix) for suffix in INDIAN_SUFFIXES)


def _is_symbol_like(query: str) -> bool:
    stripped = query.replace(".", "").replace("-", "").replace("&", "")
    return stripped.isalnum() and " " not in query.strip()


def _exchange_rank(exchange: str | None, symbol: str | None) -> int:
    if exchange in INDIAN_EXCHANGES or _is_indian_symbol(symbol):
        return 0
    return 1


def _format_search_results(quotes: list[dict[str, Any]]) -> list[dict[str, Any]]:
    seen: set[str] = set()
    formatted: list[dict[str, Any]] = []

    sorted_quotes = sorted(
        quotes,
        key=lambda item: (
            _exchange_rank(item.get("exchange"), item.get("symbol")),
            -float(item.get("score", 0) or 0),
            item.get("symbol", ""),
        ),
    )
    for item in sorted_quotes:
        symbol = item.get("symbol")
        if not symbol or symbol in seen:
            continue
        seen.add(symbol)
        formatted.append(
            {
                "ticker": symbol,
                "name": item.get("shortname") or item.get("longname") or symbol,
                "exchange": item.get("exchange"),
                "exchange_display": item.get("exchDisp") or item.get("exchange"),
                "type": item.get("quoteType") or item.get("typeDisp"),
            }
        )
    return formatted


def _search_quotes(query: str) -> list[dict[str, Any]]:
    import yfinance as yf

    search = yf.Search(
        query,
        max_results=10,
        news_count=0,
        lists_count=0,
        include_cb=False,
        include_nav_links=False,
        include_research=False,
        enable_fuzzy_query=True,
        recommended=0,
        raise_errors=False,
    )
    return search.quotes or []


def _resolve_ticker_symbol(ticker: str) -> str:
    symbol = ticker.strip().upper()
    if not symbol:
        return symbol
    if "." in symbol:
        return symbol

    if _is_symbol_like(symbol):
        quotes = _search_quotes(symbol)
        base_symbol = symbol.split(".")[0]
        for item in quotes:
            candidate = (item.get("symbol") or "").upper()
            exchange = item.get("exchange")
            if not candidate:
                continue
            if exchange in INDIAN_EXCHANGES and candidate.split(".")[0] == base_symbol:
                return candidate
        for item in quotes:
            candidate = (item.get("symbol") or "").upper()
            if candidate and candidate.split(".")[0] == base_symbol:
                return candidate

    return symbol


async def search_stocks(query: str) -> list[dict[str, Any]]:
    cache_key = f"search:{query.lower().strip()}"
    cached = search_cache.get(cache_key)
    if cached is not None:
        return cached

    results: list[dict[str, Any]] = []

    try:
        quotes = _search_quotes(query)
        results = _format_search_results(quotes)
    except Exception as exc:
        logger.warning("Search helper failed for %s: %s", query, exc)
        import yfinance as yf

        info = yf.Ticker(query.upper()).info or {}
        if info:
            results = [
                {
                    "ticker": info.get("symbol", query.upper()),
                    "name": info.get("longName") or info.get("shortName") or query.upper(),
                    "exchange": info.get("exchange"),
                    "exchange_display": info.get("fullExchangeName") or info.get("exchange"),
                    "type": info.get("quoteType"),
                }
            ]

    search_cache.set(cache_key, results)
    return results


def _clean_list(series: Any) -> list[float | None]:
    import pandas as pd

    values = []
    for value in series.tolist():
        if pd.isna(value):
            values.append(None)
        else:
            values.append(round(float(value), 2))
    return values


def _score_fundamentals(metrics: dict[str, Any]) -> str:
    score = 0
    pe_ratio = metrics.get("pe_ratio")
    pb_ratio = metrics.get("pb_ratio")
    dividend_yield = metrics.get("dividend_yield")
    profit = metrics.get("profit")
    revenue = metrics.get("revenue")

    if pe_ratio and 0 < pe_ratio < 25:
        score += 1
    if pb_ratio and 0 < pb_ratio < 4:
        score += 1
    if dividend_yield and dividend_yield > 0.01:
        score += 1
    if profit and revenue and profit > 0 and revenue > 0:
        score += 1

    if score >= 3:
        return "strong"
    if score == 2:
        return "moderate"
    return "weak"


def _analyze_sentiment(text: str | None) -> tuple[str, float]:
    if not text:
        return "neutral", 0.0

    positive_words = {"beat", "growth", "surge", "gain", "record", "upgrade", "profit"}
    negative_words = {"miss", "drop", "fall", "risk", "loss", "downgrade", "lawsuit"}

    words = {word.strip(".,!?:;").lower() for word in text.split()}
    score = len(words & positive_words) - len(words & negative_words)
    if score > 0:
        return "positive", min(score / 4, 1.0)
    if score < 0:
        return "negative", max(score / 4, -1.0)
    return "neutral", 0.0


def _build_prediction(history: Any, forecast_days: int) -> dict[str, Any]:
    import numpy as np
    from sklearn.linear_model import LinearRegression

    closes = history["Close"].dropna()
    if len(closes) < 15:
        return {"model": "Linear Regression", "training_points": len(closes), "prediction": []}

    x_train = np.arange(len(closes)).reshape(-1, 1)
    y_train = closes.values
    model = LinearRegression()
    model.fit(x_train, y_train)

    train_predictions = model.predict(x_train)
    residual_std = float(np.std(y_train - train_predictions)) if len(closes) > 1 else 0.0

    last_date = history.index[-1].to_pydatetime()
    future_x = np.arange(len(closes), len(closes) + forecast_days).reshape(-1, 1)
    future_predictions = model.predict(future_x)

    prediction = []
    for idx, price in enumerate(future_predictions, start=1):
        future_date = (last_date + timedelta(days=idx)).date().isoformat()
        center = max(float(price), 0.0)
        prediction.append(
            {
                "date": future_date,
                "predicted_close": round(center, 2),
                "lower_bound": round(max(center - 1.96 * residual_std, 0.0), 2),
                "upper_bound": round(center + 1.96 * residual_std, 2),
            }
        )

    return {
        "model": "Linear Regression",
        "training_points": len(closes),
        "prediction": prediction,
    }


def _build_technicals(history: Any) -> dict[str, Any]:
    import numpy as np

    closes = history["Close"].astype(float)

    sma_20 = closes.rolling(window=20).mean()
    ema_20 = closes.ewm(span=20, adjust=False).mean()

    delta = closes.diff()
    gains = delta.clip(lower=0)
    losses = -delta.clip(upper=0)
    avg_gain = gains.rolling(window=14).mean()
    avg_loss = losses.rolling(window=14).mean()
    rs = avg_gain / avg_loss.replace(0, np.nan)
    rsi_14 = 100 - (100 / (1 + rs))

    ema_12 = closes.ewm(span=12, adjust=False).mean()
    ema_26 = closes.ewm(span=26, adjust=False).mean()
    macd = ema_12 - ema_26
    macd_signal = macd.ewm(span=9, adjust=False).mean()

    rolling_std = closes.rolling(window=20).std()
    bollinger_upper = sma_20 + (2 * rolling_std)
    bollinger_lower = sma_20 - (2 * rolling_std)

    latest_rsi = rsi_14.dropna().iloc[-1] if not rsi_14.dropna().empty else None
    latest_macd = macd.dropna().iloc[-1] if not macd.dropna().empty else None
    latest_macd_signal = (
        macd_signal.dropna().iloc[-1] if not macd_signal.dropna().empty else None
    )
    latest_close = closes.iloc[-1]
    latest_sma = sma_20.dropna().iloc[-1] if not sma_20.dropna().empty else None

    signal = "neutral"
    reasons: list[str] = []

    if latest_rsi is not None:
        if latest_rsi < 30:
            signal = "buy"
            reasons.append("RSI indicates oversold conditions")
        elif latest_rsi > 70:
            signal = "sell"
            reasons.append("RSI indicates overbought conditions")

    if latest_macd is not None and latest_macd_signal is not None:
        if latest_macd > latest_macd_signal:
            reasons.append("MACD is above signal line")
            if signal == "neutral":
                signal = "buy"
        else:
            reasons.append("MACD is below signal line")
            if signal == "neutral":
                signal = "sell"

    if latest_sma is not None:
        if latest_close > latest_sma:
            reasons.append("Price is trading above the 20-day SMA")
        else:
            reasons.append("Price is trading below the 20-day SMA")

    return {
        "sma_20": _clean_list(sma_20),
        "ema_20": _clean_list(ema_20),
        "rsi_14": _clean_list(rsi_14),
        "macd": _clean_list(macd),
        "macd_signal": _clean_list(macd_signal),
        "bollinger_upper": _clean_list(bollinger_upper),
        "bollinger_lower": _clean_list(bollinger_lower),
        "latest_signal": signal,
        "signal_reason": "; ".join(reasons) if reasons else "No strong signal",
    }


def _extract_fundamentals(ticker: Any, info: dict[str, Any]) -> dict[str, Any]:
    import pandas as pd

    income_stmt = ticker.income_stmt
    balance_sheet = ticker.balance_sheet

    revenue = None
    profit = None
    if not income_stmt.empty:
        columns = list(income_stmt.columns)
        latest_col = columns[0]
        revenue = income_stmt.at["Total Revenue", latest_col] if "Total Revenue" in income_stmt.index else None
        profit = income_stmt.at["Net Income", latest_col] if "Net Income" in income_stmt.index else None

    balance_summary = {
        "cash": None,
        "total_debt": None,
        "total_assets": None,
        "stockholder_equity": None,
    }
    if not balance_sheet.empty:
        columns = list(balance_sheet.columns)
        latest_col = columns[0]
        for key, label in {
            "Cash And Cash Equivalents": "cash",
            "Total Debt": "total_debt",
            "Total Assets": "total_assets",
            "Stockholders Equity": "stockholder_equity",
        }.items():
            if key in balance_sheet.index:
                value = balance_sheet.at[key, latest_col]
                balance_summary[label] = None if pd.isna(value) else float(value)

    metrics = {
        "revenue": None if revenue is None or pd.isna(revenue) else float(revenue),
        "profit": None if profit is None or pd.isna(profit) else float(profit),
        "eps": info.get("trailingEps"),
        "pe_ratio": info.get("trailingPE"),
        "pb_ratio": info.get("priceToBook"),
        "dividend_yield": info.get("dividendYield"),
        "market_cap": info.get("marketCap"),
        "profit_margin": info.get("profitMargins"),
        "balance_sheet_summary": balance_summary,
    }
    metrics["score"] = _score_fundamentals(metrics)
    return metrics


def _extract_news(ticker: Any) -> list[dict[str, Any]]:
    items = []
    for item in ticker.news[:5]:
        content = item.get("content", {})
        title = content.get("title") or item.get("title")
        summary = content.get("summary") or ""
        publisher = content.get("provider") or item.get("publisher")
        if isinstance(publisher, dict):
            publisher = publisher.get("displayName") or publisher.get("name") or publisher.get("url")

        link = content.get("canonicalUrl", {}).get("url") or item.get("link")
        if isinstance(link, dict):
            link = link.get("url")

        published_at = content.get("pubDate") or item.get("providerPublishTime")
        if published_at is not None:
            published_at = str(published_at)

        sentiment, score = _analyze_sentiment(f"{title or ''} {summary}")
        items.append(
            {
                "title": title or "Untitled",
                "publisher": publisher,
                "link": link,
                "sentiment": sentiment,
                "sentiment_score": round(float(score), 2),
                "published_at": published_at,
            }
        )
    return items


def get_stock_snapshot(ticker: str) -> dict[str, Any]:
    import yfinance as yf

    symbol = _resolve_ticker_symbol(ticker)
    cache_key = f"quote:{symbol}"
    cached = quote_cache.get(cache_key)
    if cached is not None:
        return cached

    stock = yf.Ticker(symbol)
    info = stock.info or {}
    current_price = info.get("currentPrice") or info.get("regularMarketPrice")
    previous_close = info.get("previousClose")
    daily_change_percent = None
    daily_gain_loss = None
    if current_price is not None and previous_close:
        daily_gain_loss = float(current_price) - float(previous_close)
        daily_change_percent = (daily_gain_loss / float(previous_close)) * 100

    snapshot = {
        "exchange": info.get("exchange"),
        "currency": info.get("currency"),
        "current_price": round(float(current_price), 2) if current_price is not None else None,
        "daily_change_percent": round(float(daily_change_percent), 2)
        if daily_change_percent is not None
        else None,
        "daily_gain_loss": round(float(daily_gain_loss), 2) if daily_gain_loss is not None else None,
    }
    quote_cache.set(cache_key, snapshot)
    return snapshot


def get_stock_details(ticker: str, period: str | None = None, forecast_days: int | None = None):
    import yfinance as yf

    symbol = _resolve_ticker_symbol(ticker)
    requested_period = period or settings.default_history_period
    requested_days = forecast_days or settings.default_prediction_days
    cache_key = f"details:{symbol}:{requested_period}:{requested_days}"
    cached = details_cache.get(cache_key)
    if cached is not None:
        return cached

    stock = yf.Ticker(symbol)
    history = stock.history(period=requested_period, interval="1d", auto_adjust=False)
    info = stock.info or {}

    if history.empty:
        raise ValueError(f"No market data returned for {symbol}")

    technicals = _build_technicals(history)
    prediction_bundle = _build_prediction(history, requested_days)
    fundamentals = _extract_fundamentals(stock, info)
    news = _extract_news(stock) if getattr(stock, "news", None) else []

    current_price = float(history["Close"].iloc[-1])
    previous_close = float(history["Close"].iloc[-2]) if len(history) > 1 else None
    daily_change_percent = None
    if previous_close:
        daily_change_percent = ((current_price - previous_close) / previous_close) * 100

    response = {
        "ticker": symbol,
        "company_name": info.get("longName") or info.get("shortName") or symbol,
        "sector": info.get("sector"),
        "exchange": info.get("exchange"),
        "currency": info.get("currency"),
        "current_price": round(current_price, 2),
        "previous_close": round(previous_close, 2) if previous_close is not None else None,
        "daily_change_percent": round(daily_change_percent, 2)
        if daily_change_percent is not None
        else None,
        "volume": int(history["Volume"].iloc[-1]) if not history["Volume"].empty else None,
        "market_cap": info.get("marketCap"),
        "trailing_pe": info.get("trailingPE"),
        "price_history": [
            {
                "date": index.date().isoformat(),
                "open": round(float(row["Open"]), 2),
                "high": round(float(row["High"]), 2),
                "low": round(float(row["Low"]), 2),
                "close": round(float(row["Close"]), 2),
                "volume": int(row["Volume"]),
            }
            for index, row in history.iterrows()
        ],
        "technicals": technicals,
        "fundamentals": fundamentals,
        "prediction": prediction_bundle["prediction"],
        "news": news,
        "raw_meta": {
            "model": prediction_bundle["model"],
            "training_points": prediction_bundle["training_points"],
            "history_period": requested_period,
        },
    }
    details_cache.set(cache_key, response)
    return response


def get_prediction_only(ticker: str, forecast_days: int | None = None):
    details = get_stock_details(ticker, forecast_days=forecast_days)
    return {
        "ticker": details["ticker"],
        "model": details["raw_meta"]["model"],
        "training_points": details["raw_meta"]["training_points"],
        "forecast_days": len(details["prediction"]),
        "prediction": details["prediction"],
    }


def _recommendation_for_stock(ticker: str) -> dict[str, Any] | None:
    try:
        details = get_stock_details(ticker, period="6mo", forecast_days=10)
    except Exception as exc:
        logger.warning("Recommendation skipped for %s: %s", ticker, exc)
        return None

    exchange = details.get("exchange")
    normalized_ticker = details["ticker"].upper()
    if exchange not in INDIAN_EXCHANGES and not _is_indian_symbol(normalized_ticker):
        logger.info("Recommendation skipped for non-Indian ticker %s", normalized_ticker)
        return None

    current_price = details["current_price"]
    prediction = details["prediction"]
    target_price = prediction[-1]["predicted_close"] if prediction else current_price
    expected_return = (
        ((target_price - current_price) / current_price) * 100 if current_price else 0
    )
    technical_signal = details["technicals"]["latest_signal"]
    fundamental_score = details["fundamentals"]["score"]
    daily_change = details.get("daily_change_percent") or 0

    score = 0
    reasons: list[str] = []

    if technical_signal == "buy":
        score += 2
        reasons.append("Technical indicators lean bullish")
    elif technical_signal == "sell":
        score -= 2
        reasons.append("Technical indicators lean bearish")
    else:
        reasons.append("Technical indicators are neutral")

    if expected_return >= 3:
        score += 2
        reasons.append("Forecast points to upside over the next sessions")
    elif expected_return <= -3:
        score -= 2
        reasons.append("Forecast points to downside over the next sessions")
    else:
        reasons.append("Forecast is relatively flat")

    if fundamental_score == "strong":
        score += 1
        reasons.append("Fundamentals score strong")
    elif fundamental_score == "weak":
        score -= 1
        reasons.append("Fundamentals score weak")
    else:
        reasons.append("Fundamentals score moderate")

    if daily_change > 1.5:
        score += 1
        reasons.append("Recent momentum is positive")
    elif daily_change < -1.5:
        score -= 1
        reasons.append("Recent momentum is negative")

    bullish_alignment = technical_signal != "sell" and expected_return >= 0.75
    bearish_alignment = technical_signal != "buy" and expected_return <= -0.75

    if score >= 3 and bullish_alignment:
        recommendation = "BUY"
    elif score <= -2 and bearish_alignment:
        recommendation = "SELL"
    else:
        recommendation = "HOLD"

    confidence = min(95, max(55, 60 + abs(score) * 8))
    return {
        "ticker": details["ticker"],
        "company_name": details["company_name"],
        "exchange": exchange,
        "currency": details.get("currency"),
        "current_price": round(current_price, 2),
        "recommendation": recommendation,
        "confidence": confidence,
        "target_price": round(target_price, 2) if target_price is not None else None,
        "expected_return_percent": round(expected_return, 2),
        "reasons": reasons[:4],
    }


def get_daily_recommendations(tickers: list[str]) -> dict[str, Any]:
    unique_tickers: list[str] = []
    seen: set[str] = set()
    for ticker in tickers + DEFAULT_RECOMMENDATION_UNIVERSE:
        resolved = _resolve_ticker_symbol(ticker)
        if resolved not in seen:
            seen.add(resolved)
            unique_tickers.append(resolved)

    recommendations = []
    for ticker in unique_tickers[:10]:
        recommendation = _recommendation_for_stock(ticker)
        if recommendation:
            recommendations.append(recommendation)

    recommendations.sort(
        key=lambda item: (
            {"BUY": 0, "HOLD": 1, "SELL": 2}.get(item["recommendation"], 3),
            -item["confidence"],
            item["ticker"],
        )
    )
    return {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "recommendations": recommendations,
    }
