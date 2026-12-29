import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import vm from "node:vm";

const code = readFileSync(
  new URL("../lord-relay/Code.gs", import.meta.url),
  "utf8",
);
const digest = (b) => createHash("sha256").update(b).digest();
const bytes = Buffer.from([255, 216, 255, 217]);
const session = "LORD-ABCDEF123456";
const photo = {
  id: "p",
  type: "photo",
  session,
  filename: session + "_loan_1_Cart_20261229-154500_ABCD1234.jpg",
  jpeg: bytes.toString("base64"),
  sha256: digest(bytes).toString("hex"),
};
const mail = {
  id: "m",
  type: "mail",
  to: "test@gsps.edu.sg",
  subject: "Loan",
  text: "Test",
};
function fake(...jobs) {
  const state = {
    sent: [],
    posts: [],
    files: [],
    logs: [],
    triggers: [],
    released: false,
  };
  const props = new Map([["LORD_PHOTO_FOLDER_ID", "root"]]);
  const token =
    "mock." +
    Buffer.from(
      JSON.stringify({ aud: "aud", email: "test@gsps.edu.sg" }),
    ).toString("base64url") +
    ".mock";
  const script = vm.createContext({
    ScriptApp: {
      getIdentityToken: () => token,
      getProjectTriggers: () => state.triggers.slice(),
      deleteTrigger: (t) => state.triggers.splice(state.triggers.indexOf(t), 1),
      newTrigger: (name) => ({
        timeBased: () => ({
          everyMinutes: (n) => ({
            create: () =>
              state.triggers.push({ n, getHandlerFunction: () => name }),
          }),
        }),
      }),
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => props.get(k),
        setProperty: (k, v) => props.set(k, v),
      }),
    },
    LockService: {
      getScriptLock: () => ({
        tryLock: () => !state.busy,
        releaseLock: () => (state.released = true),
      }),
    },
    MailApp: {
      getRemainingDailyQuota: () => state.quota ?? 10,
      sendEmail: (...args) => {
        state.sent.push(args);
        if (state.uncertain) throw Error(token);
      },
    },
    UrlFetchApp: {
      fetch: (url, options) => {
        state.request = {
          url,
          redirects: options.followRedirects,
          authorized: options.headers.Authorization === "Bearer " + token,
        };
        const body = JSON.parse(options.payload);
        state.posts.push(body);
        return {
          getResponseCode: () =>
            body.op === "ack" && state.failAck ? 502 : 200,
          getContentText: () =>
            JSON.stringify(
              body.op === "claim"
                ? { job: jobs.shift() ?? null }
                : { ok: true },
            ),
        };
      },
    },
    Utilities: {
      base64Decode: (b) => Buffer.from(b, "base64"),
      base64DecodeWebSafe: (b) => Buffer.from(b, "base64url"),
      newBlob: (b) => ({ bytes: b, getDataAsString: () => b.toString() }),
      DigestAlgorithm: { SHA_256: "sha256" },
      computeDigest: (_, b) => [...new Int8Array(digest(b))],
    },
    Drive: {
      Files: {
        get: (id) =>
          id === "root"
            ? {
                id,
                driveId: "drive",
                mimeType: "application/vnd.google-apps.folder",
                capabilities: { canAddChildren: !state.readOnly },
              }
            : state.files.find((f) => f.id === id),
        list: ({ q }) => ({
          files: state.files.filter(
            (f) =>
              q.includes("'" + f.name + "'") &&
              q.includes("'" + f.parents[0] + "'"),
          ),
        }),
        create: (meta, blob) => {
          const f = { ...meta, id: "file" + state.files.length };
          if (blob) {
            f.sha256Checksum = state.badHash
              ? "bad"
              : digest(blob.bytes).toString("hex");
            if (state.badParent) f.parents = ["elsewhere"];
          }
          state.files.push(f);
          return f;
        },
      },
    },
    console: { log: (x) => state.logs.push(x) },
  });
  vm.runInContext(code, script);
  return { state, script };
}

