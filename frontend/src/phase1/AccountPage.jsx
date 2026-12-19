import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import api from "../api";
import { Container, Section, Button, Input, Card, CardContent } from "../components/ui";
import { useLanguage } from "../context/LanguageContext";
import { useAuth } from "../context/AuthContext";
import { cn } from "../utils/cn";
import { Field, Choice, Check } from "./fields";
import { ROLES, ROLE_ICON, CHANNELS } from "./options";
import { SeekerForm, EMPTY_SEARCH, ROLE_FORMS, searchFromRow } from "./RoleForms";
import { useRegistration } from "./RegistrationContext";

function Block({ title, hint, children, id }) {
  return (
    <Card id={id} className="scroll-mt-24">
      <CardContent className="p-5">
        <h2 className="text-lg font-semibold text-heading">{title}</h2>
        {hint ? <p className="mb-4 mt-1 text-sm text-muted">{hint}</p> : <div className="mb-4" />}
        {children}
      </CardContent>
    </Card>
  );
}

function PasswordBlock({ hasPassword, onSaved }) {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [state, setState] = useState({ busy: false, msg: "", ok: false });

  async function save() {
    if (next.length < 8) return setState({ busy: false, ok: false, msg: "The password needs at least 8 characters." });
    setState({ busy: true, msg: "", ok: false });
    try {
      await api.post("/auth/password", { password: next, ...(hasPassword ? { currentPassword: current } : {}) });
      setCurrent("");
      setNext("");
      setState({ busy: false, ok: true, msg: "Saved. You can now log in with your phone number or email and this password." });
      onSaved();
    } catch (e) {
      setState({ busy: false, ok: false, msg: e.response?.data?.message || "Could not save the password." });
    }
  }

  return (
    <Block id="password" title={hasPassword ? "Change password" : "Set a password"}>
      <p className="mb-3 text-sm text-muted">
        {hasPassword
          ? "Log in with your phone number or email and your password, or with a code."
          : "Optional: with a password you can log in with your phone number or email and password, without waiting for a code."}
      </p>
      <div className="grid gap-4 sm:grid-cols-2">
        {hasPassword ? (
          <Field label="Current password">
            <Input type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} />
          </Field>
        ) : null}
        <Field label={hasPassword ? "New password" : "Password"} hint="At least 8 characters">
          <Input type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} />
        </Field>
      </div>
      {state.msg ? (
        <p className={`mt-3 text-sm ${state.ok ? "text-success" : "text-destructive"}`} role={state.ok ? "status" : "alert"}>
          {state.msg}
        </p>
      ) : null}
      <Button className="mt-4" onClick={save} disabled={state.busy || !next}>
        {state.busy ? "Saving…" : "Save password"}
      </Button>
    </Block>
  );
}

