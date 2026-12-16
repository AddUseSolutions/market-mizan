const test = require("node:test");
const assert = require("node:assert/strict");
const { shouldSendAck, buildAckReply, ackReplyEnabled, cooldownDays } = require("./ackReply");

const base = { source: "inbox", from_email: "buyer@example.com", category: "buyer", recommendation: "review" };

test("sends ack for a normal inbox mail", () => {
  assert.equal(shouldSendAck(base, { env: {} }), true);
});

test("no ack for contact form, spam, discard, recent ack, bad address", () => {
  assert.equal(shouldSendAck({ ...base, source: "contact_form" }, { env: {} }), false);
  assert.equal(shouldSendAck({ ...base, category: "spam" }, { env: {} }), false);
  assert.equal(shouldSendAck({ ...base, recommendation: "discard" }, { env: {} }), false);
  assert.equal(shouldSendAck(base, { env: {}, recentlyAcked: true }), false);
  assert.equal(shouldSendAck({ ...base, from_email: "nope" }, { env: {} }), false);
});

test("can be switched off", () => {
  assert.equal(ackReplyEnabled({ INQUIRY_ACK_REPLY: "false" }), false);
  assert.equal(shouldSendAck(base, { env: { INQUIRY_ACK_REPLY: "0" } }), false);
  assert.equal(ackReplyEnabled({}), true);
});

test("cooldown defaults to 7 days", () => {
  assert.equal(cooldownDays({}), 7);
  assert.equal(cooldownDays({ ACK_REPLY_COOLDOWN_DAYS: "3" }), 3);
});

test("reply text has no tracking params and threads subject", () => {
  const r = buildAckReply({ subject: "Re: RE: Apartment in Bole" });
  assert.equal(r.subject, "Re: Apartment in Bole");
  assert.ok(!/utm_|rcm=/.test(r.text + r.html));
  assert.match(r.text, /24–48 business hours/);
  assert.equal(buildAckReply({}).subject, "We received your message — Market Mizan");
});
