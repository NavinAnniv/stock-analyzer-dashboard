import csv
import io
import logging
from pathlib import Path

from fastapi import Depends, FastAPI, HTTPException, Query, Response, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from .auth import authenticate_user, create_access_token, get_current_user, get_password_hash
from .config import get_settings
from .database import Base, engine, get_db
from .migrations import run_lightweight_migrations
from .models import User, WatchlistItem
from .portfolio import execute_trade, get_pnl_statement, get_portfolio_response
from .schemas import (
    DailyRecommendationsResponse,
    HoldingOut,
    LoginRequest,
    PnLStatementResponse,
    PortfolioResponse,
    PredictionResponse,
    SearchResult,
    SignupRequest,
    StockDetailResponse,
    TokenResponse,
    TradeOut,
    TradeRequest,
    UserOut,
    WatchlistCreate,
    WatchlistItemOut,
)
from .services import (
    get_daily_recommendations,
    get_prediction_only,
    get_stock_details,
    get_stock_snapshot,
    search_stocks,
)

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s | %(levelname)s | %(name)s | %(message)s",
)
logger = logging.getLogger("stock-analyzer")
settings = get_settings()

BASE_DIR = Path(__file__).resolve().parents[2]
FRONTEND_DIR = BASE_DIR / "frontend"
STATIC_DIR = FRONTEND_DIR / "static"

app = FastAPI(title=settings.app_name)
app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")

