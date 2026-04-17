from datetime import datetime, timezone

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from .models import PortfolioHolding, Trade, User
from .schemas import HoldingOut, PortfolioResponse, PortfolioSummary, PnLStatementResponse, TradeOut
from .services import _resolve_ticker_symbol, get_stock_snapshot


def _round(value: float) -> float:
    return round(float(value), 2)


def _build_holding_out(holding: PortfolioHolding) -> HoldingOut:
    snapshot = get_stock_snapshot(holding.ticker)
    current_price = snapshot.get("current_price") or 0
    current_value = holding.quantity * current_price
    unrealized_pnl = current_value - holding.invested_amount
    unrealized_pnl_percent = (
        (unrealized_pnl / holding.invested_amount) * 100 if holding.invested_amount else 0
    )

    return HoldingOut(
        id=holding.id,
        ticker=holding.ticker,
        company_name=holding.company_name,
        exchange=holding.exchange,
        currency=holding.currency,
        quantity=_round(holding.quantity),
        average_buy_price=_round(holding.average_buy_price),
        invested_amount=_round(holding.invested_amount),
        current_price=_round(current_price) if current_price else None,
        current_value=_round(current_value),
        daily_change_percent=snapshot.get("daily_change_percent"),
        unrealized_pnl=_round(unrealized_pnl),
        unrealized_pnl_percent=_round(unrealized_pnl_percent),
        created_at=holding.created_at,
        updated_at=holding.updated_at,
    )


def _portfolio_summary(user: User, holdings_out: list[HoldingOut], trades: list[Trade]) -> PortfolioSummary:
    holdings_value = sum(item.current_value or 0 for item in holdings_out)
    total_invested = sum(item.invested_amount for item in holdings_out)
    realized_pnl = sum(trade.realized_pnl or 0 for trade in trades if trade.side == "SELL")
    unrealized_pnl = sum(item.unrealized_pnl or 0 for item in holdings_out)
    total_equity = user.cash_balance + holdings_value
    return PortfolioSummary(
        cash_balance=_round(user.cash_balance),
        holdings_value=_round(holdings_value),
        total_equity=_round(total_equity),
        total_invested=_round(total_invested),
        realized_pnl=_round(realized_pnl),
        unrealized_pnl=_round(unrealized_pnl),
        total_pnl=_round(realized_pnl + unrealized_pnl),
        holdings_count=len(holdings_out),
    )


def execute_trade(
    *,
    db: Session,
    user: User,
    ticker: str,
    company_name: str,
    quantity: float,
    price: float | None,
    fees: float,
    side: str,
) -> Trade:
    symbol = _resolve_ticker_symbol(ticker)
    snapshot = get_stock_snapshot(symbol)
    market_price = snapshot.get("current_price")
    trade_price = price or market_price
    if trade_price is None:
        raise HTTPException(status_code=400, detail="Unable to fetch a live price for this ticker")

    holding = db.scalar(
        select(PortfolioHolding).where(
            PortfolioHolding.user_id == user.id,
            PortfolioHolding.ticker == symbol,
        )
    )

    quantity = float(quantity)
    fees = float(fees)
    trade_price = float(trade_price)

    if side == "BUY":
        total_cost = (quantity * trade_price) + fees
        if user.cash_balance < total_cost:
            raise HTTPException(status_code=400, detail="Insufficient cash balance for this trade")

        if holding is None:
            holding = PortfolioHolding(
                user_id=user.id,
                ticker=symbol,
                company_name=company_name,
                exchange=snapshot.get("exchange"),
                currency=snapshot.get("currency"),
                quantity=0,
                average_buy_price=0,
                invested_amount=0,
            )
            db.add(holding)

        holding.company_name = company_name
        holding.exchange = snapshot.get("exchange")
        holding.currency = snapshot.get("currency")
        holding.quantity += quantity
        holding.invested_amount += total_cost
        holding.average_buy_price = holding.invested_amount / holding.quantity if holding.quantity else 0
        user.cash_balance -= total_cost

        trade = Trade(
            user_id=user.id,
            ticker=symbol,
            company_name=company_name,
            exchange=snapshot.get("exchange"),
            currency=snapshot.get("currency"),
            side="BUY",
            quantity=quantity,
            price=trade_price,
            fees=fees,
            total_value=total_cost,
        )
    else:
        if holding is None or holding.quantity < quantity:
            raise HTTPException(status_code=400, detail="Not enough shares in holdings to sell")

        cost_basis = holding.average_buy_price * quantity
        proceeds = (quantity * trade_price) - fees
        realized_pnl = proceeds - cost_basis

        holding.quantity -= quantity
        holding.invested_amount = max(holding.invested_amount - cost_basis, 0)
        holding.average_buy_price = (
            holding.invested_amount / holding.quantity if holding.quantity > 0 else 0
        )
        user.cash_balance += proceeds

        trade = Trade(
            user_id=user.id,
            ticker=symbol,
            company_name=holding.company_name,
            exchange=holding.exchange,
            currency=holding.currency,
            side="SELL",
            quantity=quantity,
            price=trade_price,
            fees=fees,
            total_value=proceeds,
            realized_pnl=realized_pnl,
        )
        if holding.quantity <= 0:
            db.delete(holding)

    db.add(trade)
    db.commit()
    db.refresh(user)
    db.refresh(trade)
    return trade


def get_portfolio_response(db: Session, user: User) -> PortfolioResponse:
    holdings = db.scalars(
        select(PortfolioHolding)
        .where(PortfolioHolding.user_id == user.id)
        .order_by(PortfolioHolding.updated_at.desc())
    ).all()
    trades = db.scalars(
        select(Trade).where(Trade.user_id == user.id).order_by(Trade.executed_at.desc())
    ).all()
    holdings_out = [_build_holding_out(holding) for holding in holdings]
    summary = _portfolio_summary(user, holdings_out, trades)
    return PortfolioResponse(
        summary=summary,
        holdings=holdings_out,
        recent_trades=[TradeOut.model_validate(trade) for trade in trades[:10]],
    )


def get_pnl_statement(db: Session, user: User) -> PnLStatementResponse:
    holdings = db.scalars(
        select(PortfolioHolding)
        .where(PortfolioHolding.user_id == user.id)
        .order_by(PortfolioHolding.updated_at.desc())
    ).all()
    trades = db.scalars(
        select(Trade).where(Trade.user_id == user.id).order_by(Trade.executed_at.desc())
    ).all()
    holdings_out = [_build_holding_out(holding) for holding in holdings]
    summary = _portfolio_summary(user, holdings_out, trades)
    return PnLStatementResponse(
        generated_at=datetime.now(timezone.utc).isoformat(),
        summary=summary,
        holdings=holdings_out,
        trades=[TradeOut.model_validate(trade) for trade in trades],
    )
