const test = require("node:test");
const assert = require("node:assert");
const { shouldSkipInboundMail } = require("./mailLoopGuard");

const env = { SMTP_USER: "hello@mmizan.com", MAIL_FROM: "Market Mizan <hello@mmizan.com>" };

test("skips our own alert mails (the loop that filled the inbox)", () => {
  assert.equal(shouldSkipInboundMail({ fromEmail: "hello@mmizan.com", subject: "Anfrage 85/100 — serious_tenant" }, env), "own_mailbox");
  assert.equal(shouldSkipInboundMail({ fromEmail: "HELLO@MMIZAN.COM", subject: "x" }, env), "own_mailbox");
});

test("skips notification header, auto-replies, bounces, own subject", () => {
  assert.equal(shouldSkipInboundMail({ fromEmail: "a@b.com", headers: new Map([["x-mizan-notification", "inquiry"]]) }, env), "own_notification");
  assert.equal(shouldSkipInboundMail({ fromEmail: "a@b.com", headers: new Map([["auto-submitted", "auto-replied"]]) }, env), "auto_submitted");
  assert.equal(shouldSkipInboundMail({ fromEmail: "MAILER-DAEMON@mx.example.com" }, env), "system_sender");
  assert.equal(shouldSkipInboundMail({ fromEmail: "x@forward.com", subject: "Re: Anfrage 90/100 — listing" }, env), "own_subject");
});

test("keeps real customer mail", () => {
  assert.equal(shouldSkipInboundMail({ fromEmail: "selam@gmail.com", subject: "Is the Bole apartment still free?", headers: new Map([["auto-submitted", "no"]]) }, env), null);
});
