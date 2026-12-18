import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import api from "../api";
import { Container, Section, Card, CardContent, Input, Button } from "../components/ui";
import SubmissionReviewCard from "../components/dashboard/SubmissionReviewCard";
import AdminUsersWidget from "../components/dashboard/AdminUsersWidget";
import AdminAlertRequestsWidget from "../components/dashboard/AdminAlertRequestsWidget";
import { PHASE1 } from "../phase1/flag";

function AdminPage() {
  const [searchParams] = useSearchParams();
  const focusSubmissionId = searchParams.get("submission");
  const [logs, setLogs] = useState([]);
  const [stats, setStats] = useState({});
  const [sources, setSources] = useState([]);
  const [submissions, setSubmissions] = useState([]);
  const [running, setRunning] = useState(false);
  const [msg, setMsg] = useState("");

  const load = () => {
    api.get("/admin/scrape-logs").then((r) => setLogs(r.data)).catch(() => {});
    api.get("/admin/stats").then((r) => setStats(r.data)).catch(() => {});
    api.get("/admin/sources").then((r) => setSources(r.data)).catch(() => {});
    api.get("/admin/submissions", { params: { status: "pending" } }).then((r) => setSubmissions(r.data)).catch(() => {});
  };

  useEffect(load, []);

  useEffect(() => {
    if (!focusSubmissionId || !submissions.length) return;
    const el = document.getElementById(`submission-${focusSubmissionId}`);
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "start" });
      el.classList.add("ring-2", "ring-primary");
      const timer = window.setTimeout(() => el.classList.remove("ring-2", "ring-primary"), 4000);
      return () => window.clearTimeout(timer);
    }
  }, [focusSubmissionId, submissions]);

  const runScraper = async () => {
    setRunning(true);
    try {
      await api.post("/admin/run-scraper", { forceRescrape: false });
      setMsg("Scraper started.");
      load();
    } catch {
      setMsg("Could not start scraper.");
    } finally {
      setRunning(false);
    }
  };

  const runMaintenance = async () => {
    try {
      await api.post("/admin/maintenance");
      setMsg("Maintenance job completed (365-day rule applied).");
      load();
    } catch {
      setMsg("Maintenance failed.");
    }
  };

  const handleResolved = (id, message) => {
    setSubmissions((prev) => prev.filter((s) => s.id !== id));
    setMsg(message);
    load();
  };

  const verifyProperty = async (propertyId) => {
    try {
      await api.post(`/admin/properties/${propertyId}/verify`, { publisherType: "broker", isPaid: false });
      setMsg(`Verified ${propertyId}`);
    } catch {
      setMsg("Verify failed.");
    }
  };

  const tableClass = "w-full text-sm border-collapse";
  const thClass = "border-b border-line px-3 py-2 text-left text-xs font-medium uppercase text-muted";
  const tdClass = "border-b border-line px-3 py-2";

  return (
    <Section>
      <Container>
        <h1 className="text-3xl font-bold text-heading">Admin dashboard</h1>
        <p className="mt-2 text-sm text-muted">
          <Link className="font-semibold text-primary" to="/dashboard/city-map">Open the Addis city map</Link>
          {" "}— listings by sub-city, for this admin test.
        </p>
        {msg ? <p className="mt-4 text-sm text-success">{msg}</p> : null}

        <div className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Card><CardContent className="text-sm"><strong>On the site:</strong> {stats.total_active || 0}</CardContent></Card>
          <Card><CardContent className="text-sm"><strong>Active in the database:</strong> {stats.total_in_database || 0}</CardContent></Card>
          <Card><CardContent className="text-sm"><strong>Sources:</strong> {stats.total_sources || 0}</CardContent></Card>
          <Card><CardContent className="text-sm"><strong>Last scrape:</strong> {stats.last_scraped || "—"}</CardContent></Card>
          <Card><CardContent className="text-sm"><strong>Pending submissions:</strong> {submissions.length}</CardContent></Card>
        </div>

        <div className="mt-6 flex flex-wrap gap-2">
          <Button onClick={runScraper} disabled={running}>
            {running ? "Running…" : "Run scraper"}
          </Button>
          <Button variant="secondary" onClick={runMaintenance}>
            Apply 365-day rule
          </Button>
        </div>

        <h2 className="mt-10 text-xl font-semibold text-heading">Pending listing submissions</h2>
        {submissions.length === 0 ? <p className="mt-2 text-muted">No pending submissions.</p> : null}
        <ul className="mt-4 space-y-3">
          {submissions.map((s) => (
            <SubmissionReviewCard
              key={s.id}
              submission={s}
              onResolved={handleResolved}
            />
          ))}
        </ul>

        {PHASE1 ? <AdminAlertRequestsWidget /> : null}
        <AdminUsersWidget />

        <h2 className="mt-10 text-xl font-semibold text-heading">Quick verify crawled listing</h2>
        <form className="mt-3 flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); verifyProperty(e.target.pid.value); }}>
          <Input name="pid" placeholder="property_id" required className="max-w-xs" />
          <Button type="submit">Mark verified</Button>
        </form>

        <h2 className="mt-10 text-xl font-semibold text-heading">Sources</h2>
        <ul className="mt-3 list-disc space-y-1 pl-5 text-sm text-muted">
          {sources.map((s) => <li key={s.id}>{s.name} — {s.base_url}</li>)}
        </ul>

        <h2 className="mt-10 text-xl font-semibold text-heading">Scrape logs</h2>
        <div className="mt-3 overflow-x-auto rounded-xl border border-line">
          <table className={tableClass}>
            <thead>
              <tr>
                <th className={thClass}>Status</th>
                <th className={thClass}>Started</th>
                <th className={thClass}>New</th>
                <th className={thClass}>Updated</th>
                <th className={thClass}>Off</th>
              </tr>
            </thead>
            <tbody>
              {logs.map((log) => (
                <tr key={log.id}>
                  <td className={tdClass}>{log.status}</td>
                  <td className={tdClass}>{String(log.started_at)}</td>
                  <td className={tdClass}>{log.properties_new}</td>
                  <td className={tdClass}>{log.properties_updated}</td>
                  <td className={tdClass}>{log.properties_deactivated}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Container>
    </Section>
  );
}

export default AdminPage;
