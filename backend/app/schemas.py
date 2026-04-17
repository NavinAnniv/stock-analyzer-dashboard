from datetime import datetime
from typing import Any

from pydantic import BaseModel, EmailStr, Field


class SignupRequest(BaseModel):
    username: str = Field(min_length=3, max_length=50)
    email: EmailStr
    password: str = Field(min_length=8, max_length=128)


class LoginRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=8, max_length=128)


class UserOut(BaseModel):
    id: int
    username: str
    email: EmailStr
    cash_balance: float
    created_at: datetime

    model_config = {"from_attributes": True}


class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: UserOut


class SearchResult(BaseModel):
    ticker: str
    name: str
    exchange: str | None = None
    exchange_display: str | None = None
    type: str | None = None


class PricePoint(BaseModel):
    date: str
    open: float
    high: float
    low: float
    close: float
    volume: int


class PredictionPoint(BaseModel):
    date: str
    predicted_close: float
    lower_bound: float
    upper_bound: float


class TechnicalIndicators(BaseModel):
    sma_20: list[float | None]
    ema_20: list[float | None]
    rsi_14: list[float | None]
    macd: list[float | None]
    macd_signal: list[float | None]
    bollinger_upper: list[float | None]
    bollinger_lower: list[float | None]
    latest_signal: str
    signal_reason: str


class FundamentalMetrics(BaseModel):
    revenue: float | None = None
    profit: float | None = None
    eps: float | None = None
    pe_ratio: float | None = None
    pb_ratio: float | None = None
    dividend_yield: float | None = None
    market_cap: float | None = None
    profit_margin: float | None = None
    balance_sheet_summary: dict[str, float | None]
    score: str


class NewsItem(BaseModel):
    title: str
    publisher: str | None = None
    link: str | None = None
    sentiment: str
    sentiment_score: float
    published_at: str | None = None


class StockDetailResponse(BaseModel):
    ticker: str
    company_name: str
    sector: str | None = None
    exchange: str | None = None
    currency: str | None = None
    current_price: float
    previous_close: float | None = None
    daily_change_percent: float | None = None
    volume: int | None = None
    market_cap: float | None = None
    trailing_pe: float | None = None
    price_history: list[PricePoint]
    technicals: TechnicalIndicators
    fundamentals: FundamentalMetrics
    prediction: list[PredictionPoint]
    news: list[NewsItem]
    raw_meta: dict[str, Any] = {}


class WatchlistCreate(BaseModel):
    ticker: str = Field(min_length=1, max_length=20)
    company_name: str = Field(min_length=1, max_length=255)
    note: str | None = Field(default=None, max_length=255)
    alert_price: float | None = None


class WatchlistItemOut(BaseModel):
    id: int
    ticker: str
    company_name: str
    exchange: str | None = None
    currency: str | None = None
    note: str | None = None
    alert_price: float | None = None
    created_at: datetime
    current_price: float | None = None
    daily_change_percent: float | None = None
    daily_gain_loss: float | None = None

    model_config = {"from_attributes": True}


class PredictionResponse(BaseModel):
    ticker: str
    model: str
    training_points: int
    forecast_days: int
    prediction: list[PredictionPoint]


class TradeRequest(BaseModel):
    ticker: str = Field(min_length=1, max_length=20)
    company_name: str = Field(min_length=1, max_length=255)
    quantity: float = Field(gt=0)
    price: float | None = Field(default=None, gt=0)
    fees: float = Field(default=0, ge=0)


class TradeOut(BaseModel):
    id: int
    ticker: str
    company_name: str
    exchange: str | None = None
    currency: str | None = None
    side: str
    quantity: float
    price: float
    fees: float
    total_value: float
    realized_pnl: float | None = None
    executed_at: datetime

    model_config = {"from_attributes": True}


class HoldingOut(BaseModel):
    id: int
    ticker: str
    company_name: str
    exchange: str | None = None
    currency: str | None = None
    quantity: float
    average_buy_price: float
    invested_amount: float
    current_price: float | None = None
    current_value: float | None = None
    daily_change_percent: float | None = None
    unrealized_pnl: float | None = None
    unrealized_pnl_percent: float | None = None
    created_at: datetime
    updated_at: datetime

    model_config = {"from_attributes": True}


class PortfolioSummary(BaseModel):
    cash_balance: float
    holdings_value: float
    total_equity: float
    total_invested: float
    realized_pnl: float
    unrealized_pnl: float
    total_pnl: float
    holdings_count: int


class PortfolioResponse(BaseModel):
    summary: PortfolioSummary
    holdings: list[HoldingOut]
    recent_trades: list[TradeOut]


class PnLStatementResponse(BaseModel):
    generated_at: str
    summary: PortfolioSummary
    holdings: list[HoldingOut]
    trades: list[TradeOut]


class RecommendationItem(BaseModel):
    ticker: str
    company_name: str
    exchange: str | None = None
    currency: str | None = None
    current_price: float
    recommendation: str
    confidence: int
    target_price: float | None = None
    expected_return_percent: float | None = None
    reasons: list[str]


class DailyRecommendationsResponse(BaseModel):
    generated_at: str
    recommendations: list[RecommendationItem]
