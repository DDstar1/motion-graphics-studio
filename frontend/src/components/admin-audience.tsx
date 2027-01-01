"use client";
import { useEffect, useRef, useState } from "react";
import {
  ArrowUpRight,
  RefreshCw,
  Search,
  Users,
  Video,
  Globe,
  X,
} from "lucide-react";
import { supabase } from "@/lib/supabase";
import type { AudienceAccount, AudienceData } from "@/lib/admin-audience";
import styles from "./admin-audience.module.css";

type Tab = "overview" | "accounts" | "generations" | "visits";
const tabs: Tab[] = ["overview", "accounts", "generations", "visits"];
const date = (value?: string | null) =>
  value ? new Date(value).toLocaleString() : "Not recorded";
const dollars = (cents: number | null) =>
  cents === null
    ? "No wallet"
    : new Intl.NumberFormat("en-US", {
        style: "currency",
        currency: "USD",
      }).format(cents / 100);
async function adminFetch(path: string, signal?: AbortSignal) {
  const session = await supabase?.auth.getSession();
  const token = session?.data.session?.access_token;
  if (!token) throw new Error("Sign in to your administrator account again.");
  const response = await fetch(path, {
    headers: { Authorization: `Bearer ${token}` },
    cache: "no-store",
    signal,
  });
  if (!response.ok)
    throw new Error(
      response.status === 404
        ? "Your administrator session is no longer available."
        : "Could not load this data. Please retry.",
    );
  return response.json();
}
export function AdminAudience() {
  const [data, setData] = useState<AudienceData | null>(null);
  const [days, setDays] = useState(30),
    [refresh, setRefresh] = useState(0);
  const [loading, setLoading] = useState(true),
    [error, setError] = useState("");
  const [tab, setTab] = useState<Tab>("overview");
  const [search, setSearch] = useState(""),
    [scope, setScope] = useState("all"),
    [status, setStatus] = useState("all"),
    [page, setPage] = useState(0);
  const [selected, setSelected] = useState<AudienceAccount | null>(null);
  const [detail, setDetail] = useState<{
      confirmed: boolean;
      lastSignInAt: string | null;
    } | null>(null),
    [detailError, setDetailError] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    void adminFetch(`/api/admin/audience?days=${days}`, controller.signal).then(
      (result) => {
        if (active) {
          setData(result);
          setLoading(false);
        }
      },
      (failure) => {
        if (active) {
          setError(failure.message);
          setLoading(false);
        }
      },
    );
    return () => {
      active = false;
      controller.abort();
    };
  }, [days, refresh]);
  useEffect(() => {
    if (!selected) return;
    dialog.current?.showModal();
    let active = true;
    const controller = new AbortController();
    void adminFetch(
      `/api/admin/accounts/${selected.id}`,
      controller.signal,
    ).then(
      (result) => {
        if (active) setDetail(result);
      },
      (failure) => {
        if (active) setDetailError(failure.message);
      },
    );
    return () => {
      active = false;
      controller.abort();
    };
  }, [selected]);
  const changeTab = (value: Tab) => {
    setTab(value);
    setPage(0);
    setSearch("");
    setScope("all");
    setStatus("all");
  };
  const query = search.trim().toLowerCase();
  const accounts = (data?.accounts ?? []).filter(
    (row) =>
      (!query || `${row.name} ${row.email}`.toLowerCase().includes(query)) &&
      (scope !== "motion" || row.hasActivity) &&
      (status === "all" ||
        (status === "generated" ? row.videos > 0 : row.videos === 0)),
  );
  const names = new Map(data?.accounts.map((row) => [row.id, row.name]));
  const generations = (data?.generations ?? []).filter(
    (row) =>
      (!query ||
        `${row.project} ${row.model} ${row.action} ${names.get(row.accountId) ?? ""}`
          .toLowerCase()
          .includes(query)) &&
      (status === "all" || row.status === status),
  );
  const visits = (data?.traffic.latest ?? []).filter(
    (row) =>
      !query ||
      `${row.page} ${row.referrer} ${names.get(row.accountId ?? "") ?? "Anonymous browser"}`
        .toLowerCase()
        .includes(query),
  );
  const count =
    tab === "accounts"
      ? accounts.length
      : tab === "generations"
        ? generations.length
        : visits.length;
  const size = 25,
    lastPage = Math.max(0, Math.ceil(count / size) - 1),
    currentPage = Math.min(page, lastPage);
  const pager = (
    <div className={styles.pager}>
      <span>
        {count
          ? `${currentPage * size + 1}–${Math.min(count, (currentPage + 1) * size)} of ${count}`
          : "No results"}
      </span>
      <button
        disabled={currentPage === 0}
        onClick={() => setPage(currentPage - 1)}
      >
        Previous
      </button>
      <button
        disabled={currentPage >= lastPage}
        onClick={() => setPage(currentPage + 1)}
      >
        Next
      </button>
    </div>
  );
  return (
    <div className={styles.root}>
      <header className={styles.header}>
        <div>
          <p className={styles.eyebrow}>Owner workspace</p>
          <h1>People & activity</h1>
          <p>See who is joining, creating and coming back.</p>
        </div>
        <div className={styles.actions}>
          <label>
            Traffic & activity period
            <select
              value={days}
              onChange={(event) => {
                setLoading(true);
                setError("");
                setDays(Number(event.target.value));
                setPage(0);
              }}
            >
              <option value={7}>Last 7 days</option>
              <option value={30}>Last 30 days</option>
              <option value={90}>Last 90 days</option>
            </select>
          </label>
          <button
            className={styles.primary}
            disabled={loading}
            onClick={() => {
              setLoading(true);
              setError("");
              setRefresh((value) => value + 1);
            }}
          >
            <RefreshCw size={16} />
            {loading ? "Loading…" : "Refresh"}
          </button>
        </div>
      </header>
      <nav className={styles.tabs} aria-label="Dashboard sections">
        {tabs.map((value) => (
          <button
            key={value}
            aria-current={tab === value ? "page" : undefined}
            onClick={() => changeTab(value)}
          >
            {value[0].toUpperCase() + value.slice(1)}
          </button>
        ))}
      </nav>
      {error && (
        <p role="alert" className={styles.alert}>
          {error}
        </p>
      )}
      {data?.warnings.map((warning) => (
        <p role="status" className={styles.notice} key={warning}>
          {warning}
        </p>
      ))}
      {data?.partial && (
        <p className={styles.alert}>
          This dataset reached a reporting limit. Counts shown are partial.
        </p>
      )}
      {!data && loading && <p role="status">Loading accounts and activity…</p>}
      {data && (
        <>
          <p className={styles.updated}>
            {loading
              ? "Refreshing… Showing the previous snapshot."
              : `Updated ${date(data.asOf)}`}
          </p>
          {tab === "overview" && (
            <>
              <div className={styles.stats}>
                <Metric
                  icon={<Globe size={19} />}
                  label="Website visitors"
                  value={data.traffic.visitors}
                  note={`Estimated browsers · last ${data.days} days`}
                />
                <Metric
                  icon={<ArrowUpRight size={19} />}
                  label="Website visits"
                  value={data.traffic.visits}
                  note="Browser sessions, counted once per day"
                />
                <Metric
                  icon={<Users size={19} />}
                  label="Registered accounts"
                  value={data.totals.accounts}
                  note={`${data.totals.activeAccounts} with known Weavemotion activity · all time`}
                />
                <Metric
                  icon={<Video size={19} />}
                  label="Completed videos"
                  value={data.totals.completed}
                  note={`${data.totals.videos} versions · ${data.totals.creators} creators · all time`}
                />
              </div>
              <section className={styles.panel}>
                <div className={styles.panelHeading}>
                  <h2>Website activity</h2>
                  <span>Visits per day</span>
                </div>
                <p className={styles.note}>
                  Visitor tracking{" "}
                  {data.traffic.startedAt
                    ? `started ${date(data.traffic.startedAt)}`
                    : "starts with the first recorded visit"}
                  . Browsers are estimates, not individual people. Privacy
                  opt-outs and blocked tracking are excluded.
                </p>
                {data.traffic.visits ? (
                  <div
                    className={styles.chart}
                    role="img"
                    aria-label={data.traffic.daily
                      .map((row) => `${row.day}: ${row.visits} visits`)
                      .join("; ")}
                  >
                    {data.traffic.daily.map((row) => (
                      <div
                        key={row.day}
                        title={`${row.day}: ${row.visits} visits`}
                      >
                        <span
                          style={{
                            height: `${Math.max(2, (row.visits / Math.max(1, ...data.traffic.daily.map((item) => item.visits))) * 130)}px`,
                          }}
                        />
                        <small>{row.day.slice(5)}</small>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className={styles.empty}>
                    No recorded visits in this period yet.
                  </div>
                )}
              </section>
              <div className={styles.twoCol}>
                <section className={styles.panel}>
                  <h2>Who has created something?</h2>
                  <p className={styles.big}>{data.totals.creators}</p>
                  <p>
                    Accounts with a recorded motion generation or video version.
                  </p>
                  <p className={styles.note}>
                    {data.totals.projects} motion projects created in total.
                  </p>
                  <button onClick={() => changeTab("generations")}>
                    View generation activity <ArrowUpRight size={15} />
                  </button>
                </section>
                <section className={styles.panel}>
                  <h2>Account coverage</h2>
                  <p>
                    Older accounts share a login system with other apps. Their
                    original signup website was not recorded.
                  </p>
                  <p className={styles.note}>
                    Use “Weavemotion activity” in Accounts to see people with a
                    motion project, generation or verified site visit. Account
                    and video totals cover all recorded time.
                  </p>
                  <button
                    onClick={() => {
                      changeTab("accounts");
                      setScope("motion");
                    }}
                  >
                    Explore Weavemotion accounts <ArrowUpRight size={15} />
                  </button>
                </section>
              </div>
            </>
          )}
          {tab !== "overview" && (
            <section className={styles.panel}>
              <div className={styles.filters}>
                <label className={styles.search}>
                  <Search size={17} />
                  <input
                    type="search"
                    aria-label={`Search ${tab}`}
                    placeholder={
                      tab === "accounts"
                        ? "Search name or email…"
                        : "Search activity…"
                    }
                    value={search}
                    onChange={(event) => {
                      setSearch(event.target.value);
                      setPage(0);
                    }}
                  />
                </label>
                {tab === "accounts" && (
                  <>
                    <select
                      aria-label="Account scope"
                      value={scope}
                      onChange={(event) => {
                        setScope(event.target.value);
                        setPage(0);
                      }}
                    >
                      <option value="all">All shared accounts</option>
                      <option value="motion">Weavemotion activity</option>
                    </select>
                    <select
                      aria-label="Account generation filter"
                      value={status}
                      onChange={(event) => {
                        setStatus(event.target.value);
                        setPage(0);
                      }}
                    >
                      <option value="all">All accounts</option>
                      <option value="generated">Created a video version</option>
                      <option value="not-generated">
                        No video version yet
                      </option>
                    </select>
                  </>
                )}
                {tab === "generations" && (
                  <select
                    aria-label="Generation status"
                    value={status}
                    onChange={(event) => {
                      setStatus(event.target.value);
                      setPage(0);
                    }}
                  >
                    <option value="all">All statuses</option>
                    {[...new Set(data.generations.map((row) => row.status))]
                      .sort()
                      .map((value) => (
                        <option key={value}>{value}</option>
                      ))}
                  </select>
                )}
              </div>
              {tab === "accounts" && (
                <>
                  <p className={styles.note}>
                    Shared account registrations, with Weavemotion project and
                    video counts. Select an account for details.
                  </p>
                  <div className={styles.tableScroll}>
                    <table>
                      <thead>
                        <tr>
                          <th>Account</th>
                          <th>Registered</th>
                          <th>Provider</th>
                          <th>Projects / videos</th>
                          <th>Balance</th>
                          <th>Last site visit</th>
                        </tr>
                      </thead>
                      <tbody>
                        {accounts
                          .slice(currentPage * size, (currentPage + 1) * size)
                          .map((row) => (
                            <tr key={row.id}>
                              <td>
                                <button
                                  className={styles.account}
                                  onClick={() => {
                                    setDetail(null);
                                    setDetailError("");
                                    setSelected(row);
                                  }}
                                >
                                  {row.name}
                                  <small>{row.email}</small>
                                </button>
                              </td>
                              <td>{date(row.registeredAt)}</td>
                              <td>{row.provider}</td>
                              <td>
                                {row.projects} / {row.videos}
                                <small>{row.completed} completed</small>
                              </td>
                              <td>{dollars(row.balanceCents)}</td>
                              <td>{date(row.lastSeen)}</td>
                            </tr>
                          ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
              {tab === "generations" && (
                <>
                  <p className={styles.note}>
                    Video versions and recorded AI operations in the selected
                    period. Operation logs may be incomplete for older
                    providers.
                  </p>
                  <div className={styles.tableScroll}>
                    <table>
                      <thead>
                        <tr>
                          <th>Project / action</th>
                          <th>Account</th>
                          <th>Type</th>
                          <th>Provider / model</th>
                          <th>Status</th>
                          <th>Started</th>
                        </tr>
                      </thead>
                      <tbody>
                        {generations
                          .slice(currentPage * size, (currentPage + 1) * size)
                          .map((row) => (
                            <tr key={`${row.type}:${row.id}`}>
                              <td>
                                {row.project}
                                <small>{row.action}</small>
                              </td>
                              <td>
                                {names.get(row.accountId) ?? "Unlinked account"}
                              </td>
                              <td>
                                {row.type === "video"
                                  ? "Video version"
                                  : "AI operation"}
                              </td>
                              <td>
                                {row.provider}
                                <small>{row.model}</small>
                              </td>
                              <td>
                                <span
                                  className={styles.badge}
                                  data-status={row.status}
                                >
                                  {row.status}
                                </span>
                              </td>
                              <td>{date(row.createdAt)}</td>
                            </tr>
                          ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
              {tab === "visits" && (
                <>
                  <p className={styles.note}>
                    Latest 50 sessions in this period. Only a page category,
                    referrer hostname, device category and last activity are
                    retained. Anonymous visitors are not identified.
                  </p>
                  <div className={styles.tableScroll}>
                    <table>
                      <thead>
                        <tr>
                          <th>Visitor</th>
                          <th>Last page category</th>
                          <th>Referrer</th>
                          <th>Device</th>
                          <th>Last activity</th>
                        </tr>
                      </thead>
                      <tbody>
                        {visits
                          .slice(currentPage * size, (currentPage + 1) * size)
                          .map((row, index) => (
                            <tr key={`${row.visitor}:${row.firstAt}:${index}`}>
                              <td>
                                {row.accountId
                                  ? (names.get(row.accountId) ??
                                    "Registered account")
                                  : "Anonymous browser"}
                              </td>
                              <td>{row.page}</td>
                              <td>{row.referrer || "Direct / unavailable"}</td>
                              <td>{row.device}</td>
                              <td>{date(row.lastAt)}</td>
                            </tr>
                          ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
              {!count && (
                <p className={styles.empty}>No results match these filters.</p>
              )}
              {pager}
            </section>
          )}
          {selected && (
            <dialog
              ref={dialog}
              aria-labelledby="account-detail-heading"
              className={styles.dialog}
              onCancel={() => setSelected(null)}
              onClose={() => setSelected(null)}
            >
              <div className={styles.panelHeading}>
                <h2 id="account-detail-heading">Account details</h2>
                <button
                  aria-label="Close account details"
                  onClick={() => {
                    dialog.current?.close();
                    setSelected(null);
                  }}
                >
                  <X size={19} />
                </button>
              </div>
              <h3>{selected.name}</h3>
              <p>{selected.email}</p>
              <dl>
                <dt>Account ID</dt>
                <dd>{selected.id}</dd>
                <dt>Registered</dt>
                <dd>{date(selected.registeredAt)}</dd>
                <dt>Provider</dt>
                <dd>{selected.provider}</dd>
                <dt>Email confirmed</dt>
                <dd>
                  {detail ? (detail.confirmed ? "Yes" : "No") : "Loading…"}
                </dd>
                <dt>Last account sign-in</dt>
                <dd>{detail ? date(detail.lastSignInAt) : "Loading…"}</dd>
                <dt>Wallet balance</dt>
                <dd>{dollars(selected.balanceCents)}</dd>
                <dt>Motion projects</dt>
                <dd>{selected.projects}</dd>
                <dt>Video versions</dt>
                <dd>
                  {selected.videos} · {selected.completed} completed
                </dd>
                <dt>Last Weavemotion visit</dt>
                <dd>{date(selected.lastSeen)}</dd>
              </dl>
              {detailError && <p role="alert">{detailError}</p>}
              <p className={styles.note}>
                Account sign-in history covers the shared login system. No
                password or sign-in tokens are exposed here.
              </p>
            </dialog>
          )}
        </>
      )}
    </div>
  );
}
function Metric({
  icon,
  label,
  value,
  note,
}: {
  icon: React.ReactNode;
  label: string;
  value: number;
  note: string;
}) {
  return (
    <section className={styles.metric}>
      <div>
        {icon}
        <h2>{label}</h2>
      </div>
      <strong>{value.toLocaleString()}</strong>
      <p>{note}</p>
    </section>
  );
}
