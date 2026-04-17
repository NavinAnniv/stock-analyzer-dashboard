const { useEffect, useMemo, useRef, useState } = React;

const formatterCache = new Map();

const API = {
  async request(path, options = {}) {
    const token = localStorage.getItem("stock-analyzer-token");
    const headers = {
      "Content-Type": "application/json",
      ...(options.headers || {}),
    };
    if (token) headers.Authorization = `Bearer ${token}`;

    const response = await fetch(path, { ...options, headers });
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      throw new Error(data.detail || "Request failed");
    }
    if (response.status === 204) return null;
    return response.json();
  },
  signup(payload) {
    return this.request("/auth/signup", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },
  login(payload) {
    return this.request("/auth/login", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },
  me() {
    return this.request("/auth/me");
  },
  search(query) {
    return this.request(`/stocks/search?q=${encodeURIComponent(query)}`);
  },
  stock(ticker, period = "6mo", forecastDays = 14) {
    return this.request(
      `/stocks/${ticker}?period=${encodeURIComponent(period)}&forecast_days=${forecastDays}`
    );
  },
  portfolio() {
    return this.request("/portfolio");
  },
  pnl() {
    return this.request("/portfolio/pnl");
  },
  buy(payload) {
    return this.request("/portfolio/buy", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },
  sell(payload) {
    return this.request("/portfolio/sell", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },
  dailyRecommendations() {
    return this.request("/recommendations/daily");
  },
  watchlist() {
    return this.request("/watchlist");
  },
  addWatchlist(payload) {
    return this.request("/watchlist", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },
  removeWatchlist(ticker) {
    return this.request(`/watchlist/${ticker}`, { method: "DELETE" });
  },
  async exportWatchlist() {
    const token = localStorage.getItem("stock-analyzer-token");
    const response = await fetch("/watchlist/export/csv", {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!response.ok) {
      throw new Error("Unable to export watchlist");
    }
    return response.blob();
  },
};

function getFormatter(currencyCode = "USD", compact = false) {
  const normalizedCode = currencyCode || "USD";
  const cacheKey = `${normalizedCode}:${compact ? "compact" : "standard"}`;

  if (!formatterCache.has(cacheKey)) {
    formatterCache.set(
      cacheKey,
      new Intl.NumberFormat(normalizedCode === "INR" ? "en-IN" : "en-US", {
        style: "currency",
        currency: normalizedCode,
        notation: compact ? "compact" : "standard",
        maximumFractionDigits: 2,
      })
    );
  }

  return formatterCache.get(cacheKey);
}

function formatMoney(value, currencyCode = "USD") {
  if (value === null || value === undefined || Number.isNaN(value)) return "N/A";
  return getFormatter(currencyCode).format(value);
}

function formatCompact(value, currencyCode = null) {
  if (value === null || value === undefined || Number.isNaN(value)) return "N/A";
  if (currencyCode) {
    return getFormatter(currencyCode, true).format(value);
  }
  return new Intl.NumberFormat("en-US", {
    notation: "compact",
    maximumFractionDigits: 2,
  }).format(value);
}

function formatPercent(value) {
  if (value === null || value === undefined || Number.isNaN(value)) return "N/A";
  const sign = value > 0 ? "+" : "";
  return `${sign}${value.toFixed(2)}%`;
}

function signalClass(signal) {
  if (signal === "buy") return "signal-buy";
  if (signal === "sell") return "signal-sell";
  return "signal-neutral";
}

function sideClass(side) {
  return side === "BUY" ? "text-emerald-600" : "text-rose-600";
}

function navButtonClass(active) {
  return active
    ? "rounded-2xl bg-slate-900 px-4 py-2 text-sm font-semibold text-white dark:bg-white dark:text-slate-900"
    : "rounded-2xl border border-slate-300 px-4 py-2 text-sm font-medium dark:border-slate-600";
}

function useTheme() {
  const [theme, setTheme] = useState(localStorage.getItem("stock-analyzer-theme") || "dark");

  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle("dark", theme === "dark");
    document.body.classList.toggle("dark", theme === "dark");
    localStorage.setItem("stock-analyzer-theme", theme);
  }, [theme]);

  return [theme, setTheme];
}

function PriceChart({ stock }) {
  const canvasRef = useRef(null);
  const chartRef = useRef(null);

  useEffect(() => {
    if (!stock || !canvasRef.current) return;

    const stockCurrency = stock.currency || "USD";
    const labels = stock.price_history.map((point) => point.date);
    const prices = stock.price_history.map((point) => point.close);
    const sma = stock.technicals.sma_20;
    const ema = stock.technicals.ema_20;
    const upper = stock.technicals.bollinger_upper;
    const lower = stock.technicals.bollinger_lower;
    const predictionLabels = stock.prediction.map((point) => point.date);
    const predictionPrices = stock.prediction.map((point) => point.predicted_close);

    if (chartRef.current) chartRef.current.destroy();

    chartRef.current = new Chart(canvasRef.current, {
      type: "line",
      data: {
        labels: [...labels, ...predictionLabels],
        datasets: [
          {
            label: "Close",
            data: [...prices, ...new Array(predictionLabels.length).fill(null)],
            borderColor: "#0f766e",
            backgroundColor: "rgba(15,118,110,0.12)",
            tension: 0.35,
            borderWidth: 3,
          },
          {
            label: "SMA 20",
            data: [...sma, ...new Array(predictionLabels.length).fill(null)],
            borderColor: "#f97316",
            borderWidth: 2,
            tension: 0.3,
          },
          {
            label: "EMA 20",
            data: [...ema, ...new Array(predictionLabels.length).fill(null)],
            borderColor: "#8b5cf6",
            borderWidth: 2,
            tension: 0.3,
          },
          {
            label: "Bollinger Upper",
            data: [...upper, ...new Array(predictionLabels.length).fill(null)],
            borderColor: "rgba(148,163,184,0.75)",
            borderDash: [6, 4],
            borderWidth: 1.5,
            pointRadius: 0,
          },
          {
            label: "Bollinger Lower",
            data: [...lower, ...new Array(predictionLabels.length).fill(null)],
            borderColor: "rgba(148,163,184,0.75)",
            borderDash: [6, 4],
            borderWidth: 1.5,
            pointRadius: 0,
          },
          {
            label: "Predicted",
            data: [...new Array(labels.length).fill(null), ...predictionPrices],
            borderColor: "#22c55e",
            borderDash: [8, 5],
            borderWidth: 2.5,
            tension: 0.35,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { intersect: false, mode: "index" },
        plugins: {
          legend: {
            labels: {
              color: document.documentElement.classList.contains("dark") ? "#e2e8f0" : "#0f172a",
            },
          },
        },
        scales: {
          x: {
            ticks: {
              color: document.documentElement.classList.contains("dark") ? "#94a3b8" : "#475569",
            },
            grid: { color: "rgba(148,163,184,0.16)" },
          },
          y: {
            ticks: {
              color: document.documentElement.classList.contains("dark") ? "#94a3b8" : "#475569",
              callback: (value) => formatMoney(value, stockCurrency),
            },
            grid: { color: "rgba(148,163,184,0.16)" },
          },
        },
      },
    });

    return () => chartRef.current && chartRef.current.destroy();
  }, [stock]);

  return <canvas ref={canvasRef}></canvas>;
}

function MetricCard({ label, value, accent }) {
  return (
    <div className="rounded-3xl border border-white/40 bg-white/70 p-4 shadow-panel dark:border-slate-700 dark:bg-slate-900/65">
      <p className="text-sm uppercase tracking-[0.2em] text-slate-500 dark:text-slate-400">{label}</p>
      <p className={`mt-3 text-2xl font-semibold ${accent || ""}`}>{value}</p>
    </div>
  );
}

function TradeTicket({ stock, onTrade, tradeBusy }) {
  const [quantity, setQuantity] = useState("1");
  const [price, setPrice] = useState("");
  const [fees, setFees] = useState("0");

  useEffect(() => {
    setPrice(stock?.current_price ? String(stock.current_price) : "");
  }, [stock?.ticker, stock?.current_price]);

  if (!stock) return null;

  const payload = {
    ticker: stock.ticker,
    company_name: stock.company_name,
    quantity: Number(quantity),
    price: price ? Number(price) : null,
    fees: fees ? Number(fees) : 0,
  };

  return (
    <div className="rounded-[2rem] border border-white/50 panel-glow p-6 shadow-panel dark:border-slate-700/80">
      <h3 className="text-xl font-bold">Trading Account</h3>
      <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">
        Place simulated buy and sell orders against your portfolio balance.
      </p>
      <div className="mt-5 grid gap-3 sm:grid-cols-3">
        <input
          className="rounded-2xl border border-slate-200 bg-white/80 px-4 py-3 outline-none dark:border-slate-700 dark:bg-slate-900/60"
          value={quantity}
          onChange={(event) => setQuantity(event.target.value)}
          placeholder="Quantity"
          type="number"
          min="0"
          step="0.01"
        />
        <input
          className="rounded-2xl border border-slate-200 bg-white/80 px-4 py-3 outline-none dark:border-slate-700 dark:bg-slate-900/60"
          value={price}
          onChange={(event) => setPrice(event.target.value)}
          placeholder="Price"
          type="number"
          min="0"
          step="0.01"
        />
        <input
          className="rounded-2xl border border-slate-200 bg-white/80 px-4 py-3 outline-none dark:border-slate-700 dark:bg-slate-900/60"
          value={fees}
          onChange={(event) => setFees(event.target.value)}
          placeholder="Fees"
          type="number"
          min="0"
          step="0.01"
        />
      </div>
      <div className="mt-4 flex flex-wrap gap-3">
        <button
          className="rounded-2xl bg-emerald-600 px-4 py-3 font-semibold text-white disabled:opacity-60"
          disabled={tradeBusy}
          onClick={() => onTrade("BUY", payload)}
        >
          {tradeBusy ? "Working..." : `Buy ${stock.ticker}`}
        </button>
        <button
          className="rounded-2xl bg-rose-600 px-4 py-3 font-semibold text-white disabled:opacity-60"
          disabled={tradeBusy}
          onClick={() => onTrade("SELL", payload)}
        >
          {tradeBusy ? "Working..." : `Sell ${stock.ticker}`}
        </button>
      </div>
    </div>
  );
}

function AuthPanel({ mode, setMode, onSubmit, loading, error }) {
  const [form, setForm] = useState({ username: "", email: "", password: "" });

  return (
    <div className="mx-auto max-w-md rounded-[2rem] border border-white/60 panel-glow p-8 shadow-panel dark:border-slate-700/80">
      <div className="mb-8">
        <p className="text-sm uppercase tracking-[0.35em] text-ocean dark:text-teal-300">Stock Intelligence</p>
        <h1 className="mt-3 text-4xl font-black leading-tight">Analyze markets with one focused workspace.</h1>
        <p className="mt-3 text-sm text-slate-600 dark:text-slate-300">
          Search Indian stocks like TCS, INFY, RELIANCE, or HDFCBANK, track your watchlist, and inspect signals.
        </p>
      </div>

      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit(form);
        }}
      >
        {mode === "signup" && (
          <input
            className="w-full rounded-2xl border border-slate-200 bg-white/80 px-4 py-3 outline-none transition focus:border-ocean dark:border-slate-700 dark:bg-slate-900/60"
            placeholder="Username"
            value={form.username}
            onChange={(event) => setForm({ ...form, username: event.target.value })}
          />
        )}
        <input
          className="w-full rounded-2xl border border-slate-200 bg-white/80 px-4 py-3 outline-none transition focus:border-ocean dark:border-slate-700 dark:bg-slate-900/60"
          placeholder="Email"
          type="email"
          value={form.email}
          onChange={(event) => setForm({ ...form, email: event.target.value })}
        />
        <input
          className="w-full rounded-2xl border border-slate-200 bg-white/80 px-4 py-3 outline-none transition focus:border-ocean dark:border-slate-700 dark:bg-slate-900/60"
          placeholder="Password"
          type="password"
          value={form.password}
          onChange={(event) => setForm({ ...form, password: event.target.value })}
        />

        {error && <p className="rounded-2xl bg-rose-50 px-4 py-3 text-sm text-rose-700 dark:bg-rose-950/40 dark:text-rose-300">{error}</p>}

        <button
          className="w-full rounded-2xl bg-ocean px-4 py-3 font-semibold text-white transition hover:bg-teal-700 disabled:cursor-not-allowed disabled:opacity-70"
          disabled={loading}
        >
          {loading ? "Working..." : mode === "signup" ? "Create Account" : "Login"}
        </button>
      </form>

      <button
        className="mt-5 text-sm text-slate-600 underline underline-offset-4 dark:text-slate-300"
        onClick={() => setMode(mode === "signup" ? "login" : "signup")}
      >
        {mode === "signup" ? "Already have an account? Login" : "Need an account? Sign up"}
      </button>
    </div>
  );
}

function App() {
  const [theme, setTheme] = useTheme();
  const [authMode, setAuthMode] = useState("login");
  const [user, setUser] = useState(null);
  const [authError, setAuthError] = useState("");
  const [authLoading, setAuthLoading] = useState(false);
  const [query, setQuery] = useState("TCS");
  const [currentPage, setCurrentPage] = useState("market");
  const [searchResults, setSearchResults] = useState([]);
  const [selectedStock, setSelectedStock] = useState(null);
  const [selectedTicker, setSelectedTicker] = useState("TCS");
  const [dashboardError, setDashboardError] = useState("");
  const [loadingStock, setLoadingStock] = useState(false);
  const [watchlist, setWatchlist] = useState([]);
  const [period, setPeriod] = useState("6mo");
  const [portfolio, setPortfolio] = useState(null);
  const [pnlStatement, setPnlStatement] = useState(null);
  const [recommendations, setRecommendations] = useState(null);
  const [tradeBusy, setTradeBusy] = useState(false);

  const watchlistTickers = useMemo(() => new Set(watchlist.map((item) => item.ticker)), [watchlist]);

  useEffect(() => {
    const token = localStorage.getItem("stock-analyzer-token");
    if (!token) return;
    API.me()
      .then((currentUser) => {
        setUser(currentUser);
        loadWatchlist();
        loadPortfolio();
        loadRecommendations();
      })
      .catch(() => {
        localStorage.removeItem("stock-analyzer-token");
      });
  }, []);

  useEffect(() => {
    if (user) {
      fetchStock(selectedTicker, period);
    }
  }, [user, period]);

  useEffect(() => {
    if (!user) return;
    const interval = setInterval(() => {
      loadWatchlist();
      loadPortfolio();
      loadRecommendations();
      if (selectedTicker) {
        fetchStock(selectedTicker, period);
      }
    }, 60000);
    return () => clearInterval(interval);
  }, [user, selectedTicker, period]);

  async function handleAuth(form) {
    setAuthLoading(true);
    setAuthError("");
    try {
      const payload =
        authMode === "signup"
          ? { username: form.username, email: form.email, password: form.password }
          : { email: form.email, password: form.password };
      const data = authMode === "signup" ? await API.signup(payload) : await API.login(payload);
      localStorage.setItem("stock-analyzer-token", data.access_token);
      setUser(data.user);
      await loadWatchlist();
      await loadPortfolio();
      await loadRecommendations();
      await fetchStock(selectedTicker, period);
    } catch (error) {
      setAuthError(error.message);
    } finally {
      setAuthLoading(false);
    }
  }

  async function loadWatchlist() {
    try {
      const items = await API.watchlist();
      setWatchlist(items);
    } catch (error) {
      setDashboardError(error.message);
    }
  }

  async function loadPortfolio() {
    try {
      const data = await API.portfolio();
      setPortfolio(data);
      const statement = await API.pnl();
      setPnlStatement(statement);
    } catch (error) {
      setDashboardError(error.message);
    }
  }

  async function loadRecommendations() {
    try {
      const data = await API.dailyRecommendations();
      setRecommendations(data);
    } catch (error) {
      setDashboardError(error.message);
    }
  }

  async function fetchStock(ticker, selectedPeriod = period) {
    setLoadingStock(true);
    setDashboardError("");
    try {
      const data = await API.stock(ticker, selectedPeriod, 14);
      setSelectedStock(data);
      setSelectedTicker(data.ticker);
    } catch (error) {
      setDashboardError(error.message);
    } finally {
      setLoadingStock(false);
    }
  }

  async function handleSearch() {
    setDashboardError("");
    try {
      const data = await API.search(query);
      setSearchResults(data);
      if (data[0]?.ticker) {
        setCurrentPage("market");
        fetchStock(data[0].ticker, period);
      }
    } catch (error) {
      setDashboardError(error.message);
    }
  }

  async function addToWatchlist() {
    if (!selectedStock) return;
    try {
      await API.addWatchlist({
        ticker: selectedStock.ticker,
        company_name: selectedStock.company_name,
        note: `Tracked from dashboard on ${new Date().toLocaleDateString()}`,
      });
      await loadWatchlist();
    } catch (error) {
      setDashboardError(error.message);
    }
  }

  async function handleTrade(side, payload) {
    setTradeBusy(true);
    setDashboardError("");
    try {
      if (!payload.quantity || payload.quantity <= 0) {
        throw new Error("Enter a valid quantity");
      }
      if (side === "BUY") {
        await API.buy(payload);
      } else {
        await API.sell(payload);
      }
      await loadPortfolio();
      await loadRecommendations();
      await fetchStock(payload.ticker, period);
    } catch (error) {
      setDashboardError(error.message);
    } finally {
      setTradeBusy(false);
    }
  }

  async function removeFromWatchlist(ticker) {
    try {
      await API.removeWatchlist(ticker);
      await loadWatchlist();
    } catch (error) {
      setDashboardError(error.message);
    }
  }

  async function exportWatchlist() {
    try {
      const blob = await API.exportWatchlist();
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "watchlist.csv";
      link.click();
      window.URL.revokeObjectURL(url);
    } catch (error) {
      setDashboardError(error.message);
    }
  }

  function logout() {
    localStorage.removeItem("stock-analyzer-token");
    setUser(null);
    setWatchlist([]);
    setSelectedStock(null);
    setPortfolio(null);
    setPnlStatement(null);
    setRecommendations(null);
  }

  if (!user) {
    return (
      <div className="flex min-h-screen items-center justify-center p-6">
        <AuthPanel
          mode={authMode}
          setMode={setAuthMode}
          onSubmit={handleAuth}
          loading={authLoading}
          error={authError}
        />
      </div>
    );
  }

  return (
    <div className="min-h-screen px-4 py-6 md:px-8">
      <header className="mb-6 flex flex-col gap-4 rounded-[2rem] border border-white/50 panel-glow p-6 shadow-panel dark:border-slate-700/80 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <p className="text-sm uppercase tracking-[0.35em] text-ocean dark:text-teal-300">Dashboard</p>
          <h1 className="mt-2 text-3xl font-black">Stock Analyzer</h1>
          <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">
            Welcome back, {user.username}. Explore NSE and BSE stocks, inspect signals, and keep your watchlist moving.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <button className={navButtonClass(currentPage === "market")} onClick={() => setCurrentPage("market")}>
            Market
          </button>
          <button className={navButtonClass(currentPage === "watchlist")} onClick={() => setCurrentPage("watchlist")}>
            Watchlist
          </button>
          <button className={navButtonClass(currentPage === "portfolio")} onClick={() => setCurrentPage("portfolio")}>
            Portfolio
          </button>
          <button
            className={navButtonClass(currentPage === "recommendations")}
            onClick={() => setCurrentPage("recommendations")}
          >
            Recommendations
          </button>
          <button
            className="rounded-2xl border border-slate-300 px-4 py-2 text-sm font-medium dark:border-slate-600"
            onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
          >
            {theme === "dark" ? "Light Mode" : "Dark Mode"}
          </button>
          <button
            className="rounded-2xl border border-slate-300 px-4 py-2 text-sm font-medium dark:border-slate-600"
            onClick={exportWatchlist}
          >
            Export CSV
          </button>
          <button
            className="rounded-2xl bg-slate-900 px-4 py-2 text-sm font-medium text-white dark:bg-white dark:text-slate-900"
            onClick={logout}
          >
            Logout
          </button>
        </div>
      </header>

      <div className="grid gap-6 xl:grid-cols-[320px_minmax(0,1fr)]">
        <aside className="space-y-6">
          <section className="rounded-[2rem] border border-white/50 panel-glow p-5 shadow-panel dark:border-slate-700/80">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold">Account</h2>
              <span className="rounded-full bg-emerald-100 px-3 py-1 text-xs font-semibold uppercase text-emerald-700">
                Paper Trading
              </span>
            </div>
            <div className="mt-4 grid gap-3">
              <MetricCard
                label="Cash Balance"
                value={formatMoney(portfolio?.summary?.cash_balance, selectedStock?.currency || "INR")}
              />
              <MetricCard
                label="Total Equity"
                value={formatMoney(portfolio?.summary?.total_equity, selectedStock?.currency || "INR")}
              />
              <MetricCard
                label="Total P&L"
                value={formatMoney(
                  (portfolio?.summary?.total_pnl ?? null),
                  selectedStock?.currency || "INR"
                )}
                accent={(portfolio?.summary?.total_pnl || 0) >= 0 ? "text-emerald-600" : "text-rose-600"}
              />
            </div>
          </section>

          <section className="rounded-[2rem] border border-white/50 panel-glow p-5 shadow-panel dark:border-slate-700/80">
            <h2 className="text-lg font-bold">Search Stocks</h2>
            <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">
              Indian market examples: `TCS`, `INFY`, `RELIANCE`, `SBIN`, or full Yahoo symbols like `TCS.NS`.
            </p>
            <div className="mt-4 flex gap-2">
              <input
                className="flex-1 rounded-2xl border border-slate-200 bg-white/80 px-4 py-3 outline-none dark:border-slate-700 dark:bg-slate-900/60"
                placeholder="Indian ticker or company name"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => event.key === "Enter" && handleSearch()}
              />
              <button className="rounded-2xl bg-ocean px-4 py-3 font-semibold text-white" onClick={handleSearch}>
                Search
              </button>
            </div>
            <div className="mt-4 space-y-2">
              {searchResults.slice(0, 5).map((result) => (
                <button
                  key={result.ticker}
                  className="w-full rounded-2xl border border-slate-200 px-4 py-3 text-left transition hover:border-ocean dark:border-slate-700"
                  onClick={() => fetchStock(result.ticker, period)}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-semibold">{result.ticker}</span>
                    <span className="text-xs uppercase text-slate-500">
                      {result.exchange_display || result.exchange || result.type || "equity"}
                    </span>
                  </div>
                  <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">{result.name}</p>
                </button>
              ))}
            </div>
          </section>

        </aside>

        <main className="space-y-6">
          {dashboardError && (
            <div className="rounded-3xl bg-rose-50 px-5 py-4 text-sm text-rose-700 dark:bg-rose-950/40 dark:text-rose-300">
              {dashboardError}
            </div>
          )}

          {loadingStock && (
            <div className="rounded-3xl border border-white/50 panel-glow p-5 shadow-panel dark:border-slate-700/80">
              Loading stock data...
            </div>
          )}

          {currentPage === "market" && selectedStock && !loadingStock && (
            <>
              <section className="rounded-[2rem] border border-white/50 panel-glow p-6 shadow-panel dark:border-slate-700/80">
                <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
                  <div>
                    <div className="flex flex-wrap items-center gap-3">
                      <h2 className="text-3xl font-black">{selectedStock.ticker}</h2>
                      <span className="rounded-full bg-sand px-3 py-1 text-xs font-semibold uppercase tracking-[0.2em] text-ember">
                        {selectedStock.exchange || selectedStock.sector || "Market"}
                      </span>
                    </div>
                    <p className="mt-2 text-lg text-slate-600 dark:text-slate-300">{selectedStock.company_name}</p>
                    <div className="mt-4 flex flex-wrap items-center gap-3">
                      <span className="text-4xl font-black">
                        {formatMoney(selectedStock.current_price, selectedStock.currency || "USD")}
                      </span>
                      <span className={selectedStock.daily_change_percent >= 0 ? "text-emerald-600" : "text-rose-600"}>
                        {formatPercent(selectedStock.daily_change_percent)}
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-3">
                    <select
                      value={period}
                      onChange={(event) => setPeriod(event.target.value)}
                      className="rounded-2xl border border-slate-300 bg-white/80 px-4 py-3 dark:border-slate-700 dark:bg-slate-900/60"
                    >
                      <option value="1mo">1 Month</option>
                      <option value="3mo">3 Months</option>
                      <option value="6mo">6 Months</option>
                      <option value="1y">1 Year</option>
                    </select>
                    <button
                      className="rounded-2xl bg-slate-900 px-4 py-3 font-semibold text-white dark:bg-white dark:text-slate-900"
                      onClick={addToWatchlist}
                      disabled={watchlistTickers.has(selectedStock.ticker)}
                    >
                      {watchlistTickers.has(selectedStock.ticker) ? "In Watchlist" : "Add to Watchlist"}
                    </button>
                  </div>
                </div>

                <div className="mt-6 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
                  <MetricCard
                    label="Market Cap"
                    value={formatCompact(selectedStock.market_cap, selectedStock.currency || null)}
                  />
                  <MetricCard label="Volume" value={formatCompact(selectedStock.volume)} />
                  <MetricCard label="PE Ratio" value={selectedStock.trailing_pe?.toFixed?.(2) || "N/A"} />
                  <MetricCard
                    label="Signal"
                    value={selectedStock.technicals.latest_signal.toUpperCase()}
                    accent={signalClass(selectedStock.technicals.latest_signal)}
                  />
                </div>
              </section>

              <TradeTicket stock={selectedStock} onTrade={handleTrade} tradeBusy={tradeBusy} />

              <section className="rounded-[2rem] border border-white/50 panel-glow p-6 shadow-panel dark:border-slate-700/80">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-xl font-bold">Price, Indicators, and Forecast</h3>
                    <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
                      Historical close, SMA, EMA, Bollinger Bands, and projected price trend.
                    </p>
                  </div>
                  <div className="rounded-full bg-slate-100 px-4 py-2 text-xs font-semibold uppercase tracking-[0.2em] dark:bg-slate-800">
                    {selectedStock.raw_meta.model}
                  </div>
                </div>
                <div className="mt-6 h-[420px]">
                  <PriceChart stock={selectedStock} />
                </div>
              </section>

              <section className="grid gap-6 lg:grid-cols-2">
                <div className="rounded-[2rem] border border-white/50 panel-glow p-6 shadow-panel dark:border-slate-700/80">
                  <h3 className="text-xl font-bold">Technical Analysis</h3>
                  <p className={`mt-3 text-sm font-semibold uppercase tracking-[0.2em] ${signalClass(selectedStock.technicals.latest_signal)}`}>
                    {selectedStock.technicals.latest_signal}
                  </p>
                  <p className="mt-3 text-sm text-slate-600 dark:text-slate-300">{selectedStock.technicals.signal_reason}</p>

                  <div className="mt-5 grid gap-4 sm:grid-cols-2">
                    <MetricCard
                      label="Latest RSI"
                      value={
                        selectedStock.technicals.rsi_14
                          .filter((value) => value !== null)
                          .slice(-1)[0]
                          ?.toFixed?.(2) || "N/A"
                      }
                    />
                    <MetricCard
                      label="Latest MACD"
                      value={
                        selectedStock.technicals.macd
                          .filter((value) => value !== null)
                          .slice(-1)[0]
                          ?.toFixed?.(2) || "N/A"
                      }
                    />
                  </div>
                </div>

                <div className="rounded-[2rem] border border-white/50 panel-glow p-6 shadow-panel dark:border-slate-700/80">
                  <h3 className="text-xl font-bold">Fundamental Analysis</h3>
                  <p className="mt-3 text-sm uppercase tracking-[0.2em] text-slate-500 dark:text-slate-400">
                    Score: <span className="font-semibold text-slate-900 dark:text-white">{selectedStock.fundamentals.score}</span>
                  </p>
                  <div className="mt-5 grid gap-4 sm:grid-cols-2">
                    <MetricCard
                      label="Revenue"
                      value={formatCompact(selectedStock.fundamentals.revenue, selectedStock.currency || null)}
                    />
                    <MetricCard
                      label="Profit"
                      value={formatCompact(selectedStock.fundamentals.profit, selectedStock.currency || null)}
                    />
                    <MetricCard label="EPS" value={selectedStock.fundamentals.eps?.toFixed?.(2) || "N/A"} />
                    <MetricCard label="PB Ratio" value={selectedStock.fundamentals.pb_ratio?.toFixed?.(2) || "N/A"} />
                    <MetricCard
                      label="Dividend Yield"
                      value={
                        selectedStock.fundamentals.dividend_yield !== null &&
                        selectedStock.fundamentals.dividend_yield !== undefined
                          ? formatPercent(selectedStock.fundamentals.dividend_yield * 100)
                          : "N/A"
                      }
                    />
                    <MetricCard
                      label="Equity"
                      value={formatCompact(
                        selectedStock.fundamentals.balance_sheet_summary.stockholder_equity,
                        selectedStock.currency || null
                      )}
                    />
                  </div>
                </div>
              </section>

              <section className="grid gap-6 lg:grid-cols-2">
                <div className="rounded-[2rem] border border-white/50 panel-glow p-6 shadow-panel dark:border-slate-700/80">
                  <h3 className="text-xl font-bold">Prediction Summary</h3>
                  <div className="mt-5 space-y-3">
                    {selectedStock.prediction.slice(0, 5).map((point) => (
                      <div key={point.date} className="flex items-center justify-between rounded-2xl border border-slate-200 px-4 py-3 dark:border-slate-700">
                        <span>{point.date}</span>
                        <div className="text-right">
                          <p className="font-semibold">
                            {formatMoney(point.predicted_close, selectedStock.currency || "USD")}
                          </p>
                          <p className="text-xs text-slate-500">
                            {formatMoney(point.lower_bound, selectedStock.currency || "USD")} to{" "}
                            {formatMoney(point.upper_bound, selectedStock.currency || "USD")}
                          </p>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="rounded-[2rem] border border-white/50 panel-glow p-6 shadow-panel dark:border-slate-700/80">
                  <h3 className="text-xl font-bold">News and Sentiment</h3>
                  <div className="mt-5 space-y-3">
                    {selectedStock.news.length === 0 && (
                      <p className="text-sm text-slate-500 dark:text-slate-400">No recent news was returned by the market data source.</p>
                    )}
                    {selectedStock.news.map((item, index) => (
                      <a
                        key={`${item.title}-${index}`}
                        href={item.link || "#"}
                        target="_blank"
                        rel="noreferrer"
                        className="block rounded-2xl border border-slate-200 px-4 py-4 transition hover:border-ocean dark:border-slate-700"
                      >
                        <div className="flex items-start justify-between gap-3">
                          <p className="font-semibold">{item.title}</p>
                          <span
                            className={`rounded-full px-2.5 py-1 text-xs font-semibold uppercase ${
                              item.sentiment === "positive"
                                ? "bg-emerald-100 text-emerald-700"
                                : item.sentiment === "negative"
                                ? "bg-rose-100 text-rose-700"
                                : "bg-slate-100 text-slate-600"
                            }`}
                          >
                            {item.sentiment}
                          </span>
                        </div>
                        <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">{item.publisher || "Source unavailable"}</p>
                      </a>
                    ))}
                  </div>
                </div>
              </section>
            </>
          )}

          {currentPage === "watchlist" && (
            <section className="rounded-[2rem] border border-white/50 panel-glow p-6 shadow-panel dark:border-slate-700/80">
              <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
                <div>
                  <h2 className="text-2xl font-black">Watchlist</h2>
                  <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">
                    Track your shortlisted stocks separately from your holdings and trading activity.
                  </p>
                </div>
                <div className="rounded-full bg-slate-900 px-3 py-1 text-xs font-semibold uppercase text-white dark:bg-white dark:text-slate-900">
                  {watchlist.length} Items
                </div>
              </div>
              <div className="mt-6 grid gap-4 lg:grid-cols-2">
                {watchlist.length === 0 && (
                  <p className="text-sm text-slate-500 dark:text-slate-400">
                    Your watchlist is empty. Add a stock from the Market page.
                  </p>
                )}
                {watchlist.map((item) => (
                  <div key={item.ticker} className="rounded-2xl border border-slate-200 p-5 dark:border-slate-700">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <button
                          className="text-left text-lg font-semibold"
                          onClick={() => {
                            setCurrentPage("market");
                            fetchStock(item.ticker, period);
                          }}
                        >
                          {item.ticker}
                        </button>
                        <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">{item.company_name}</p>
                      </div>
                      <button className="text-sm text-rose-600" onClick={() => removeFromWatchlist(item.ticker)}>
                        Remove
                      </button>
                    </div>
                    <div className="mt-5 grid gap-3 sm:grid-cols-2">
                      <MetricCard
                        label="Current Price"
                        value={formatMoney(item.current_price, item.currency || "INR")}
                      />
                      <MetricCard
                        label="Daily Change"
                        value={formatPercent(item.daily_change_percent)}
                        accent={(item.daily_change_percent || 0) >= 0 ? "text-emerald-600" : "text-rose-600"}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {currentPage === "portfolio" && (
            <div className="space-y-6">
              <section className="rounded-[2rem] border border-white/50 panel-glow p-6 shadow-panel dark:border-slate-700/80">
                <h2 className="text-2xl font-black">Portfolio</h2>
                <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">
                  Review your holdings, realized gains, unrealized gains, and recent paper trades in one place.
                </p>
                <div className="mt-6 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
                  <MetricCard
                    label="Cash Balance"
                    value={formatMoney(portfolio?.summary?.cash_balance, selectedStock?.currency || "INR")}
                  />
                  <MetricCard
                    label="Holdings Value"
                    value={formatMoney(pnlStatement?.summary?.holdings_value, selectedStock?.currency || "INR")}
                  />
                  <MetricCard
                    label="Realized P&L"
                    value={formatMoney(pnlStatement?.summary?.realized_pnl, selectedStock?.currency || "INR")}
                    accent={(pnlStatement?.summary?.realized_pnl || 0) >= 0 ? "text-emerald-600" : "text-rose-600"}
                  />
                  <MetricCard
                    label="Unrealized P&L"
                    value={formatMoney(pnlStatement?.summary?.unrealized_pnl, selectedStock?.currency || "INR")}
                    accent={(pnlStatement?.summary?.unrealized_pnl || 0) >= 0 ? "text-emerald-600" : "text-rose-600"}
                  />
                </div>
              </section>

              <section className="grid gap-6 lg:grid-cols-2">
                <div className="rounded-[2rem] border border-white/50 panel-glow p-6 shadow-panel dark:border-slate-700/80">
                  <h3 className="text-xl font-bold">Holdings</h3>
                  <div className="mt-5 space-y-3">
                    {portfolio?.holdings?.length ? (
                      portfolio.holdings.map((holding) => (
                        <div key={holding.ticker} className="rounded-2xl border border-slate-200 px-4 py-4 dark:border-slate-700">
                          <div className="flex items-start justify-between gap-3">
                            <div>
                              <button
                                className="text-left font-semibold"
                                onClick={() => {
                                  setCurrentPage("market");
                                  fetchStock(holding.ticker, period);
                                }}
                              >
                                {holding.ticker}
                              </button>
                              <p className="text-sm text-slate-600 dark:text-slate-300">
                                {holding.company_name} • Qty {holding.quantity}
                              </p>
                            </div>
                            <div className="text-right">
                              <p className="font-semibold">
                                {formatMoney(holding.current_value, holding.currency || "INR")}
                              </p>
                              <p className={(holding.unrealized_pnl || 0) >= 0 ? "text-emerald-600" : "text-rose-600"}>
                                {formatMoney(holding.unrealized_pnl, holding.currency || "INR")}
                              </p>
                            </div>
                          </div>
                        </div>
                      ))
                    ) : (
                      <p className="text-sm text-slate-500 dark:text-slate-400">
                        No holdings yet. Use the Market page to place a buy order.
                      </p>
                    )}
                  </div>
                </div>

                <div className="rounded-[2rem] border border-white/50 panel-glow p-6 shadow-panel dark:border-slate-700/80">
                  <h3 className="text-xl font-bold">P&amp;L Statement</h3>
                  <div className="mt-5 grid gap-4 sm:grid-cols-2">
                    <MetricCard
                      label="Invested Capital"
                      value={formatMoney(pnlStatement?.summary?.total_invested, selectedStock?.currency || "INR")}
                    />
                    <MetricCard
                      label="Total Equity"
                      value={formatMoney(portfolio?.summary?.total_equity, selectedStock?.currency || "INR")}
                    />
                    <MetricCard
                      label="Total P&L"
                      value={formatMoney(portfolio?.summary?.total_pnl, selectedStock?.currency || "INR")}
                      accent={(portfolio?.summary?.total_pnl || 0) >= 0 ? "text-emerald-600" : "text-rose-600"}
                    />
                    <MetricCard label="Recent Trades" value={String((pnlStatement?.trades || []).length)} />
                  </div>
                  <div className="mt-5 space-y-3">
                    {(pnlStatement?.trades || []).slice(0, 8).map((trade) => (
                      <div
                        key={trade.id}
                        className="flex items-center justify-between rounded-2xl border border-slate-200 px-4 py-3 dark:border-slate-700"
                      >
                        <div>
                          <p className={`font-semibold ${sideClass(trade.side)}`}>{trade.side}</p>
                          <p className="text-sm text-slate-600 dark:text-slate-300">
                            {trade.ticker} • Qty {trade.quantity} @ {formatMoney(trade.price, trade.currency || "INR")}
                          </p>
                        </div>
                        <div className="text-right">
                          <p className="font-semibold">{formatMoney(trade.total_value, trade.currency || "INR")}</p>
                          {trade.realized_pnl !== null && trade.realized_pnl !== undefined && (
                            <p className={trade.realized_pnl >= 0 ? "text-emerald-600" : "text-rose-600"}>
                              {formatMoney(trade.realized_pnl, trade.currency || "INR")}
                            </p>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </section>
            </div>
          )}

          {currentPage === "recommendations" && (
            <div className="space-y-6">
              <section className="rounded-[2rem] border border-white/50 panel-glow p-6 shadow-panel dark:border-slate-700/80">
                <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
                  <div>
                    <h2 className="text-2xl font-black">Daily Recommendations</h2>
                    <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">
                      Fresh BUY, HOLD, and SELL suggestions based on today&apos;s technicals, forecast, momentum, and fundamentals.
                    </p>
                    {recommendations?.generated_at && (
                      <p className="mt-2 text-xs uppercase tracking-[0.3em] text-slate-500 dark:text-slate-400">
                        Updated {new Date(recommendations.generated_at).toLocaleString()}
                      </p>
                    )}
                  </div>
                  <button
                    className="rounded-2xl border border-slate-300 px-4 py-2 text-sm font-medium dark:border-slate-600"
                    onClick={loadRecommendations}
                  >
                    Refresh
                  </button>
                </div>
                <div className="mt-6 grid gap-4 md:grid-cols-3">
                  <MetricCard
                    label="Buy Calls"
                    value={String((recommendations?.recommendations || []).filter((item) => item.recommendation === "BUY").length)}
                    accent="text-emerald-600"
                  />
                  <MetricCard
                    label="Hold Calls"
                    value={String((recommendations?.recommendations || []).filter((item) => item.recommendation === "HOLD").length)}
                  />
                  <MetricCard
                    label="Sell Calls"
                    value={String((recommendations?.recommendations || []).filter((item) => item.recommendation === "SELL").length)}
                    accent="text-rose-600"
                  />
                </div>
              </section>

              <section className="grid gap-6 xl:grid-cols-3">
                {["BUY", "HOLD", "SELL"].map((bucket) => {
                  const items = (recommendations?.recommendations || []).filter(
                    (item) => item.recommendation === bucket
                  );
                  return (
                    <div
                      key={bucket}
                      className="rounded-[2rem] border border-white/50 panel-glow p-6 shadow-panel dark:border-slate-700/80"
                    >
                      <div className="flex items-center justify-between">
                        <h3 className="text-xl font-bold">{bucket} Ideas</h3>
                        <span
                          className={
                            bucket === "BUY"
                              ? "text-emerald-600"
                              : bucket === "SELL"
                              ? "text-rose-600"
                              : "text-slate-500"
                          }
                        >
                          {items.length}
                        </span>
                      </div>
                      <div className="mt-5 space-y-3">
                        {items.length === 0 && (
                          <p className="text-sm text-slate-500 dark:text-slate-400">
                            No {bucket.toLowerCase()} ideas right now.
                          </p>
                        )}
                        {items.map((item) => (
                          <div
                            key={item.ticker}
                            className="rounded-2xl border border-slate-200 px-4 py-4 dark:border-slate-700"
                          >
                            <div className="flex items-start justify-between gap-3">
                              <div>
                                <button
                                  className="text-left font-semibold"
                                  onClick={() => {
                                    setCurrentPage("market");
                                    fetchStock(item.ticker, period);
                                  }}
                                >
                                  {item.ticker}
                                </button>
                                <p className="text-sm text-slate-600 dark:text-slate-300">{item.company_name}</p>
                              </div>
                              <span className={bucket === "BUY" ? "text-emerald-600" : bucket === "SELL" ? "text-rose-600" : "text-slate-500"}>
                                {item.confidence}%
                              </span>
                            </div>
                            <div className="mt-4 grid gap-3 sm:grid-cols-2">
                              <MetricCard
                                label="Current Price"
                                value={formatMoney(item.current_price, item.currency || "INR")}
                              />
                              <MetricCard
                                label="Target / Return"
                                value={`${formatMoney(item.target_price, item.currency || "INR")} / ${formatPercent(item.expected_return_percent)}`}
                                accent={bucket === "BUY" ? "text-emerald-600" : bucket === "SELL" ? "text-rose-600" : ""}
                              />
                            </div>
                            <div className="mt-4 space-y-1">
                              {item.reasons.map((reason, index) => (
                                <p key={`${item.ticker}-${index}`} className="text-sm text-slate-600 dark:text-slate-300">
                                  {reason}
                                </p>
                              ))}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </section>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}

ReactDOM.createRoot(document.getElementById("root")).render(<App />);
