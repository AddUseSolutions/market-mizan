const test = require("node:test");
const assert = require("node:assert");
const { parseAliases, brokerEmailFor } = require("./brokerSubmitter");

test("default alias maps EPM gmail to the EPM broker login", () => {
  const m = parseAliases("");
  assert.equal(brokerEmailFor("EPMethiopia@gmail.com ", m), "property@epmglobal.com");
});

test("unknown emails map to themselves", () => {
  assert.equal(brokerEmailFor("someone@example.com", parseAliases("")), "someone@example.com");
  assert.equal(brokerEmailFor("", parseAliases("")), null);
});

test("env aliases parse and ignore junk", () => {
  const m = parseAliases("a@x.com=b@y.com, broken, c@z.com=");
  assert.equal(m.size, 1);
  assert.equal(brokerEmailFor("a@x.com", m), "b@y.com");
});

test("whole domain alias: EPM staff addresses go to the EPM broker login", () => {
  const { brokerEmailFor, parseAliases } = require("./brokerSubmitter");
  const aliases = parseAliases("");
  assert.equal(brokerEmailFor("na@epmglobal.net", aliases), "property@epmglobal.com");
  assert.equal(brokerEmailFor("Someone@EPMGlobal.com", aliases), "property@epmglobal.com");
  assert.equal(brokerEmailFor("property@epmglobal.com", aliases), "property@epmglobal.com");
  assert.equal(brokerEmailFor("owner@gmail.com", aliases), "owner@gmail.com");
});
