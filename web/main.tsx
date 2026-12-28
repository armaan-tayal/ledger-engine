import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import {
  Menu,
  X,
  Clock3,
  BookOpen,
  ShieldCheck,
  ArrowUpRight,
  RefreshCw,
  FlaskConical,
  History,
  LogOut,
  Scale,
  Plus,
  ArrowRight,
  Wallet,
} from "lucide-react";
import "./style.css";
import { HomePage, Mark } from "./Home";
import "./workspace.css";
import { Theme, apply } from "./Theme";
import "./theme.css";
const preview = document.querySelector<HTMLMetaElement>(
  "meta[name=demo-api]",
)?.content;
type Row = Record<string, any>;
declare const __SHOWCASE__: Row | null;
declare const __READ_ONLY__: boolean;
declare const __RECRUITER__: boolean;
let session = "";
const snapshot = __SHOWCASE__;
const demo = __RECRUITER__ || !!preview || !!snapshot;
const tabs = [
  "Ledger",
  "Accounts",
  "Risk review",
  "Payouts",
  "Reconciliation",
  "Audit trail",
  "Failure lab",
];
const icons = [
  BookOpen,
  Wallet,
  ShieldCheck,
  ArrowUpRight,
  Scale,
  History,
  FlaskConical,
];
const money = (v: string | number) => {
  const n = BigInt(v);
  return (
    "₹" +
    (n / 100n).toLocaleString("en-IN") +
    (n % 100n ? "." + String(n % 100n).padStart(2, "0") : "")
  );
};
const when = (s: string) =>
  new Date(s).toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
