import { useEffect, useMemo, useState } from "react";
import api from "../../api";
import { Card, CardContent, Button } from "../ui";

function fmtNum(n) {
  if (n == null || n === "") return "";
  return Number(n).toLocaleString("en-US", { maximumFractionDigits: 0 });
}

function range(a, b, suffix = "") {
  if ((a == null || a === "") && (b == null || b === "")) return "any";
  if (a != null && b != null) return `${fmtNum(a)}–${fmtNum(b)}${suffix}`;
  if (a != null) return `from ${fmtNum(a)}${suffix}`;
  return `up to ${fmtNum(b)}${suffix}`;
}

function searchLine(s) {
  const parts = [
    s.mode === "buy" ? "Buy" : "Rent",
    (s.types || []).join(", ") || "any type",
    (s.areas || []).join(", ") || "any area",
    `${range(s.bedroomsMin, s.bedroomsMax)} bd`,
    `${range(s.budgetMin, s.budgetMax)} ${s.currency || ""}`.trim()
  ];
  if (s.furnishing && s.furnishing !== "any") parts.push(s.furnishing.replace("_", "-"));
  if (s.timing) parts.push(s.timing.replace(/_/g, " "));
  if (s.paused) parts.push("paused");
  return parts.join(" · ");
}

/** Where the person came from: campaign (utm_source / ref) or the page they landed on. */
export function sourceLabel(src) {
  let s = src;
  if (typeof s === "string") {
    try {
      s = JSON.parse(s);
    } catch {
      return s;
    }
  }
  if (!s || typeof s !== "object") return "";
  const camp = [s.utm_source, s.utm_campaign].filter(Boolean).join(" / ");
  return camp || s.ref || s.landing || s.channel || "";
}

function toCsv(users) {
  const head = ["registered", "name", "phone", "email", "language", "roles", "alert_channels", "marketing", "source", "searches"];
  const esc = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const lines = users.map((u) =>
    [
      new Date(u.created_at).toISOString().slice(0, 16).replace("T", " "),
      u.full_name,
      u.phone_e164,
      u.email,
      u.language,
      (u.roles || []).join(" "),
      (u.channels || []).join(" "),
      u.marketing ? "yes" : "no",
      sourceLabel(u.signup_source),
      (u.searches || []).map(searchLine).join(" | ")
    ]
      .map(esc)
      .join(",")
  );
  return [head.join(","), ...lines].join("\n");
}

