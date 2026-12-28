import React, { useState, useEffect } from "react";
import {
  ArrowRight,
  ArrowLeft,
  ArrowUpRight,
  Home,
  LayoutGrid,
  Wallet,
  ShieldCheck,
  History,
  FlaskConical,
  Search,
  Nfc as Contactless,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  Play,
  Activity,
  Layers,
  Users,
  Scale,
  X,
  Ellipsis,
  Eye,
  EyeOff,
} from "lucide-react";
import "@fontsource-variable/google-sans";
import "@fontsource-variable/nunito";
import "@fontsource-variable/playfair-display";
import "@fontsource-variable/playfair-display/wght-italic.css";
import "./home.css";
import "./polish.css";
import "./glass.css";
import { Theme } from "./Theme";
declare const __RECRUITER__: boolean;
type Row = Record<string, any>;
type Props = {
  overview: Row;
  go: (i: number, search?: string) => void;
  money: (n: string) => string;
  write: boolean;
  role: string;
  demo: boolean;
  busy: boolean;
};
export function Mark() {
  return (
    <span className="wordmark">
      <svg viewBox="0 0 42 40" fill="none" aria-hidden="true">
        <path
          d="M4 3v31h24M14 3v21h24M24 3v11h14"
          stroke="currentColor"
          strokeWidth="6"
        />
      </svg>
      Ledger Engine
    </span>
  );
}
function Etching() {
  return (
    <svg
      className="etch"
      viewBox="0 0 500 310"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="silk" x1="0" y1="1" x2="1" y2="0">
          <stop stopColor="#a8eaff" stopOpacity=".09" />
          <stop offset=".48" stopColor="#d8f4ff" stopOpacity=".8" />
          <stop offset=".72" stopColor="#ffd5b0" />
          <stop offset="1" stopColor="#fff" stopOpacity=".28" />
        </linearGradient>
      </defs>
      <g fill="none" stroke="url(#silk)" strokeWidth=".82">
        {Array.from({ length: 74 }, (_, j) => (
          <path
            key={j}
            d={`M -80 ${250 + j * 2.2} C ${130 + j * 3} ${30 + j * 6}, ${260 + j * 0.7} ${590 - j * 8}, 560 ${-100 + j * 3.9}`}
          />
        ))}
      </g>
    </svg>
  );
}
function WalletDeck({
  wallets,
  money,
  open,
  demo,
}: {
  wallets: Row[];
  money: Props["money"];
  open: () => void;
  demo: boolean;
}) {
  const [active, setActive] = useState(0);
  const [hidden, setHidden] = useState(false);
  const current = wallets[active] || wallets[0];
  const [start, setStart] = useState<number | null>(null);
  function move(n: number) {
    if (wallets.length)
      setActive((a) => (a + n + wallets.length) % wallets.length);
  }
  return (
    <div className="walletDeck" aria-label="Wallet balances">
      <div
        className="deckStack"
        onTouchStart={(e) => setStart(e.touches[0].clientX)}
        onTouchEnd={(e) => {
          if (
            start !== null &&
            Math.abs(start - e.changedTouches[0].clientX) > 42
          )
            move(start > e.changedTouches[0].clientX ? 1 : -1);
          setStart(null);
        }}
      >
        <div className="rear" aria-hidden="true">
          <span>INR</span>
        </div>
        <div className="platinum">
          <Etching />
          <div className="cardTop">
            <Mark />
            <Contactless aria-hidden="true" />
          </div>
          <div
            className="cardInfo"
            aria-live="polite"
            key={current?.id ?? "empty"}
          >
            <span>{current ? "Available balance" : "Account overview"}</span>
            <strong
              className={
                current && money(current.balancePaise).length > 12
                  ? "longAmount"
                  : ""
              }
            >
              {!current
                ? "Open a wallet"
                : hidden
                  ? "••••••"
                  : money(current.balancePaise)}
            </strong>
          </div>
          <div className="cardBottom">
            <button onClick={open} title="Open accounts">
              {current?.id || "Get started"}
              <ArrowUpRight />
            </button>
            <span>{demo ? "Demo" : "Local"} · INR</span>
          </div>
        </div>
      </div>
      <div className="deckActions">
        <button
          aria-label="Previous account"
          disabled={wallets.length < 2}
          onClick={() => move(-1)}
        >
          <ChevronLeft />
        </button>
        <button
          className="toggleBal"
          aria-label={hidden ? "Show balance" : "Hide balance"}
          onClick={() => setHidden(!hidden)}
          title={hidden ? "Show balance" : "Hide balance"}
          disabled={!current}
        >
          {hidden ? <EyeOff /> : <Eye />}
          {hidden
            ? "Show balance"
            : wallets.length
              ? "Account " +
                String(active + 1).padStart(2, "0") +
                " / " +
                String(wallets.length).padStart(2, "0")
              : "No accounts"}
        </button>
        <button
          aria-label="Next account"
          disabled={wallets.length < 2}
          onClick={() => move(1)}
        >
          <ChevronRight />
        </button>
      </div>
    </div>
  );
}
export function HomePage({
  overview: o,
  go,
  money,
  write,
  role,
  demo,
  busy,
}: Props) {
  const [i, setI] = useState(0),
    [search, setSearch] = useState(false),
    [query, setQuery] = useState(""),
    [menu, setMenu] = useState(false);
  const transfers: Row[] = (o.history || [])
    .filter((h: Row) => h.event === "TRANSFER_POSTED")
    .slice(0, 6);
  const h = transfers[i % Math.max(transfers.length, 1)];
  const count = transfers.length;
  const match = (o.history || [])
    .filter((r: Row) =>
      [r.id, r.debit, r.credit].some((v: string) =>
        v.toLowerCase().includes(query.toLowerCase()),
      ),
    )
    .slice(0, 6);
  const audit = ["auditor", "admin", "visitor"].includes(role);
  const lab = write || role === "visitor";
  const nav = [
    ["Home", 7],
    ["Ledger", 0],
    ["Accounts", 1],
    ["Payouts", 3],
    ["Risk review", 2],
  ] as const;
  const balanced = o.difference === "0";
  const rail = [
    ["Home", Home, 7],
    ["Ledger explorer", LayoutGrid, 0],
    ["Accounts", Wallet, 1],
    ["Review queue", ShieldCheck, 2],
    ...(audit ? [["Audit trail", History, 5] as const] : []),
  ] as const;
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setMenu(false);
        setSearch(false);
      }
      if ((e.metaKey || e.ctrlKey) && e.key === "k") {
        e.preventDefault();
        setSearch(true);
      }
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  const primary = () => go(write && !(o.wallets?.length >= 2) ? 1 : 0);
  return (
    <div className="landing" aria-busy={busy}>
      <div className="topline">
        <Mark />
        <div className="pills">
          {nav.map(([name, index]) => (
            <button
              key={name}
              className={index === 7 ? "selected" : ""}
              onClick={() => go(index)}
            >
              {name}
            </button>
          ))}
        </div>
        <div className="tools">
          <Theme />
          <button
            className="orb glass"
            aria-label="Search postings"
            onClick={() => setSearch(true)}
          >
            <Search />
          </button>
          <button className="capsule dark" onClick={primary}>
            {write
              ? o.wallets?.length >= 2
                ? "New transfer"
                : "Open accounts"
              : "View postings"}
            <span className="orb">
              <ArrowRight />
            </span>
          </button>
        </div>
      </div>
      <div className="stage">
        <div className="rail">
          {rail.map(([name, Icon, index]) => (
            <button
              className={index === 7 ? "orb dark" : "orb"}
              key={name}
              title={name}
              aria-label={name}
              onClick={() => go(index)}
            >
              <Icon />
            </button>
          ))}
          <button
            className="orb thumb"
            aria-label="Workspace menu"
            title="Workspace menu"
            onClick={() => setMenu(!menu)}
          >
            <Ellipsis />
          </button>
          <button className="lab" onClick={() => go(lab ? 6 : 4)}>
            {lab ? <FlaskConical /> : <Scale />}
            {lab ? "Failure lab" : "Reports"}
          </button>
        </div>
        {menu && (
          <div className="workspace">
            <strong>{demo ? "Demo workspace" : role}</strong>
            {role !== "operator" && (
              <button onClick={() => go(4)}>Reconciliation</button>
            )}
            <button onClick={() => location.reload()}>
              {demo ? "Refresh data" : "Sign out"}
            </button>
          </div>
        )}
        <div className="intro">
          <div className="eyebrow">
            <CircleCheck />
            {balanced ? "Ledger balanced" : "Check ledger"}
            <i />
            {role === "visitor"
              ? "Read-only demo"
              : demo
                ? "Demo sandbox"
                : "Local sandbox"}
          </div>
          <h1>
            Money in
            <br />
            <span>Motion.</span>
          </h1>
          <p>
            {__RECRUITER__ ? (
              <>
                Your own simulated wallets. No real money.
                <br />
                Resets on reload or after 30 minutes.
              </>
            ) : (
              <>
                Track every transfer, reconcile payouts
                <br />
                and review risk in one workspace.
              </>
            )}
          </p>
          <div className="actions">
            <button className="capsule dark" onClick={() => go(0)}>
              Explore ledger <ArrowRight />
            </button>
            <button className="play" onClick={() => go(write ? 6 : 2)}>
              <span className="orb">
                {write ? <Play fill="currentColor" /> : <ShieldCheck />}
              </span>
              {write ? "Run simulation" : "Review risk"}
            </button>
          </div>
        </div>
        <WalletDeck
          wallets={o.wallets || []}
          money={money}
          open={() => go(1)}
          demo={demo}
        />
      </div>
      <div
        className="dock"
        onPointerMove={(e) => {
          if (
            e.pointerType !== "mouse" ||
            window.matchMedia("(prefers-reduced-motion: reduce)").matches
          )
            return;
          const pane = (e.target as HTMLElement).closest<HTMLElement>(
            ".dock > *",
          );
          if (!pane) return;
          const rect = pane.getBoundingClientRect();
          pane.style.setProperty("--glint-x", e.clientX - rect.left + "px");
          pane.style.setProperty("--glint-y", e.clientY - rect.top + "px");
        }}
      >
        <div className="featured frost">
          <div className="art">
            <div className="initials">
              <span>{h?.debit?.[0] || "L"}</span>
              <span>{h?.credit?.[0] || "E"}</span>
            </div>
            <div>
              <small>{h ? "Transferred" : "INR"}</small>
              <strong>{h ? money(h.paise) : "₹0"}</strong>
            </div>
          </div>
          <div className="story">
            <div className="line">
              <small>Recent transfer</small>
              <small>
                {count ? String(1 + (i % count)).padStart(2, "0") : "00"} /{" "}
                {String(count).padStart(2, "0")}
              </small>
            </div>
            <strong>
              {h ? (
                <>
                  {h.debit} <ArrowRight aria-label="to" /> {h.credit}
                </>
              ) : (
                "No transfers yet"
              )}
            </strong>
            <button disabled={busy} onClick={() => go(0, h?.id)}>
              {h ? "View posting" : "Open ledger"} <ArrowUpRight />
            </button>
            <div className="slider">
              <div>
                {transfers.map((r, j) => (
                  <i className={h.id === r.id ? "current" : ""} key={r.id} />
                ))}
              </div>
              <button
                disabled={count < 2}
                className="orb"
                aria-label="Previous transfer"
                onClick={() => setI((i + count - 1) % count)}
              >
                <ArrowLeft />
              </button>
              <button
                disabled={count < 2}
                className="orb dark"
                aria-label="Next transfer"
                onClick={() => setI((i + 1) % count)}
              >
                <ArrowRight />
              </button>
            </div>
          </div>
        </div>
        <div className="metrics frost">
          {[
            [Activity, money(o.volume), "Volume", 0],
            [Layers, o.postings, "Postings", 0],
            [Users, o.wallets?.length || 0, "Accounts", 1],
          ].map(([Icon, value, title, index]: any) => (
            <button key={title} onClick={() => go(index)}>
              <Icon />
              <strong>{value}</strong>
              <span>{title}</span>
            </button>
          ))}
        </div>
        <button className="riskbox" onClick={() => go(2)}>
          <span className="line">
            <span className="orb">
              <ShieldCheck />
            </span>
            <span className="orb">
              <ArrowUpRight />
            </span>
          </span>
          <strong>
            {o.reviews === "0" ? "All clear" : o.reviews + " awaiting review"}
          </strong>
          <span>Risk queue</span>
        </button>
      </div>
      <div className="morePages">
        {role !== "operator" && (
          <button onClick={() => go(4)}>
            <Scale />
            Reconciliation
          </button>
        )}
        {audit && (
          <button onClick={() => go(5)}>
            <History />
            Audit trail
          </button>
        )}
        {lab && (
          <button onClick={() => go(6)}>
            <FlaskConical />
            Failure lab
          </button>
        )}
      </div>
      {search && (
        <div className="veil" onMouseDown={() => setSearch(false)}>
          <div
            role="dialog"
            aria-label="Search ledger"
            onMouseDown={(e) => e.stopPropagation()}
          >
            <div className="line">
              <Search />
              <input
                autoFocus
                placeholder="Search reference or account"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              <button
                aria-label="Close search"
                onClick={() => setSearch(false)}
              >
                <X />
              </button>
            </div>
            <small>Latest 200 postings</small>
            {match.map((r: Row) => (
              <button className="result" key={r.id} onClick={() => go(0, r.id)}>
                {r.debit} → {r.credit}
                <b>{money(r.paise)}</b>
              </button>
            ))}
            {!match.length && <p>No matching postings.</p>}
          </div>
        </div>
      )}
    </div>
  );
}