const fresh = () => crypto.randomUUID();
function App() {
  const [pages, setPages] = useState(false);
  const [token, setToken] = useState(""),
    [role, setRole] = useState(""),
    [tab, setTab] = useState(0),
    [overview, setOverview] = useState<Row>({}),
    [data, setData] = useState<Row[]>([]),
    [notice, setNotice] = useState(""),
    [busy, setBusy] = useState(false),
    [search, setSearch] = useState(""),
    [detail, setDetail] = useState<Row | null>(null),
    [key, setKey] = useState(fresh);
  const allowed = (...names: string[]) =>
    role === "admin" || names.includes(role);
  const write = allowed("operator"),
    review = allowed("reviewer");
  const wallets: Row[] = overview.wallets || [];
  async function api(path: string, body?: Row, k?: string, method = "POST") {
    if (__READ_ONLY__ && snapshot) {
      if (body || !Object.hasOwn(snapshot, path))
        throw new Error("Read-only demonstration");
      return snapshot[path];
    }
    if (__READ_ONLY__) throw new Error("No demonstration records");
    const r = await fetch((preview || "") + "/api/v1/" + path, {
      method: body ? method : "GET",
      headers: {
        ...(__RECRUITER__
          ? { "X-Demo-Session": session }
          : { Authorization: "Bearer " + (preview ? "sandbox-demo" : token) }),
        "Content-Type": "application/json",
        ...(k ? { "Idempotency-Key": k } : {}),
      },
      body: JSON.stringify(body),
    });
    const result = await r.json();
    if (!r.ok) throw Error(result.message || "Request failed");
    return result;
  }
  async function load(index = tab) {
    const endpoint = ["", "", "risk", "payouts", "reconciliation", "audit", ""][
      index
    ];
    const [o, rows] = await Promise.all([
      api("overview"),
      endpoint ? api(endpoint) : Promise.resolve([]),
    ]);
    setOverview(o);
    setPages(false);
    if (index !== tab) window.scrollTo(0, 0);
    setData(rows);
    setTab(index);
    setDetail(null);
    setSearch("");
  }
  async function run(fn: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setNotice("");
    try {
      await fn();
    } catch (e) {
      setNotice("Error: " + (e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const logo = (
    <button
      className="brand"
      aria-label="Go to home"
      onClick={() => run(() => load(7))}
    >
      <Mark />
    </button>
  );
  React.useEffect(() => {
    if (demo)
      run(async () => {
        if (__RECRUITER__) {
          const response = await fetch((preview || "") + "/api/v1/session", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: "{}",
          });
          if (!response.ok)
            throw Error("The demo is busy. Please retry in a moment.");
          session = (await response.json()).session;
        }
        await load(7);
        setRole(snapshot ? "visitor" : "admin");
      });
  }, []);
  if (!role && demo)
    return (
      <main className="login">
        <Mark />
        <section>
          {notice || "Opening sandbox…"}
          {notice && <button onClick={() => location.reload()}>Retry</button>}
        </section>
      </main>
    );
  if (role && tab === 7)
    return (
      <>
        {notice && (
          <div role="alert" className="error">
            {notice}
          </div>
        )}
        <HomePage
          overview={overview}
          go={(index, q) =>
            run(async () => {
              await load(index);
              setSearch(q || "");
              if (index === 0 && q) {
                const record = overview.history?.find((r: Row) => r.id === q);
                if (record)
                  setDetail({
                    ...record,
                    entries: await api("transfers/" + q),
                    ...(record.event === "TRANSFER_POSTED"
                      ? await api("transfers/" + q + "/status")
                      : {}),
                  });
              }
            })
          }
          role={role}
          demo={demo}
          busy={busy}
          money={money}
          write={write}
        />
      </>
    );
  if (!role)
    return (
      <main className="login">
        {logo}
        <section>
          <small>LOCAL SANDBOX / INR</small>
          <h1>Operations console</h1>
          <p>
            Enter the temporary role token from your running Ledger Engine
            server.
          </p>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              run(async () => {
                const user = await api("me");
                await load(7);
                setRole(user.role);
              });
            }}
          >
            <input
              required
              autoFocus
              type="password"
              autoComplete="off"
              placeholder="Role token"
              value={token}
              onChange={(e) => setToken(e.target.value.trim())}
            />
            <button disabled={busy}>
              Open console <ArrowRight />
            </button>
          </form>
          <p role="alert">{notice}</p>
        </section>
      </main>
    );
  function field(
    label: string,
    name: string,
    options?: string[],
    def?: string,
  ) {
    return (
      <label>
        {label}
        {options ? (
          <select required name={name} defaultValue={def}>
            {options.map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
        ) : (
          <input
            required
            name={name}
            inputMode={name === "amount" ? "decimal" : "text"}
            pattern={
              name === "amount"
                ? "[0-9]+([.][0-9]{1,2})?"
                : "[A-Za-z0-9_-]{1,48}"
            }
            defaultValue={def}
          />
        )}
      </label>
    );
  }
  function action(
    title: string,
    fields: React.ReactNode,
    fn: (v: Row, n: number) => Promise<string>,
  ) {
    return (
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const v = Object.fromEntries(new FormData(e.currentTarget)) as Row;
          run(async () => {
            const [a, b = ""] = String(v.amount || 0).split(".");
            const n = Number(a + b.padEnd(2, "0"));
            if (!Number.isSafeInteger(n)) throw Error("Amount too large");
            const msg = await fn(v, n);
            setKey(fresh());
            setNotice(msg);
            await load();
          });
        }}
      >
        {fields}
        <button disabled={busy}>{title}</button>
      </form>
    );
  }
  const accounts = wallets.map((w) => w.id);
  const pair = (
    <>
      {field("From", "a", accounts)}
      {field("To", "b", accounts, accounts[1])}
      {field("Amount (₹)", "amount", undefined, "100")}
    </>
  );
  function table(cols: string[], rows: React.ReactNode[][]) {
    return (
      <div className="scroll">
        <table>
          <thead>
            <tr>
              {cols.map((c) => (
                <th key={c}>{c}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) => (
              <tr key={i}>
                {row.map((cell, j) => (
                  <td key={j} data-label={cols[j]}>
                    <span className="cellValue">{cell}</span>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        {!rows.length && <p className="empty">No matching records.</p>}
      </div>
    );
  }
  const history: Row[] = overview.history || [];
  const status = (s: string) => (
    <span className={"pill " + s}>{s.replaceAll("_", " ")}</span>
  );
  function perform(path: string, body: Row, message: string) {
    run(async () => {
      await api(path, body, fresh());
      setNotice(message);
      await load();
    });
  }
  return (
    <div className="shell">
      <aside className={pages ? "expanded" : ""}>
        {logo}
        <Theme />
        <button
          className="pagesToggle"
          aria-controls="pages"
          aria-expanded={pages}
          onClick={() => setPages(!pages)}
        >
          {pages ? <X /> : <Menu />}Pages
        </button>
        <small>WORKSPACE</small>
        <nav id="pages" aria-label="Workspace pages">
          {tabs.map((name, i) => {
            const Icon = icons[i];
            if (
              !snapshot &&
              ((i === 4 && !allowed("reviewer", "auditor")) ||
                (i === 5 && !allowed("auditor")) ||
                (i === 6 && !write))
            )
              return null;
            return (
              <button
                key={name}
                className={tab === i ? "active" : ""}
                aria-current={tab === i ? "page" : undefined}
                disabled={busy}
                onClick={() => run(() => load(i))}
              >
                <Icon />
                {name}
                {i === 2 && <b>{overview.reviews}</b>}
              </button>
            );
          })}
        </nav>
        <footer>
          <small>
            {snapshot
              ? "READ-ONLY DEMO"
              : preview
                ? "DEMO SANDBOX"
                : "LOCAL SANDBOX"}
          </small>
          <button
            onClick={() => (demo ? run(() => load(7)) : location.reload())}
          >
            <LogOut />
            {demo ? "Back to home" : role + " · Sign out"}
          </button>
        </footer>
      </aside>
      <main key={tab} aria-busy={busy}>
        <header>
          <div>
            <small>
              {snapshot
                ? "Read-only demo"
                : preview
                  ? "Demo sandbox"
                  : "Local sandbox"}{" "}
              · INR
            </small>
            <h1>{tabs[tab]}</h1>
          </div>
          {!snapshot && (
            <button
              className="secondary"
              aria-label="Refresh"
              disabled={busy}
              onClick={() => run(() => load())}
            >
              <RefreshCw />
              Refresh
            </button>
          )}
        </header>
        <p className="updated">
          <Clock3 /> {snapshot ? "Synthetic snapshot" : "Updated"}{" "}
          {when(overview.fetched)}
        </p>
        {notice && (
          <div
            role="status"
            className={notice.startsWith("Error") ? "error" : "notice"}
          >
            {notice}
          </div>
        )}
        {tab === 0 && (
          <>
            <div className="stats">
              {[
                [
                  "Ledger integrity",
                  overview.difference === "0" ? "Balanced" : "Mismatch",
                ],
                ["Transfer volume", money(overview.volume)],
                ["Journal entries", overview.postings],
                ["Awaiting review", overview.reviews],
              ].map(([name, value]) => (
                <article key={name}>
                  <small>{name}</small>
                  <strong>{value}</strong>
                </article>
              ))}
            </div>
            {write &&
              (accounts.length < 2 ? (
                <section>
                  <h2>Start with two accounts</h2>
                  <button onClick={() => run(() => load(1))}>
                    <Plus />
                    Open accounts
                  </button>
                </section>
              ) : (
                <section>
                  <h2>New transfer</h2>
                  {action(
                    "Send transfer",
                    <>
                      {pair}
                      <label>
                        Device
                        <select name="device">
                          <option>Known</option>
                          <option>New</option>
                        </select>
                      </label>
                    </>,
                    async (v, n) => {
                      const r = await api(
                        "transfers",
                        {
                          senderId: v.a,
                          receiverId: v.b,
                          amountPaise: n,
                          currency: "INR",
                          newDevice: v.device === "New",
                        },
                        key,
                      );
                      return r.status + " · " + r.id;
                    },
                  )}
                </section>
              ))}
            <section>
              <header>
                <h2>Recent postings</h2>
                <input
                  placeholder="Search ID or account"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </header>
              {table(
                ["Reference", "Debit", "Credit", "Amount", "Status", "Time"],
                history
                  .filter((h) =>
                    [h.id, h.debit, h.credit].some((s) =>
                      s.toLowerCase().includes(search.trim().toLowerCase()),
                    ),
                  )
                  .map((h) => [
                    <button
                      className="link"
                      onClick={() =>
                        run(async () =>
                          setDetail({
                            ...h,
                            entries: await api("transfers/" + h.id),
                            ...(h.event === "TRANSFER_POSTED"
                              ? await api("transfers/" + h.id + "/status")
                              : {}),
                          }),
                        )
                      }
                    >
                      {h.id.slice(0, 8)}
                    </button>,
                    h.debit,
                    h.credit,
                    money(h.paise),
                    status(h.status),
                    when(h.posted_at),
                  ]),
              )}
            </section>
            {detail && (
              <dialog
                ref={(el) => {
                  if (el && !el.open) el.showModal();
                }}
                onCancel={() => setDetail(null)}
                aria-label="Posting details"
              >
                <button className="secondary" onClick={() => setDetail(null)}>
                  Close
                </button>
                <h2>{detail.event.replaceAll("_", " ").toLowerCase()}</h2>
                <p>{detail.id}</p>
                {table(
                  ["Account", "Side", "Amount"],
                  detail.entries.map((e: Row) => [
                    e.account,
                    e.side,
                    money(e.paise),
                  ]),
                )}
                {detail.refundablePaise && (
                  <>
                    <p>Remaining: {money(detail.refundablePaise)}</p>
                    {write &&
                      detail.refundablePaise !== "0" &&
                      action(
                        "Refund",
                        field("Amount (₹)", "amount"),
                        async (_, n) => {
                          await api(
                            "transfers/" + detail.id + "/refunds",
                            { amountPaise: n },
                            key,
                          );
                          return "Refund posted";
                        },
                      )}
                    {review && detail.status === "POSTED" && (
                      <button
                        onClick={() =>
                          perform(
                            "transfers/" + detail.id + "/reversal",
                            {},
                            "Reversed",
                          )
                        }
                      >
                        Reverse in full
                      </button>
                    )}
                  </>
                )}
              </dialog>
            )}
          </>
        )}
        {tab === 1 && (
          <>
            {write && (
              <section>
                <h2>Open a wallet</h2>
                {action(
                  "Create account",
                  <>
                    {field("Account ID", "id")}
                    {field(
                      "Opening balance (₹)",
                      "amount",
                      undefined,
                      "100000",
                    )}
                  </>,
                  async (v, n) => {
                    await api(
                      "accounts/" + v.id,
                      { openingPaise: n },
                      undefined,
                      "PUT",
                    );
                    return "Account ready: " + v.id;
                  },
                )}
              </section>
            )}
            <section>
              <h2>Wallet balances</h2>
              {table(
                ["Account", "Available balance"],
                wallets.map((w) => [w.id, money(w.balancePaise)]),
              )}
            </section>
          </>
        )}
        {tab === 2 && (
          <section>
            <h2>Awaiting review · {overview.reviews}</h2>
            {!data.some((r) => r.state === "REVIEW") && (
              <p>No transfers need a decision.</p>
            )}
            {data
              .filter((r) => r.state === "REVIEW")
              .map((r) => (
                <article className="case" key={r.id}>
                  <strong>
                    <span className="score">{r.assessment.score}/100</span>{" "}
                    {r.sender} → {r.receiver} · {money(r.paise)}
                  </strong>
                  <p>{r.assessment.reasons.join(" · ")}</p>
                  {review &&
                    ["approve", "reject"].map((decision) => (
                      <button
                        key={decision}
                        disabled={busy}
                        onClick={() =>
                          perform(
                            "risk/" + r.id + "/decision",
                            { decision },
                            "Decision recorded",
                          )
                        }
                      >
                        {decision}
                      </button>
                    ))}
                </article>
              ))}
            <h2>Assessment history</h2>
            {table(
              ["Sender", "Recipient", "Score", "Model", "Outcome"],
              data.map((r) => [
                r.sender,
                r.receiver,
                r.assessment.score,
                r.assessment.model,
                status(r.state),
              ]),
            )}
          </section>
        )}
        {tab === 3 && (
          <>
            {write && (
              <section>
                <h2>New simulated payout</h2>
                {action(
                  "Queue payout",
                  <>
                    {field("Wallet", "wallet", accounts)}
                    {field("Destination", "to", undefined, "vendor")}
                    {field("Amount (₹)", "amount", undefined, "100")}
                    {field("Scenario", "mode", [
                      "success",
                      "failure",
                      "lost",
                      "missing",
                      "mismatch",
                    ])}
                  </>,
                  async (v, n) => {
                    await api(
                      "payouts",
                      {
                        wallet: v.wallet,
                        destination: v.to,
                        amountPaise: n,
                        scenario: v.mode,
                      },
                      key,
                    );
                    return __RECRUITER__
                      ? "Queued. Select Process queue now to simulate settlement."
                      : "Queued. Refresh after five seconds.";
                  },
                )}
                <button
                  className="secondary"
                  onClick={() =>
                    perform("provider/dispatch", {}, "Queue processed")
                  }
                >
                  Process queue now
                </button>
              </section>
            )}
            <section>
              <h2>Payout history</h2>
              {table(
                ["Wallet", "Destination", "Amount", "Scenario", "State"],
                data.map((r) => [
                  r.wallet,
                  r.destination,
                  money(r.paise),
                  r.scenario,
                  status(r.state),
                ]),
              )}
            </section>
          </>
        )}
        {tab === 4 && (
          <section>
            <h2>Settlement reports</h2>
            <p>Compare internal payouts with simulated provider records.</p>
            {!data.length && <p>No reports yet.</p>}
            {allowed("auditor") && (
              <button
                onClick={() => perform("reconciliation", {}, "Report ready")}
              >
                Run reconciliation
              </button>
            )}
            {data.map((r) => (
              <article key={r.id}>
                <h2>
                  {when(r.ran_at)} · {r.checked} checked ·{" "}
                  {r.discrepancies.length} discrepancies
                </h2>
                {r.discrepancies.length > 0 &&
                  table(
                    ["Reference", "Reason", "Internal", "Provider"],
                    r.discrepancies.map((x: Row) => [
                      x.id.slice(0, 8),
                      x.reason,
                      x.internal ? money(x.internal) : "Missing",
                      x.external ? money(x.external) : "Missing",
                    ]),
                  )}
              </article>
            ))}
          </section>
        )}
        {tab === 5 && (
          <section>
            <header>
              <h2>Recorded events</h2>
              <input
                aria-label="Filter audit events"
                placeholder="Search actor, action or subject"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </header>
            {table(
              ["Time", "Actor", "Action", "Subject"],
              data
                .filter((r) =>
                  [r.actor, r.action, r.subject]
                    .join(" ")
                    .toLowerCase()
                    .includes(search.toLowerCase().trim()),
                )
                .map((r) => [
                  when(r.recorded_at),
                  r.actor,
                  r.action,
                  r.subject,
                ]),
            )}
          </section>
        )}
        {tab === 6 && snapshot && (
          <section>
            <h2>One transfer, 100 retries</h2>
            <p>
              Recorded during the synthetic build. Every retry reused the same
              idempotency key and returned the same posting.
            </p>
            <article>
              <strong>
                {snapshot.retry.count} retries · 1 journal posting
              </strong>
              <p>{snapshot.retry.id}</p>
            </article>
          </section>
        )}
        {tab === 6 && write && (
          <section>
            <h2>Lost response and 100 retries</h2>
            <p>
              Discard the first receipt, then send the same payment 100 times
              with one key. This moves simulated funds.
            </p>
            {action("Run retry test", pair, async (v, n) => {
              const payload = {
                senderId: v.a,
                receiverId: v.b,
                amountPaise: n,
                currency: "INR",
              };
              const before = await api("accounts/" + v.a);
              await api("transfers", payload, key);
              const all = await Promise.all(
                Array.from({ length: 100 }, () =>
                  api("transfers", payload, key),
                ),
              );
              const after = await api("accounts/" + v.a);
              return (
                "100 retries · " +
                new Set(all.map((x) => x.id)).size +
                " unique ID · " +
                all[0].status +
                " · balance " +
                money(before.balancePaise) +
                " → " +
                money(after.balancePaise)
              );
            })}
          </section>
        )}
      </main>
    </div>
  );
}
function PreviewStage() {
  const frame = React.useRef<HTMLIFrameElement>(null);
  React.useEffect(() => {
    function sync(e: MessageEvent) {
      if (e.source !== frame.current?.contentWindow) return;
      if (e.data === "ledger:light" || e.data === "ledger:dark")
        apply(e.data === "ledger:light");
    }
    window.addEventListener("message", sync);
    return () => window.removeEventListener("message", sync);
  }, []);
  const [phone, setPhone] = useState(true);
  const [frameUrl] = useState(
    () =>
      "./index.html?embedded=1" + (location.hash === "#light" ? "#light" : ""),
  );
  return (
    <div className={"previewStage " + (phone ? "phone" : "wide")}>
      <div role="group" aria-label="Preview size">
        <button aria-pressed={phone} onClick={() => setPhone(true)}>
          Phone
        </button>
        <button aria-pressed={!phone} onClick={() => setPhone(false)}>
          Desktop
        </button>
      </div>
      <iframe title="Ledger Engine" src={frameUrl} ref={frame} />
    </div>
  );
}
const showStage =
  !__RECRUITER__ &&
  !snapshot &&
  preview &&
  window.innerWidth > 760 &&
  !new URLSearchParams(location.search).has("embedded");
createRoot(document.getElementById("root")!).render(
  showStage ? <PreviewStage /> : <App />,
);