test("readiness does not start a trigger or expose a token", () => {
  const { state, script } = fake();
  script.setupLORDRelay();
  assert.deepEqual(state.logs, [
    JSON.stringify({ audience: "aud", email: "test@gsps.edu.sg" }),
  ]);
  assert.equal(state.triggers.length, 0);
  script.startLORDRelay();
  script.startLORDRelay();
  assert.equal(state.triggers.length, 1);
  assert.equal(state.triggers[0].n, 1);
  script.stopLORDRelay();
  assert.equal(state.triggers.length, 0);
  state.readOnly = true;
  assert.throws(() => script.setupLORDRelay(), /folder access/);
  assert.equal(state.posts.length + state.files.length, 0);
});

test("one folder for both phases and an identical replay", () => {
  const { state, script } = fake(
    photo,
    {
      ...photo,
      id: "r",
      filename: photo.filename.replace("_loan_", "_return_"),
    },
    photo,
  );
  script.runLORDRelay();
  assert.equal(state.files.length, 3);
  assert.equal(state.files[0].name, session);
  assert.deepEqual(
    state.posts.filter((p) => p.op === "ack").map((p) => [p.status, p.fileId]),
    [
      ["done", "file1"],
      ["done", "file2"],
      ["done", "file1"],
    ],
  );
  assert.equal(state.released, true);
});

test("bad input, wrong Drive parent and bad stored checksum require review", () => {
  for (const [job, opts, count] of [
    [{ ...photo, sha256: "invalid" }, {}, 0],
    [{ ...photo, filename: "../escape.jpg" }, {}, 0],
    [photo, { badHash: true }, 2],
    [photo, { badParent: true }, 2],
    [photo, { readOnly: true }, 0],
  ]) {
    const { state, script } = fake(job);
    Object.assign(state, opts);
    script.runLORDRelay();
    assert.equal(state.files.length, count);
    assert.deepEqual(state.posts[1], { op: "ack", id: "p", status: "review" });
  }
});

test("restricted mail and no repeat delivery", () => {
  const { state, script } = fake(
    mail,
    mail,
    { ...mail, id: "m2", to: "test@schools.gov.sg" },
    { ...mail, id: "m3", to: "a@other.org" },
  );
  script.runLORDRelay();
  assert.equal(state.sent.length, 2);
  for (const [, , body, options] of state.sent) {
    assert.equal(body, mail.text + "\n\nThis sending mailbox is not monitored. For assistance, contact helpdesk@gsps.edu.sg.");
    assert.equal(options.name, "LORD Device Booking");
  }
  assert.deepEqual(state.request, {
    url: "https://gsis.gsps.edu.sg/v2/lord-relay",
    redirects: false,
    authorized: true,
  });
  assert.deepEqual(
    state.posts.filter((p) => p.op === "ack").map((p) => p.status),
    ["done", "review", "done", "review"],
  );
  assert.deepEqual(state.logs, []);
});

test("no automatic mail retry after ambiguous send or lost acknowledgement", () => {
  for (const scenario of ["uncertain", "failAck"]) {
    const { state, script } = fake(mail, mail);
    state[scenario] = true;
    if (scenario === "failAck")
      assert.throws(() => script.runLORDRelay(), /Relay interrupted/);
    else script.runLORDRelay();
    state[scenario] = false;
    script.runLORDRelay();
    assert.equal(state.sent.length, 1);
    assert.equal(state.released, true);
    assert.equal(
      state.posts.filter((p) => p.op === "ack").at(-1).status,
      "review",
    );
  }
});

test("lock and six job limit", () => {
  const { state, script } = fake(...Array(8).fill(mail));
  state.busy = true;
  script.runLORDRelay();
  assert.equal(state.posts.length, 0);
  state.busy = false;
  script.runLORDRelay();
  assert.equal(state.posts.filter((p) => p.op === "claim").length, 6);
});
