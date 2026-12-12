const test = require("node:test");
const assert = require("node:assert");
const { normalizePhone, isEthiopianNumber, maskPhone } = require("./phone");

test("normalizes Ethiopian local and international forms", () => {
  assert.strictEqual(normalizePhone("0911 23 45 67"), "+251911234567");
  assert.strictEqual(normalizePhone("911234567"), "+251911234567");
  assert.strictEqual(normalizePhone("+251-911-234-567"), "+251911234567");
  assert.strictEqual(normalizePhone("00251911234567"), "+251911234567");
  assert.strictEqual(normalizePhone("0711234567"), "+251711234567");
});

test("rejects implausible numbers", () => {
  assert.strictEqual(normalizePhone(""), null);
  assert.strictEqual(normalizePhone("12345"), null);
  assert.strictEqual(normalizePhone("+251111234567"), null); // landline prefix not allowed
  assert.strictEqual(normalizePhone("abc"), null);
});

test("accepts foreign numbers with country code", () => {
  assert.strictEqual(normalizePhone("+41 79 123 45 67"), "+41791234567");
  assert.strictEqual(isEthiopianNumber("+41791234567"), false);
  assert.strictEqual(isEthiopianNumber("+251911234567"), true);
});

test("masks numbers", () => {
  assert.strictEqual(maskPhone("+251911234567"), "+25191 *** 4567");
});
