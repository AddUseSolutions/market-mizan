const nodemailer = require("nodemailer");
const { query } = require("../db/connection");
const { formatListingRef, parseListingRef } = require("../utils/listingRef");
const { resolveTeamInbox, PUBLIC_MAILBOX } = require("../utils/mail");

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function buildTransporter() {
  if (process.env.SMTP_URL) {
    return nodemailer.createTransport(process.env.SMTP_URL);
  }
  const host = process.env.SMTP_HOST;
  if (!host) return null;
  const port = Number(process.env.SMTP_PORT || 587);
  const secure = process.env.SMTP_SECURE === "true";
  return nodemailer.createTransport({
    host,
    port,
    secure,
    // Hostpoint & most providers: 587 = STARTTLS (not implicit SSL)
    requireTLS: !secure && port === 587,
    auth:
      process.env.SMTP_USER && process.env.SMTP_PASS
        ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
        : undefined
  });
}

async function postContact(req, res, next) {
  try {
    const to = resolveTeamInbox();
    const transporter = buildTransporter();

    const {
      firstName,
      lastName,
      email,
      phone,
      message,
      propertyId,
      propertyTitle,
      detailUrl,
      propertyAddress
    } = req.body || {};

    const fn = typeof firstName === "string" ? firstName.trim() : "";
    const ln = typeof lastName === "string" ? lastName.trim() : "";
    const em = typeof email === "string" ? email.trim() : "";
    const ph = typeof phone === "string" ? phone.trim() : "";
    const msg = typeof message === "string" ? message.trim() : "";

    if (!fn || fn.length > 80) {
      return res.status(400).json({ message: "Please enter a valid first name." });
    }
    if (!ln || ln.length > 80) {
      return res.status(400).json({ message: "Please enter a valid last name." });
    }
    if (!em || em.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)) {
      return res.status(400).json({ message: "Please enter a valid email address." });
    }
    if (ph.length > 40) {
      return res.status(400).json({ message: "Phone number is too long." });
    }
    if (msg.length > 10000) {
      return res.status(400).json({ message: "Message is too long." });
    }

    const pid = propertyId != null ? String(propertyId).slice(0, 120) : "";
    const ptitle =
      typeof propertyTitle === "string" ? propertyTitle.trim().slice(0, 300) : "";
    let purl = typeof detailUrl === "string" ? detailUrl.trim().slice(0, 2000) : "";
    if (purl && !/^https?:\/\//i.test(purl)) purl = "";
    const paddr =
      typeof propertyAddress === "string" ? propertyAddress.trim().slice(0, 500) : "";

    let listingRef = null;
    if (pid) {
      const refId = parseListingRef(pid);
      if (refId) {
        listingRef = formatListingRef(refId);
      } else {
        const [refRows] = await query("SELECT id FROM properties WHERE property_id = ? LIMIT 1", [pid]).catch(
          () => [[]]
        );
        listingRef = formatListingRef(refRows[0]?.id);
      }
    }

    const formSubject =
      typeof req.body?.subject === "string" ? req.body.subject.trim().slice(0, 200) : "";
    const pageUrl =
      typeof req.body?.pageUrl === "string" && /^https?:\/\//i.test(req.body.pageUrl)
        ? req.body.pageUrl.trim().slice(0, 2000)
        : purl;
    const utmRaw = req.body?.utm && typeof req.body.utm === "object" ? req.body.utm : {};
    const utm = {};
    for (const key of ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content", "gclid"]) {
      const value = utmRaw[key];
      if (typeof value === "string" && value.trim()) utm[key] = value.trim().slice(0, 120);
    }
    const utmJson = Object.keys(utm).length ? JSON.stringify(utm) : null;

    const subject = `[Market Mizan] Inquiry${listingRef ? ` ${listingRef}` : ""}${
      ptitle ? `: ${ptitle}` : pid && !listingRef ? ` (#${pid})` : ""
    }${formSubject ? ` — ${formSubject}` : ""}`;

    const textLines = [
      "New contact request via Market Mizan",
      "",
      `Listing: ${ptitle || "—"}`,
      `Reference: ${listingRef || "—"}`,
      `Property ID: ${pid || "—"}`,
      paddr ? `Address: ${paddr}` : null,
      purl ? `Link: ${purl}` : null,
      "",
      `Name: ${fn} ${ln}`,
      `Email: ${em}`,
      ph ? `Phone: ${ph}` : null,
      formSubject ? `Subject: ${formSubject}` : null,
      utmJson ? `Campaign: ${utmJson}` : null,
      "",
      "Message:",
      msg || "(empty)",
      ""
    ].filter(Boolean);

    const html = `
      <h2>New contact request</h2>
      <p><strong>Listing:</strong> ${escapeHtml(ptitle || "—")}<br/>
      <strong>Reference:</strong> ${escapeHtml(listingRef || "—")}<br/>
      <strong>Property ID:</strong> ${escapeHtml(pid || "—")}<br/>
      ${paddr ? `<strong>Address:</strong> ${escapeHtml(paddr)}<br/>` : ""}
      ${purl ? `<strong>Link:</strong> <a href="${escapeHtml(purl)}">${escapeHtml(purl)}</a><br/>` : ""}
      </p>
      <p><strong>Name:</strong> ${escapeHtml(fn)} ${escapeHtml(ln)}<br/>
      <strong>Email:</strong> ${escapeHtml(em)}<br/>
      ${ph ? `<strong>Phone:</strong> ${escapeHtml(ph)}<br/>` : ""}
      </p>
      <h3>Message</h3>
      <pre style="white-space:pre-wrap;font-family:inherit;">${escapeHtml(msg || "(empty)")}</pre>
    `;

    const from =
      process.env.MAIL_FROM ||
      process.env.SMTP_USER ||
      `Market Mizan <${PUBLIC_MAILBOX}>`;

    const leadType =
      typeof req.body?.leadType === "string" && req.body.leadType.trim()
        ? req.body.leadType.trim().slice(0, 30)
        : /holistic services/i.test(msg)
          ? "holistic"
          : "property";
    const serviceLabel =
      typeof req.body?.serviceLabel === "string" ? req.body.serviceLabel.trim().slice(0, 120) : null;

    // Same person, same listing, same message within 3 minutes = a repeated click, not a new lead.
    const [recent] = await query(
      `SELECT id FROM holistic_leads
       WHERE LOWER(email) = LOWER(?) AND COALESCE(listing_ref, '') = ? AND COALESCE(message, '') = ?
         AND created_at > ?
       LIMIT 1`,
      [em, listingRef || "", msg || "", new Date(Date.now() - 3 * 60 * 1000)]
    ).catch(() => [[]]);
    if (recent?.[0]) {
      return res.json({ ok: true, stored: true, duplicate: true, emailed: false });
    }

    await query(
      `INSERT INTO holistic_leads (
        lead_type, service_label, first_name, last_name, email, phone, message,
        property_id, property_title, detail_url, property_address,
        subject, listing_ref, utm, page_url
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        leadType,
        serviceLabel,
        fn,
        ln,
        em,
        ph || null,
        msg || null,
        pid || null,
        ptitle || null,
        purl || null,
        paddr || null,
        formSubject || null,
        listingRef,
        utmJson,
        pageUrl || null
      ]
    );

    let emailed = false;
    try {
      if (!transporter) throw new Error("SMTP is not configured");
      await transporter.sendMail({
        from,
        to,
        replyTo: em,
        subject,
        text: textLines.join("\n"),
        html,
        headers: { "X-Mizan-Notification": "contact" }
      });
      emailed = true;
    } catch (err) {
      console.error("contact email failed (lead already stored):", err.message);
    }

    const { recordInquiry } = require("../utils/inquiryStore");
    recordInquiry({
      source: "contact_form",
      externalId: `contact:${em}:${Date.now()}`,
      fromEmail: em,
      fromName: `${fn} ${ln}`.trim(),
      subject,
      body: textLines.join("\n")
    }).catch((err) => console.warn("inquiry triage:", err.message));

    res.json({ ok: true, stored: true, emailed });
  } catch (e) {
    next(e);
  }
}

module.exports = { postContact };
