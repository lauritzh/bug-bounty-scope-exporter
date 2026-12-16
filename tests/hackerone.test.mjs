// HackerOne extractor tests.
//
// Fixtures in tests/fixtures/hackerone were recorded from the public programs
// https://hackerone.com/security and https://hackerone.com/amazonvrp. Refresh
// them with: H1_RECORD=1 node tests/hackerone.test.mjs
import assert from "node:assert/strict";
import { RECORD, extract, fixtureName, loadAdapter, requests, resetRequests, setResponder } from "./hackerone.harness.mjs";
import { readdir, readFile } from "node:fs/promises";

const load = async (path) => {
  const source = await readFile(new URL(path, import.meta.url), "utf8");
  return import(`data:text/javascript;base64,${Buffer.from(source).toString("base64")}`);
};
const { toMarkdown, exportScope } = await load("../lib/exporters.js");
const { attachCapture, buildCapture, fingerprintScope } = await load("../lib/provenance.js");

const adapter = await loadAdapter();

// --- routing -------------------------------------------------------------
assert.equal(adapter.matches("https://hackerone.com/security?type=team"), true);
assert.equal(adapter.matches("https://hackerone.com/amazonvrp?type=team"), true);
assert.equal(adapter.matches("https://hackerone.com/hacktivity"), false);
assert.equal(adapter.matches("https://example.com/security"), false);

// --- recorded public programs -------------------------------------------
const programs = {
  security: { total: 34, inScope: 26 },
  amazonvrp: { total: 130, inScope: 120 },
};