export default function AccountPage() {
  const { t, setLanguage } = useLanguage();
  const { isAuthenticated, logout } = useAuth();
  const { openLogin } = useRegistration();
  const navigate = useNavigate();
  const location = useLocation();
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [details, setDetails] = useState({ fullName: "", email: "" });
  const [detailErrors, setDetailErrors] = useState({});
  const [editingRole, setEditingRole] = useState(null);
  const [roleDraft, setRoleDraft] = useState({});
  const [editingSearch, setEditingSearch] = useState(null); // id | "new"
  const [searchDraft, setSearchDraft] = useState(EMPTY_SEARCH);
  const [searchErrors, setSearchErrors] = useState({});
  const [saved, setSaved] = useState("");

  function apply(resData) {
    setData(resData);
    setDetails({ fullName: resData.user.fullName || "", email: resData.user.email || "" });
  }

  useEffect(() => {
    if (!isAuthenticated) return;
    api
      .get("/p1/me")
      .then((r) => apply(r.data))
      .catch(() => setError(t("p1_err_generic")));
  }, [isAuthenticated]);

  useEffect(() => {
    if (location.hash === "#search" && data && !data.searchProfiles.length) {
      setEditingSearch("new");
      setSearchDraft(EMPTY_SEARCH);
    }
  }, [location.hash, data]);

  function flash(key) {
    setSaved(key);
    setTimeout(() => setSaved(""), 1800);
  }

  async function call(fn, key) {
    try {
      const r = await fn();
      apply(r.data);
      flash(key);
      return true;
    } catch (err) {
      return err?.response?.data || {};
    }
  }

  if (!isAuthenticated) {
    return (
      <Section>
        <Container className="max-w-xl py-16 text-center">
          <h1 className="text-2xl font-semibold">{t("p1_account_title")}</h1>
          <Button className="mt-6" size="lg" onClick={() => openLogin()}>
            {t("p1_have_account")}
          </Button>
          <p className="mt-4 text-sm">
            <a href="/login" className="font-medium text-primary underline">
              Log in with phone number or email and password
            </a>
          </p>
        </Container>
      </Section>
    );
  }
  if (!data) {
    return (
      <Section>
        <Container className="py-16 text-center text-muted">{error || "…"}</Container>
      </Section>
    );
  }

  const roleCodes = data.roles.map((r) => r.role);
  const firstSearch = data.searchProfiles[0];
  const extra = firstSearch?.extra || {};

  async function saveDetails() {
    const res = await call(() => api.patch("/p1/me", details), "details");
    if (res !== true) setDetailErrors(res.errors || {});
    else setDetailErrors({});
  }

  async function saveRole(role) {
    const ok = await call(() => api.put(`/p1/me/roles/${role}`, { profile: roleDraft }), `role-${role}`);
    if (ok === true) setEditingRole(null);
  }

  async function saveSearch() {
    const fn =
      editingSearch === "new"
        ? () => api.post("/p1/me/search-profiles", searchDraft)
        : () => api.put(`/p1/me/search-profiles/${editingSearch}`, searchDraft);
    const res = await call(fn, "search");
    if (res === true) {
      setEditingSearch(null);
      setSearchErrors({});
    } else setSearchErrors(res.errors || {});
  }

  const setExtra = (k) => (v) =>
    call(() => api.put(`/p1/me/search-profiles/${firstSearch.id}`, { extra: { [k]: v } }), "extra");

  return (
    <Section>
      <Container className="max-w-3xl py-8">
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-2xl font-semibold text-heading">{t("p1_account_title")}</h1>
          <Button
            variant="ghost"
            onClick={() => {
              logout();
              navigate("/");
            }}
          >
            {t("p1_logout")}
          </Button>
        </div>

        <Card className="mb-6">
          <CardContent className="p-5">
            <div className="mb-2 flex items-center justify-between text-sm font-semibold">
              <span>{t("p1_account_completion", { n: data.completion })}</span>
            </div>
            <div className="h-2.5 overflow-hidden rounded-full bg-line/60">
              <div className="h-full rounded-full bg-primary" style={{ width: `${data.completion}%` }} />
            </div>
            <p className="mt-2 text-xs text-muted">{t("p1_account_completion_hint")}</p>
          </CardContent>
        </Card>

        <div className="flex flex-col gap-6">
          <Block title={t("p1_account_details")}>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t("p1_s3_name")} error={detailErrors.fullName}>
                <Input value={details.fullName} maxLength={80} onChange={(e) => setDetails({ ...details, fullName: e.target.value })} />
              </Field>
              <Field label={t("p1_s3_email")} error={detailErrors.email}>
                <Input type="email" value={details.email} maxLength={120} onChange={(e) => setDetails({ ...details, email: e.target.value })} />
              </Field>
              <Field label={t("p1_s2_phone")}>
                <Input value={data.user.phone || ""} disabled />
              </Field>
              <Field group label={t("p1_s1_language")}>
                <Choice
                  options={["am", "en"]}
                  value={data.user.language}
                  render={(o) => (o === "am" ? "አማርኛ" : "English")}
                  onChange={(v) => {
                    setLanguage(v);
                    call(() => api.patch("/p1/me", { language: v }), "details");
                  }}
                />
              </Field>
            </div>
            <div className="mt-4 flex items-center gap-3">
              <Button onClick={saveDetails}>{t("p1_account_save")}</Button>
              {saved === "details" ? <span className="text-sm text-primary">{t("p1_s5_saved")}</span> : null}
            </div>
          </Block>
          <PasswordBlock hasPassword={Boolean(data.user.hasPassword)} onSaved={() => setData({ ...data, user: { ...data.user, hasPassword: true } })} />

          <Block title={t("p1_account_roles")}>
            <ul className="flex flex-col gap-3">
              {data.roles.map((r) => (
                <li key={r.role} className="rounded-xl border border-line p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium">
                      {ROLE_ICON[r.role]} {t(`p1_role_${r.role}`)}
                    </span>
                    {r.role !== "seeker" ? (
                      <span className="flex items-center gap-2">
                        <span className={cn("text-xs", r.completed_at ? "text-primary" : "text-amber-700")}>
                          {r.completed_at ? t("p1_role_complete") : t("p1_role_incomplete")}
                        </span>
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => {
                            setEditingRole(r.role);
                            setRoleDraft(r.profile || {});
                          }}
                        >
                          {t("p1_account_edit")}
                        </Button>
                      </span>
                    ) : null}
                  </div>
                  {editingRole === r.role && ROLE_FORMS[r.role] ? (
                    <div className="mt-4">
                      {(() => {
                        const Form = ROLE_FORMS[r.role];
                        return <Form value={roleDraft} onChange={setRoleDraft} />;
                      })()}
                      <div className="mt-4 flex gap-2">
                        <Button onClick={() => saveRole(r.role)}>{t("p1_account_save")}</Button>
                        <Button variant="ghost" onClick={() => setEditingRole(null)}>
                          {t("p1_account_cancel")}
                        </Button>
                      </div>
                    </div>
                  ) : null}
                </li>
              ))}
            </ul>
            {ROLES.filter((r) => !roleCodes.includes(r)).length ? (
              <div className="mt-4">
                <div className="mb-2 text-sm font-semibold text-primary">{t("p1_account_add_role")}</div>
                <div className="flex flex-wrap gap-2">
                  {ROLES.filter((r) => !roleCodes.includes(r)).map((r) => (
                    <Button
                      key={r}
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        call(() => api.put(`/p1/me/roles/${r}`, { profile: {} }), "roles");
                        if (r !== "seeker") {
                          setEditingRole(r);
                          setRoleDraft({});
                        }
                      }}
                    >
                      {ROLE_ICON[r]} {t(`p1_role_${r}`)}
                    </Button>
                  ))}
                </div>
              </div>
            ) : null}
          </Block>

          {roleCodes.includes("seeker") ? (
            <Block id="search" title={t("p1_account_search_profiles")} hint={t("p1_account_max_searches")}>
              <ul className="flex flex-col gap-3">
                {data.searchProfiles.map((s) => (
                  <li key={s.id} className="rounded-xl border border-line p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="text-sm">
                        <div className="font-semibold">
                          {t(`p1_mode_${s.mode}`)} · {(s.property_types || []).map((p) => t(`p1_type_${p}`)).join(", ")}
                        </div>
                        <div className="text-muted">
                          {(s.areas || []).join(", ")} · {s.bedrooms_min}–{s.bedrooms_max} 🛏 · {s.currency}{" "}
                          {Number(s.budget_min).toLocaleString()}–{Number(s.budget_max).toLocaleString()}
                          {s.is_paused ? ` · ⏸` : ""}
                        </div>
                      </div>
                      <div className="flex gap-1.5">
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => {
                            setEditingSearch(s.id);
                            setSearchDraft(searchFromRow(s));
                          }}
                        >
                          {t("p1_account_edit")}
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => call(() => api.put(`/p1/me/search-profiles/${s.id}`, { isPaused: !s.is_paused }), "search")}
                        >
                          {s.is_paused ? t("p1_account_resume") : t("p1_account_pause")}
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => call(() => api.delete(`/p1/me/search-profiles/${s.id}`), "search")}>
                          {t("p1_account_delete")}
                        </Button>
                      </div>
                    </div>
                    {editingSearch === s.id ? (
                      <div className="mt-4">
                        <SeekerForm value={searchDraft} onChange={setSearchDraft} errors={searchErrors} />
                        <div className="mt-4 flex gap-2">
                          <Button onClick={saveSearch}>{t("p1_account_save")}</Button>
                          <Button variant="ghost" onClick={() => setEditingSearch(null)}>
                            {t("p1_account_cancel")}
                          </Button>
                        </div>
                      </div>
                    ) : null}
                  </li>
                ))}
              </ul>
              {editingSearch === "new" ? (
                <div className="mt-4 rounded-xl border border-primary/40 p-4">
                  <SeekerForm value={searchDraft} onChange={setSearchDraft} errors={searchErrors} />
                  <div className="mt-4 flex gap-2">
                    <Button onClick={saveSearch}>{t("p1_account_save")}</Button>
                    <Button variant="ghost" onClick={() => setEditingSearch(null)}>
                      {t("p1_account_cancel")}
                    </Button>
                  </div>
                </div>
              ) : data.searchProfiles.length < 5 ? (
                <Button
                  className="mt-4"
                  variant="secondary"
                  onClick={() => {
                    setEditingSearch("new");
                    setSearchDraft(EMPTY_SEARCH);
                    setSearchErrors({});
                  }}
                >
                  + {t("p1_account_new_search")}
                </Button>
              ) : null}
            </Block>
          ) : null}

          {firstSearch ? (
            <Block title={t("p1_account_more_title")} hint={t("p1_account_more_hint")}>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field group label={t("p1_q_household")}>
                  <Choice options={["1", "2", "3-4", "5+"]} value={extra.householdSize} onChange={setExtra("householdSize")} />
                </Field>
                <Field group label={t("p1_q_pets")}>
                  <Choice options={["yes", "no"]} value={extra.pets} onChange={setExtra("pets")} render={(o) => t(`p1_${o}`)} />
                </Field>
                <Field group label={t("p1_q_parking")}>
                  <Choice options={["yes", "no"]} value={extra.parking} onChange={setExtra("parking")} render={(o) => t(`p1_${o}`)} />
                </Field>
                <Field group label={t("p1_q_purpose")}>
                  <Choice options={["live", "invest"]} value={extra.purpose} onChange={setExtra("purpose")} render={(o) => t(`p1_q_purpose_${o}`)} />
                </Field>
                <Field group label={t("p1_q_location")}>
                  <Choice options={["ethiopia", "abroad"]} value={extra.location} onChange={setExtra("location")} render={(o) => t(`p1_q_loc_${o}`)} />
                </Field>
                <Field group label={t("p1_q_employer")}>
                  <Choice
                    options={["embassy", "ngo", "company", "other"]}
                    value={extra.employerType}
                    onChange={setExtra("employerType")}
                    render={(o) => t(`p1_q_emp_${o}`)}
                  />
                </Field>
                <Field group label={t("p1_q_financing")}>
                  <Choice options={["cash", "loan", "mortgage"]} value={extra.financing} onChange={setExtra("financing")} render={(o) => t(`p1_q_fin_${o}`)} />
                </Field>
              </div>
            </Block>
          ) : null}

          <Block title={t("p1_account_consents")} hint={t("p1_account_consents_hint")}>
            <div className="flex flex-col gap-3">
              {CHANNELS.map((ch) => (
                <Check
                  key={ch}
                  checked={data.consents[ch]?.granted}
                  onChange={(v) => call(() => api.post("/p1/me/consents", { type: ch, granted: v }), "consents")}
                >
                  {t("p1_s4_channels")}: {t(`p1_consent_${ch}`)}
                </Check>
              ))}
              <Check
                checked={data.consents.marketing?.granted}
                onChange={(v) => call(() => api.post("/p1/me/consents", { type: "marketing", granted: v }), "consents")}
              >
                {t("p1_s4_marketing")}
              </Check>
              {saved === "consents" ? <span className="text-sm text-primary">{t("p1_s5_saved")}</span> : null}
            </div>
          </Block>
        </div>
      </Container>
    </Section>
  );
}