app.add_middleware(
    CORSMiddleware,
    allow_origins=[settings.frontend_origin, "http://localhost:3000", "http://localhost:5173"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.on_event("startup")
def startup_event():
    Base.metadata.create_all(bind=engine)
    run_lightweight_migrations()
    logger.info("Database initialized and application starting")


@app.exception_handler(Exception)
async def unhandled_exception_handler(_, exc: Exception):
    logger.exception("Unhandled exception: %s", exc)
    return JSONResponse(status_code=500, content={"detail": "Something went wrong"})


@app.get("/")
def serve_frontend():
    return FileResponse(FRONTEND_DIR / "index.html")


@app.get("/health")
def health_check():
    return {"status": "ok", "app": settings.app_name}


@app.post("/auth/signup", response_model=TokenResponse, status_code=status.HTTP_201_CREATED)
def signup(payload: SignupRequest, db: Session = Depends(get_db)):
    existing = db.scalar(select(User).where((User.email == payload.email.lower()) | (User.username == payload.username)))
    if existing:
        raise HTTPException(status_code=400, detail="A user with that email or username already exists")

    user = User(
        username=payload.username.strip(),
        email=payload.email.lower(),
        password_hash=get_password_hash(payload.password),
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    token = create_access_token(user.email)
    return TokenResponse(access_token=token, user=user)


@app.post("/auth/login", response_model=TokenResponse)
def login(payload: LoginRequest, db: Session = Depends(get_db)):
    user = authenticate_user(db, payload.email, payload.password)
    if not user:
        raise HTTPException(status_code=401, detail="Invalid email or password")
    token = create_access_token(user.email)
    return TokenResponse(access_token=token, user=user)


@app.get("/auth/me", response_model=UserOut)
def me(current_user: User = Depends(get_current_user)):
    return current_user


@app.get("/portfolio", response_model=PortfolioResponse)
def portfolio(current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    db.refresh(current_user)
    return get_portfolio_response(db, current_user)


@app.get("/portfolio/holdings", response_model=list[HoldingOut])
def holdings(current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return get_portfolio_response(db, current_user).holdings


@app.get("/portfolio/trades", response_model=list[TradeOut])
def trades(current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return get_pnl_statement(db, current_user).trades


@app.get("/portfolio/pnl", response_model=PnLStatementResponse)
def pnl_statement(current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    db.refresh(current_user)
    return get_pnl_statement(db, current_user)


@app.post("/portfolio/buy", response_model=TradeOut, status_code=status.HTTP_201_CREATED)
def buy_stock(
    payload: TradeRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    db.refresh(current_user)
    return execute_trade(
        db=db,
        user=current_user,
        ticker=payload.ticker,
        company_name=payload.company_name,
        quantity=payload.quantity,
        price=payload.price,
        fees=payload.fees,
        side="BUY",
    )


@app.post("/portfolio/sell", response_model=TradeOut, status_code=status.HTTP_201_CREATED)
def sell_stock(
    payload: TradeRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    db.refresh(current_user)
    return execute_trade(
        db=db,
        user=current_user,
        ticker=payload.ticker,
        company_name=payload.company_name,
        quantity=payload.quantity,
        price=payload.price,
        fees=payload.fees,
        side="SELL",
    )


@app.get("/recommendations/daily", response_model=DailyRecommendationsResponse)
def daily_recommendations(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    watchlist_items = db.scalars(
        select(WatchlistItem).where(WatchlistItem.user_id == current_user.id)
    ).all()
    tickers = [item.ticker for item in watchlist_items]
    holdings = get_portfolio_response(db, current_user).holdings
    tickers.extend([holding.ticker for holding in holdings])
    return get_daily_recommendations(tickers)


@app.get("/stocks/search", response_model=list[SearchResult])
async def stocks_search(q: str = Query(..., min_length=1)):
    return await search_stocks(q)


@app.get("/stocks/{ticker}", response_model=StockDetailResponse)
def stock_details(
    ticker: str,
    period: str = Query(default=settings.default_history_period),
    forecast_days: int = Query(default=settings.default_prediction_days, ge=3, le=60),
):
    try:
        return get_stock_details(ticker, period=period, forecast_days=forecast_days)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.get("/predict/{ticker}", response_model=PredictionResponse)
def predict_stock(ticker: str, days: int = Query(default=settings.default_prediction_days, ge=3, le=60)):
    try:
        return get_prediction_only(ticker, forecast_days=days)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.get("/watchlist", response_model=list[WatchlistItemOut])
def get_watchlist(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    items = db.scalars(
        select(WatchlistItem).where(WatchlistItem.user_id == current_user.id).order_by(WatchlistItem.created_at.desc())
    ).all()
    enriched = []
    for item in items:
        snapshot = get_stock_snapshot(item.ticker)
        enriched.append(
            WatchlistItemOut(
                id=item.id,
                ticker=item.ticker,
                company_name=item.company_name,
                note=item.note,
                alert_price=item.alert_price,
                created_at=item.created_at,
                **snapshot,
            )
        )
    return enriched


@app.post("/watchlist", response_model=WatchlistItemOut, status_code=status.HTTP_201_CREATED)
def add_watchlist_item(
    payload: WatchlistCreate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    item = WatchlistItem(
        ticker=payload.ticker.upper(),
        company_name=payload.company_name,
        note=payload.note,
        alert_price=payload.alert_price,
        user_id=current_user.id,
    )
    db.add(item)
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(status_code=400, detail="Ticker is already in your watchlist") from exc

    db.refresh(item)
    snapshot = get_stock_snapshot(item.ticker)
    return WatchlistItemOut(
        id=item.id,
        ticker=item.ticker,
        company_name=item.company_name,
        note=item.note,
        alert_price=item.alert_price,
        created_at=item.created_at,
        **snapshot,
    )


@app.delete("/watchlist/{ticker}", status_code=status.HTTP_204_NO_CONTENT)
def remove_watchlist_item(
    ticker: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    item = db.scalar(
        select(WatchlistItem).where(
            WatchlistItem.user_id == current_user.id,
            WatchlistItem.ticker == ticker.upper(),
        )
    )
    if not item:
        raise HTTPException(status_code=404, detail="Ticker not found in watchlist")
    db.delete(item)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@app.get("/watchlist/export/csv")
def export_watchlist_csv(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    items = db.scalars(select(WatchlistItem).where(WatchlistItem.user_id == current_user.id)).all()
    buffer = io.StringIO()
    writer = csv.writer(buffer)
    writer.writerow(["Ticker", "Company", "Note", "Alert Price", "Current Price", "Daily Change %"])
    for item in items:
        snapshot = get_stock_snapshot(item.ticker)
        writer.writerow(
            [
                item.ticker,
                item.company_name,
                item.note or "",
                item.alert_price or "",
                snapshot.get("current_price") or "",
                snapshot.get("daily_change_percent") or "",
            ]
        )
    return Response(
        content=buffer.getvalue(),
        media_type="text/csv",
        headers={"Content-Disposition": 'attachment; filename="watchlist.csv"'},
    )