const scopes = {};
for (const [handle, expected] of Object.entries(programs)) {
  resetRequests();
  const scope = await extract(adapter, handle);
  scopes[handle] = scope;

  assert.equal(scope.platform, "hackerone", handle);
  assert.equal(scope.program.handle, handle);
  assert.equal(scope.program.url, `https://hackerone.com/${handle}`);
  assert.equal(scope.capture.source.method, "first-party-api");
  assert.equal(scope.capture.source.endpoint, "https://hackerone.com/graphql");

  // Every asset the API reports is exported exactly once, split by eligibility.
  assert.equal(scope.inScope.length + scope.outOfScope.length, expected.total, `${handle} total`);
  assert.equal(scope.inScope.length, expected.inScope, `${handle} in scope`);
  assert.equal(new Set(scope.inScope.map((a) => a.asset)).size, scope.inScope.length);
  for (const asset of [...scope.inScope, ...scope.outOfScope]) {
    assert.ok(asset.asset && asset.type, `${handle}: asset and type present`);
  }
  for (const asset of scope.inScope) {
    assert.equal(typeof asset.eligibleForBounty, "boolean");
  }

  // Assets are sorted so repeated exports diff cleanly.
  const names = scope.inScope.map((a) => a.asset);
  assert.deepEqual(names, [...names].sort((a, b) =>
    a.localeCompare(b, "en", { sensitivity: "base" }) || (a < b ? -1 : a > b ? 1 : 0)));

  // Neither program uses reward groups: no group lookups, no group data.
  assert.equal(requests.filter((r) => r.body.operationName === "ScopeGroupExporter").length, 0);
  assert.ok(scope.inScope.every((a) => !a.group));
  assert.ok(!scope.notes.some((n) => /reward group/.test(n)));

  // Rewards.
  assert.ok(scope.rewards.rows.length > 0, `${handle} reward rows`);
  assert.ok(scope.rewards.rows.every((row) => Object.values(row.amounts).some((v) => v !== null)));

  // Policy attachments carry an ID, and a presigned link with a computed expiry.
  assert.ok(scope.attachments.length > 0);
  for (const attachment of scope.attachments) {
    assert.match(attachment.id, /^F\d+$/);
    assert.ok(attachment.fileName);
    assert.match(attachment.url, /^https:\/\/[^/]+\.amazonaws\.com\//);
    const params = new URL(attachment.url).searchParams;
    const start = params.get("X-Amz-Date");
    const lifetime = Number(params.get("X-Amz-Expires"));
    const expected = new Date(Date.UTC(
      +start.slice(0, 4), +start.slice(4, 6) - 1, +start.slice(6, 8),
      +start.slice(9, 11), +start.slice(11, 13), +start.slice(13, 15),
    ) + lifetime * 1000).toISOString();
    assert.equal(attachment.urlExpiresAt, expected);
  }
}

assert.equal(scopes.security.attachments[0].id, "F285265");
assert.equal(scopes.security.attachments[0].fileName, "hacktheplanet.gif");
assert.match(scopes.amazonvrp.attachments[0].id, /^F6626162$/);

// --- markdown and fingerprint on real data ------------------------------
for (const [handle, scope] of Object.entries(scopes)) {
  const capture = await buildCapture(scope, {
    sourceUrl: `https://hackerone.com/${handle}`,
    exporterVersion: "9.9.9",
    now: new Date("2026-12-16T08:00:00Z"),
  });
  const withCapture = attachCapture(scope, capture);
  const markdown = toMarkdown(withCapture);

  assert.match(markdown, /\| Exporter version \| 9\.9\.9 \|/);
  assert.match(markdown, /## Policy Attachments/);
  assert.match(markdown, /\| ID \| File \| Content Type/);
  assert.match(markdown, /\[download\]\[p1\]/);
  assert.match(markdown, /^\[p1\]: https:\/\/.+amazonaws\.com/m);
  assert.match(markdown, /temporary presigned URLs/);
  // Presigned URLs stay out of the table itself.
  for (const line of markdown.split("\n").filter((l) => l.startsWith("|"))) {
    assert.doesNotMatch(line, /X-Amz-/, "no long URLs inside table rows");
  }
  // No groups: the legacy reward table layout is kept.
  assert.match(markdown, /\| Group \| Asset \| Low \| Medium \| High \| Critical \|/);
  assert.doesNotMatch(markdown, /\| Assets \|/);

  // The fingerprint ignores link signatures and asset order, but not content.
  const resigned = structuredClone(scope);
  for (const a of resigned.attachments) a.url = a.url.replace(/X-Amz-Date=\d+T\d+Z/, "X-Amz-Date=20300101T000000Z");
  resigned.inScope.reverse();
  assert.equal((await fingerprintScope(resigned)).overall, (await fingerprintScope(scope)).overall);

  const changed = structuredClone(scope);
  changed.inScope[0].eligibleForBounty = !changed.inScope[0].eligibleForBounty;
  assert.notEqual((await fingerprintScope(changed)).sections.assets, (await fingerprintScope(scope)).sections.assets);

  const swapped = structuredClone(scope);
  swapped.attachments[0].fileSize += 1;
  assert.notEqual((await fingerprintScope(swapped)).sections.policy, (await fingerprintScope(scope)).sections.policy);

  assert.ok(exportScope(withCapture, "json").includes('"urlExpiresAt"'));
}

// --- real program with reward groups: https://hackerone.com/common_codes ----
{
  resetRequests();
  const scope = await extract(adapter, "common_codes");
  assert.equal(scope.inScope.length, 12);
  assert.equal(scope.outOfScope.length, 3);

  // Expected membership comes straight from the recorded program and group
  // responses, independent of the extractor's own bookkeeping.
  const fixtureDir = new URL("./fixtures/hackerone/", import.meta.url);
  const readJson = async (name) => JSON.parse(await readFile(new URL(name, fixtureDir), "utf8"));
  const files = await readdir(fixtureDir);
  const program = (await readJson(files.find((f) => f.startsWith("ProgramExporter-common_codes")))).data.team;
  assert.equal(program.scope_and_rewards_groups_enabled, true);
  const rows = program.bounty_table.bounty_table_rows.nodes.filter((row) => row.name);
  assert.deepEqual(rows.map((row) => row.name).sort(), ["First Tier", "Second Tier"]);

  const groupRequests = requests.filter((r) => r.body.operationName === "ScopeGroupExporter");
  assert.deepEqual(groupRequests.map((r) => r.body.variables.rowId).sort(),
    rows.map((row) => Number(row._id)).sort());

  const expected = new Map();
  for (const request of groupRequests) {
    // Each lookup is answered by the recording named after its own request.
    const payload = await readJson(fixtureName(JSON.stringify(request.body)));
    for (const node of payload.data.team.structured_scopes_search.nodes) {
      assert.ok(!expected.has(node.identifier), "an asset is in one group only");
      expected.set(node.identifier, request.body.variables.rowId);
    }
  }
  assert.equal(expected.size, 12, "every in-scope asset belongs to exactly one group");

  const nameByRow = new Map(rows.map((row) => [Number(row._id), row.name]));
  for (const asset of scope.inScope) {
    assert.equal(asset.group, nameByRow.get(expected.get(asset.asset)), `${asset.asset} group`);
  }
  const counts = scope.inScope.reduce((acc, a) => ({ ...acc, [a.group]: (acc[a.group] || 0) + 1 }), {});
  assert.deepEqual(counts, { "First Tier": 6, "Second Tier": 6 });
  assert.ok(!scope.notes.some((n) => /no reward group/.test(n)), "nothing is ungrouped");

  // Sorted in reward-table order, then by name.
  const order = new Map(program.bounty_table.bounty_table_rows.nodes.filter((r) => r.name).map((r, i) => [r.name, i]));
  const keys = scope.inScope.map((a) => order.get(a.group));
  assert.deepEqual(keys, [...keys].sort((a, b) => a - b));

  const capture = await buildCapture(scope, { sourceUrl: "https://hackerone.com/common_codes/policy_scopes" });
  const markdown = toMarkdown(attachCapture(scope, capture));
  assert.match(markdown, /\| Scope And Rewards Groups Enabled \| Yes \|/);
  assert.match(markdown, /\| Asset \| Type \| Group \| Bounty \|/);
  assert.match(markdown, /\| Group \| Assets \| Low \| Medium \| High \| Critical \|/);
  assert.match(markdown, /\| First Tier \| 6 \|/);
  assert.match(markdown, /\| Second Tier \| 6 \|/);
}

if (RECORD) {
  console.log("Fixtures re-recorded; skipping synthetic scenarios.");
  process.exit(0);
}

// --- reward groups (synthetic, derived from the recorded `security` data) --
const baseTeam = async (recorded) => {
  const payload = await recorded("security");
  const team = structuredClone(payload.data.team);
  team.scope_and_rewards_groups_enabled = true;
  const rows = team.bounty_table.bounty_table_rows.nodes;
  rows[0].name = "Tier 1 Bounty Table";
  rows[1].name = "Standard Bounty Table";
  return { payload, team, rows };
};

{
  // Tier 1 gets two assets, Standard the next three; everything else is ungrouped.
  let tier1 = [];
  let standard = [];
  setResponder(async (operation, variables, recorded) => {
    const { payload, team, rows } = await baseTeam(recorded);
    const eligible = team.structured_scopes.nodes.filter((n) => n.eligible_for_submission);
    tier1 = eligible.slice(0, 2).map((n) => n.identifier);
    standard = eligible.slice(2, 5).map((n) => n.identifier);
    if (operation === "ProgramExporter") return { data: { team } };
    if (operation === "ScopeGroupExporter") {
      const members = variables.rowId === Number(rows[0]._id) ? tier1 : variables.rowId === Number(rows[1]._id) ? standard : [];
      return {
        data: { team: { structured_scopes_search: {
          total_count: members.length,
          nodes: members.map((identifier) => ({ identifier })),
        } } },
      };
    }
    return undefined;
  });

  resetRequests();
  const scope = await extract(adapter, "security");
  const groupRequests = requests.filter((r) => r.body.operationName === "ScopeGroupExporter");
  assert.equal(groupRequests.length, 2, "one lookup per named reward row");
  assert.ok(groupRequests.every((r) => Number.isInteger(r.body.variables.rowId)));

  const byGroup = (name) => scope.inScope.filter((a) => a.group === name).map((a) => a.asset);
  assert.deepEqual(byGroup("Tier 1 Bounty Table").sort(), [...tier1].sort());
  assert.deepEqual(byGroup("Standard Bounty Table").sort(), [...standard].sort());
  const ungrouped = scope.inScope.filter((a) => !a.group);
  assert.equal(ungrouped.length, 26 - 5);
  assert.ok(scope.notes.some((n) => /21 in-scope assets belong to no reward group/.test(n)));

  // Sorted by reward-table order: Tier 1, then Standard, then ungrouped.
  const ranks = scope.inScope.map((a) => a.group === "Tier 1 Bounty Table" ? 0 : a.group === "Standard Bounty Table" ? 1 : 2);
  assert.deepEqual(ranks, [...ranks].sort((a, b) => a - b));

  const markdown = toMarkdown(attachCapture(scope, await buildCapture(scope, { sourceUrl: "https://hackerone.com/security" })));
  assert.match(markdown, /\| Asset \| Type \| Group \| Bounty \|/);
  assert.match(markdown, /\| Group \| Asset \| Assets \| Low \| Medium \| High \| Critical \|/);
  assert.match(markdown, /\| Tier 1 Bounty Table \| `?[^|]*`? \| 2 \|/);
  assert.match(markdown, /\| Standard Bounty Table \| `?[^|]*`? \| 3 \|/);

  // Group membership is part of the fingerprint.
  const regrouped = structuredClone(scope);
  regrouped.inScope.find((a) => a.group === "Tier 1 Bounty Table").group = "Standard Bounty Table";
  assert.notEqual((await fingerprintScope(regrouped)).sections.assets, (await fingerprintScope(scope)).sections.assets);
}

{
  // A failed group lookup must not fail the export, and must be disclosed.
  setResponder(async (operation, variables, recorded) => {
    const { team } = await baseTeam(recorded);
    if (operation === "ProgramExporter") return { data: { team } };
    if (operation === "ScopeGroupExporter") return { errors: [{ message: "boom" }] };
    return undefined;
  });
  const scope = await extract(adapter, "security");
  assert.equal(scope.inScope.length, 26);
  assert.ok(scope.inScope.every((a) => !a.group));
  assert.ok(scope.notes.some((n) => /group membership could not be fully retrieved/.test(n)));
}

{
  // Asset attachments are exported with IDs and expiry, and counted in the fingerprint.
  setResponder(async (operation, variables, recorded) => {
    if (operation !== "ProgramExporter") return undefined;
    const payload = await recorded("security");
    const team = structuredClone(payload.data.team);
    const target = team.structured_scopes.nodes.find((n) => n.eligible_for_submission);
    target.attachments = [{
      _id: "123456", file_name: "creds.txt", file_size: 12, content_type: "text/plain",
      expiring_url: "https://bucket.s3.amazonaws.com/k/creds.txt?X-Amz-Date=20261216T080000Z&X-Amz-Expires=600&X-Amz-Signature=REDACTED",
    }];
    return { data: { team } };
  });
  const scope = await extract(adapter, "security");
  const entry = scope.inScope.find((a) => a.attachments?.length);
  assert.deepEqual(entry.attachments[0], {
    id: "F123456", fileName: "creds.txt", fileSize: 12, contentType: "text/plain",
    url: "https://bucket.s3.amazonaws.com/k/creds.txt?X-Amz-Date=20261216T080000Z&X-Amz-Expires=600&X-Amz-Signature=REDACTED",
    urlExpiresAt: "2026-12-16T08:10:00.000Z",
  });
  const markdown = toMarkdown(attachCapture(scope, await buildCapture(scope, { sourceUrl: "https://hackerone.com/security" })));
  assert.match(markdown, /## Scope Asset Attachments/);
  assert.match(markdown, /^\[a1\]: https:\/\/bucket\.s3\.amazonaws\.com/m);
  const without = structuredClone(scope);
  delete without.inScope.find((a) => a.attachments?.length).attachments;
  assert.notEqual((await fingerprintScope(without)).sections.assets, (await fingerprintScope(scope)).sections.assets);
}

{
  // Scopes larger than one page are fetched completely.
  setResponder(async (operation, variables, recorded) => {
    const payload = await recorded("security");
    const team = structuredClone(payload.data.team);
    const make = (from, count) => Array.from({ length: count }, (_, i) => ({
      asset_type: "URL", identifier: `host-${String(from + i).padStart(4, "0")}.example.com`,
      eligible_for_submission: true, eligible_for_bounty: true, instruction: "", cvss_score: "critical", attachments: [],
    }));
    if (operation === "ProgramExporter") {
      team.structured_scopes = { total_count: 620, nodes: make(0, variables.size) };
      return { data: { team } };
    }
    if (operation === "ScopeExporter") {
      return { data: { team: { structured_scopes: { total_count: 620, nodes: make(variables.from, 620 - variables.from) } } } };
    }
    return undefined;
  });
  const scope = await extract(adapter, "security");
  assert.equal(scope.inScope.length, 620);
}

{
  // API failure with no page to fall back on is reported, not swallowed.
  setResponder(async () => ({ errors: [{ message: "nope" }] }));
  await assert.rejects(extract(adapter, "security"), /could not provide this scope|not an available/i);
}

console.log("HackerOne extraction, groups, attachments, ordering, and fingerprint tests passed.");
