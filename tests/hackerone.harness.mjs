// Shared harness for the HackerOne tests.
//
// Replay mode (default): `fetch` answers from tests/fixtures/hackerone, which
// were recorded from the real public programs. No network is used.
// Record mode (H1_RECORD=1): requests go to https://hackerone.com/graphql and
// the responses are saved as fixtures, with presigned-URL secrets redacted.
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

export const RECORD = process.env.H1_RECORD === "1";
const fixtureDir = fileURLToPath(new URL("./fixtures/hackerone/", import.meta.url));

export const requests = [];

// Optional hook for synthetic scenarios: (operationName, variables, fixture)
// returns a response object, or undefined to fall back to the recorded one.
let responder = null;
export const setResponder = (fn) => { responder = fn; };
export const resetRequests = () => { requests.length = 0; };

const redact = (text) =>
  text.replace(/(X-Amz-(?:Security-Token|Signature|Credential))=[^&"\\]*/g, "$1=REDACTED");

export const fixtureName = (body) => {
  const { operationName, variables } = JSON.parse(body);
  const { product_area, product_feature, ...stable } = variables || {};
  const digest = createHash("sha256").update(JSON.stringify(stable)).digest("hex").slice(0, 12);
  return `${operationName}-${stable.handle || "x"}-${digest}.json`;
};

const originalFetch = globalThis.fetch;
globalThis.document = { querySelector: () => null, querySelectorAll: () => [] };
globalThis.location = { protocol: "https:", hostname: "hackerone.com", origin: "https://hackerone.com", href: "https://hackerone.com/" };

globalThis.fetch = async (url, init = {}) => {
  const body = String(init.body || "");
  requests.push({ url, init, body: body ? JSON.parse(body) : null });
  const file = fixtureDir + fixtureName(body);

  if (responder && !RECORD) {
    const { operationName, variables } = JSON.parse(body);
    const recorded = async (handle) => JSON.parse(await readFile(
      fixtureDir + fixtureName(JSON.stringify({ operationName: "ProgramExporter", variables: { handle, size: 500, from: 0 } })), "utf8"));
    const synthetic = await responder(operationName, variables, recorded);
    if (synthetic !== undefined) {
      return new Response(JSON.stringify(synthetic), { status: 200, headers: { "content-type": "application/json" } });
    }
  }

  if (RECORD) {
    const response = await originalFetch("https://hackerone.com/graphql", {
      method: "POST",
      headers: { accept: "application/json", "content-type": "application/json" },
      body,
    });
    const text = redact(await response.text());
    await mkdir(fixtureDir, { recursive: true });
    await writeFile(file, text);
    return new Response(text, { status: response.status, headers: { "content-type": "application/json" } });
  }

  let text;
  try {
    text = await readFile(file, "utf8");
  } catch {
    throw new Error(`No fixture for ${fixtureName(body)}. Re-record with H1_RECORD=1.`);
  }
  return new Response(text, { status: 200, headers: { "content-type": "application/json" } });
};

export async function loadAdapter() {
  const source = await readFile(new URL("../platforms/hackerone.js", import.meta.url), "utf8");
  const mod = await import(`data:text/javascript;base64,${Buffer.from(source).toString("base64")}`);
  return mod.default;
}

export async function extract(adapter, handle) {
  globalThis.chrome = {
    scripting: {
      async executeScript(options) {
        return [{ result: await options.func(...options.args) }];
      },
    },
  };
  return adapter.extract({ tabId: 1, url: `https://hackerone.com/${handle}?type=team` });
}