/** Staff view: registered users who asked for matching listings, by which channel and for what. */
export default function AdminAlertRequestsWidget() {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [onlyAlerts, setOnlyAlerts] = useState(true);
  const [runInfo, setRunInfo] = useState("");

  async function testRun() {
    setRunInfo("Checking…");
    try {
      const r = await api.post("/p1/admin/alerts/run", { dryRun: true });
      const d = r.data;
      setRunInfo(
        `Test run (nothing sent): ${d.recipients} users with email alerts, ${d.preview?.length || 0} would get an email today, ${d.candidates} new listings checked.`
      );
    } catch (e) {
      setRunInfo(e.response?.data?.message || "Test run failed.");
    }
  }

  async function preview(userId) {
    const w = window.open("", "_blank");
    try {
      const r = await api.get(`/p1/admin/alerts/preview/${userId}`, { params: { format: "html", days: 14 }, responseType: "text" });
      if (w) {
        w.document.open();
        w.document.write(r.data);
        w.document.close();
      }
    } catch {
      if (w) w.close();
      setRunInfo("Preview failed.");
    }
  }

  async function load() {
    setError("");
    try {
      const r = await api.get("/p1/admin/alert-requests", { params: { limit: 500 } });
      setData(r.data);
    } catch (e) {
      setError(e.response?.status === 404 ? "Registration is not switched on in this environment." : e.response?.data?.message || "Could not load alert requests.");
    }
  }

  useEffect(() => {
    load();
  }, []);

  const users = useMemo(
    () => (data?.users || []).filter((u) => !onlyAlerts || (u.channels || []).length),
    [data, onlyAlerts]
  );

  function download() {
    const blob = new Blob([toCsv(users)], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `mizan-alert-requests-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  return (
    <section id="alert-requests" className="mt-10">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold text-heading">Alert requests</h2>
          <p className="text-sm text-muted">Registered users who want matching listings, the channel they chose and what they search for.</p>
        </div>
        <div className="flex gap-2">
          <Button variant="secondary" size="sm" onClick={load}>
            Refresh
          </Button>
          <Button variant="secondary" size="sm" onClick={testRun}>
            Test run
          </Button>
          <Button variant="secondary" size="sm" onClick={download} disabled={!users.length}>
            Download CSV
          </Button>
        </div>
      </div>
      {error ? <p className="mt-3 text-sm text-destructive">{error}</p> : null}
      {runInfo ? <p className="mt-3 text-sm text-brand-deep">{runInfo}</p> : null}
      {data ? (
        <>
          <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              ["Registered", data.totals.registered],
              ["Want alerts", data.totals.withAlertChannel],
              ["With a search", data.totals.withSearch],
              [
                "Channels",
                Object.entries(data.totals.byChannel)
                  .filter(([, n]) => n)
                  .map(([k, n]) => `${k} ${n}`)
                  .join(" · ") || "—"
              ]
            ].map(([label, value]) => (
              <Card key={label}>
                <CardContent className="p-4">
                  <p className="text-xs font-semibold uppercase tracking-wide text-muted">{label}</p>
                  <p className="mt-1 text-lg font-bold text-brand-deep">{value}</p>
                </CardContent>
              </Card>
            ))}
          </div>
          <label className="mt-4 flex items-center gap-2 text-sm">
            <input type="checkbox" checked={onlyAlerts} onChange={(e) => setOnlyAlerts(e.target.checked)} />
            Only users who chose an alert channel
          </label>
          <div className="mt-3 overflow-x-auto rounded-xl border border-line">
            <table className="min-w-full text-left text-sm">
              <thead className="bg-brand-muted/30 text-xs uppercase tracking-wide text-muted">
                <tr>
                  <th className="px-3 py-2">Registered</th>
                  <th className="px-3 py-2">Name</th>
                  <th className="px-3 py-2">Contact</th>
                  <th className="px-3 py-2">Roles</th>
                  <th className="px-3 py-2">Came from</th>
                  <th className="px-3 py-2">Alerts via</th>
                  <th className="px-3 py-2">Looking for</th>
                  <th className="px-3 py-2">Alerts sent</th>
                </tr>
              </thead>
              <tbody>
                {users.length ? (
                  users.map((u) => (
                    <tr key={u.id} className="border-t border-line align-top">
                      <td className="whitespace-nowrap px-3 py-2 text-muted">{new Date(u.created_at).toLocaleString()}</td>
                      <td className="px-3 py-2 font-medium">{u.full_name}</td>
                      <td className="px-3 py-2">
                        <div>{u.phone_e164}</div>
                        {u.email ? <div className="text-muted">{u.email}</div> : null}
                      </td>
                      <td className="px-3 py-2">{(u.roles || []).join(", ")}</td>
                      <td className="px-3 py-2 text-muted">{sourceLabel(u.signup_source) || "—"}</td>
                      <td className="px-3 py-2">{(u.channels || []).join(", ") || "—"}</td>
                      <td className="px-3 py-2">
                        {(u.searches || []).length
                          ? u.searches.map((s, i) => (
                              <div key={i} className={i ? "mt-1" : ""}>
                                {searchLine(s)}
                              </div>
                            ))
                          : <span className="text-muted">No search saved yet</span>}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2">
                        <div>{u.alerts_sent || 0}</div>
                        {u.last_alert_at ? <div className="text-xs text-muted">last {new Date(u.last_alert_at).toLocaleDateString()}</div> : null}
                        {(u.searches || []).length ? (
                          <button type="button" className="mt-1 text-xs font-semibold text-primary underline" onClick={() => preview(u.id)}>
                            Preview email
                          </button>
                        ) : null}
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan={8} className="px-3 py-6 text-center text-muted">
                      No alert requests yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </>
      ) : null}
    </section>
  );
}
