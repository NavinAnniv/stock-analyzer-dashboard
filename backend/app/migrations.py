from sqlalchemy import inspect, text

from .config import get_settings
from .database import engine

settings = get_settings()


def run_lightweight_migrations():
    inspector = inspect(engine)
    tables = set(inspector.get_table_names())

    if "users" in tables:
        user_columns = {column["name"] for column in inspector.get_columns("users")}
        statements = []
        if "cash_balance" not in user_columns:
            statements.append(
                f"ALTER TABLE users ADD COLUMN cash_balance FLOAT NOT NULL DEFAULT {settings.default_virtual_cash_balance}"
            )

        if statements:
            with engine.begin() as connection:
                for statement in statements:
                    connection.execute(text(statement))
