function text(value) {
  return value === null || value === undefined ? "" : String(value);
}

function escapeMarkdown(value) {
  return text(value)
    .replace(/\r?\n/g, " ")
    .replace(/([\\`*_\[\]<>])/g, "\\$1");
}

function escapeTableCell(value) {
  return text(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\|/g, "&#124;")
    .replace(/`/g, "&#96;")
    .replace(/\r?\n/g, "<br>");
}

function inlineCode(value) {
  const content = text(value)
    .replace(/\r?\n/g, " ")
    .replace(/\\/g, "\\\\")
    .replace(/\|/g, "\\|");
  const longestRun = Math.max(0, ...Array.from(content.matchAll(/`+/g), (match) => match[0].length));
  const fence = "`".repeat(longestRun + 1);
  const padding = /^`|`$|^ | $/.test(content) ? " " : "";
  return `${fence}${padding}${content}${padding}${fence}`;
}

function bountyLabel(value) {
  if (value === true) return "Yes";
  if (value === false) return "No";
  return "";
}

function humanizeKey(value) {
  return text(value)
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .replace(/^./, (character) => character.toUpperCase());
}

function displayValue(value) {
  if (value === true) return "Yes";
  if (value === false) return "No";
  return text(value);
}

function flattenMetadata(value, prefix = "", rows = []) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return rows;
  for (const [key, child] of Object.entries(value)) {
    const label = prefix ? `${prefix} — ${humanizeKey(key)}` : humanizeKey(key);
    if (child && typeof child === "object" && !Array.isArray(child)) {
      flattenMetadata(child, label, rows);
    } else if (Array.isArray(child) && child.length > 0 && child.every((item) =>
      item === null || ["string", "number", "boolean"].includes(typeof item))) {
      rows.push([label, child.map(displayValue).join(", ")]);
    } else if (child !== null && child !== undefined && child !== "" && !Array.isArray(child)) {
      rows.push([label, displayValue(child)]);
    }
  }
  return rows;
}

function addMetadataSection(lines, title, value, level = 2) {
  const rows = flattenMetadata(value);
  if (rows.length === 0) return;
  lines.push(`${"#".repeat(level)} ${title}`, "", "| Field | Value |", "|---|---|");
  for (const [label, fieldValue] of rows) {
    lines.push(`| ${escapeTableCell(label)} | ${escapeTableCell(fieldValue)} |`);
  }
  lines.push("");
}

function addTextSection(lines, title, value, level = 3) {
  const content = text(value).trim();
  if (!content) return;
  lines.push(`${"#".repeat(level)} ${title}`, "", content, "");
}

function addListSection(lines, title, values, level = 3) {
  if (!Array.isArray(values) || values.length === 0) return;
  lines.push(`${"#".repeat(level)} ${title}`, "");
  for (const value of values) {
    lines.push(`- ${escapeMarkdown(value)}`);
  }
  lines.push("");
}

function addGuidelines(lines, guidelines = {}) {
  const hasGuidelines = flattenMetadata(guidelines).length > 0 ||
    (guidelines.platformStandardsExclusions?.length || 0) > 0 ||
    (guidelines.exemplaryStandardsExclusions?.length || 0) > 0 ||
    (guidelines.scopeExclusions?.length || 0) > 0;
  if (!hasGuidelines) return;

  lines.push("## Guidelines", "");
  addTextSection(lines, "Policy", guidelines.policy);
  addTextSection(lines, "Scope Description", guidelines.scopeDescription);
  addTextSection(lines, "Out-of-Scope Guidance", guidelines.outOfScopeDescription);
  addTextSection(lines, "FAQ", guidelines.faq);
  addTextSection(lines, "Severity Assessment", guidelines.severityAssessment);
  addTextSection(lines, "Introduction", guidelines.introduction);
  addTextSection(lines, "Disclosure", guidelines.disclosure);
  addTextSection(lines, "Account Access", guidelines.accountAccess);
  addListSection(lines, "Qualifying Vulnerabilities", guidelines.qualifyingVulnerabilities);
  addListSection(lines, "Non-Qualifying Vulnerabilities", guidelines.nonQualifyingVulnerabilities);
  addMetadataSection(lines, "Testing Requirements", guidelines.testingRequirements, 3);

  const {
    policy,
    scopeDescription,
    outOfScopeDescription,
    faq,
    severityAssessment,
    introduction,
    disclosure,
    accountAccess,
    qualifyingVulnerabilities,
    nonQualifyingVulnerabilities,
    testingRequirements,
    platformStandardsExclusions = [],
    exemplaryStandardsExclusions = [],
    scopeExclusions = [],
    ...declarations
  } = guidelines;
  addMetadataSection(lines, "Declarations", declarations, 3);

  if (platformStandardsExclusions.length > 0) {
    lines.push("### Platform Standards Exclusions", "", "| Standard | Justification |", "|---|---|");
    for (const exclusion of platformStandardsExclusions) {
      lines.push(`| ${escapeTableCell(exclusion.standard)} | ${escapeTableCell(exclusion.justification)} |`);
    }
    lines.push("");
  }

  if (exemplaryStandardsExclusions.length > 0) {
    lines.push("### Exemplary Standards Exclusions", "");
    for (const exclusion of exemplaryStandardsExclusions) {
      lines.push(`- ${escapeMarkdown(exclusion)}`);
    }
    lines.push("");
  }

  if (scopeExclusions.length > 0) {
    lines.push("### Scope Exclusions", "", "| Category | Details | Added |", "|---|---|---|");
    for (const exclusion of scopeExclusions) {
      lines.push(
        `| ${escapeTableCell(exclusion.category)} | ${escapeTableCell(exclusion.details)} | ${escapeTableCell(exclusion.createdAt)} |`,
      );
    }
    lines.push("");
  }
}

function formatReward(row, severity, currency) {
  const maximum = row.amounts?.[severity];
  const minimum = row.amounts?.[`${severity}Minimum`];
  if (maximum === null || maximum === undefined) return "";
  const amount = minimum !== null && minimum !== undefined && minimum !== maximum
    ? `${minimum}–${maximum}`
    : String(maximum);
  return currency ? `${amount} ${currency}` : amount;
}

function addRewards(lines, rewards = {}, inScope = []) {
  const { rows = [], tiers = [], description, ...summary } = rewards;
  const hasSummary = flattenMetadata(summary).length > 0;
  if (!description && !hasSummary && rows.length === 0 && tiers.length === 0) return;

  lines.push("## Rewards", "");
  addTextSection(lines, "Reward Guidance", description);
  addMetadataSection(lines, "Reward Metadata", summary, 3);

  if (rows.length > 0) {
    const groupCounts = new Map();
    for (const entry of inScope) {
      for (const name of text(entry.group).split(", ").filter(Boolean)) {
        groupCounts.set(name, (groupCounts.get(name) || 0) + 1);
      }
    }
    const showCount = groupCounts.size > 0;
    const showAsset = rows.some((row) => row.asset) || !showCount;
    const headers = ["Group", ...(showAsset ? ["Asset"] : []), ...(showCount ? ["Assets"] : []), "Low", "Medium", "High", "Critical"];
    lines.push("### Reward Table", "", `| ${headers.join(" | ")} |`, `|${headers.map(() => "---").join("|")}|`);
    for (const row of rows) {
      const cells = [
        escapeTableCell(row.name),
        ...(showAsset ? [row.asset ? inlineCode(row.asset) : ""] : []),
        ...(showCount ? [row.name ? String(groupCounts.get(row.name) || 0) : ""] : []),
        ...["low", "medium", "high", "critical"].map((severity) =>
          escapeTableCell(formatReward(row, severity, rewards.currency))),
      ];
      lines.push(`| ${cells.join(" | ")} |`);
    }
    lines.push("");
  }

  if (tiers.length > 0) {
    lines.push(
      "### Bounty Tiers",
      "",
      "| Tier | CVSS Score | Minimum | Maximum |",
      "|---|---|---|---|",
    );
    for (const tier of tiers) {
      const ranges = Array.isArray(tier.ranges) ? tier.ranges : [];
      if (ranges.length === 0) {
        lines.push(`| ${escapeTableCell(tier.tier)} |  |  |  |`);
        continue;
      }
      for (const range of ranges) {
        const score = range.minScore === null || range.minScore === undefined
          ? ""
          : `${range.minScore}${range.maxScore === null || range.maxScore === undefined ? "" : `–${range.maxScore}`}`;
        const minimum = range.minBounty === null || range.minBounty === undefined
          ? ""
          : `${range.minBounty}${range.currency ? ` ${range.currency}` : ""}`;
        const maximum = range.maxBounty === null || range.maxBounty === undefined
          ? ""
          : `${range.maxBounty}${range.currency ? ` ${range.currency}` : ""}`;
        lines.push(
          `| ${escapeTableCell(tier.tier)} | ${escapeTableCell(score)} | ${escapeTableCell(minimum)} | ${escapeTableCell(maximum)} |`,
        );
      }
    }
    lines.push("");
  }
}

function addAttachmentTable(lines, title, attachments, { leading = null, prefix = "f" } = {}) {
  const withLinks = attachments.some((attachment) => attachment.url);
  const includeSection = attachments.some((attachment) => attachment.section);
  const includeId = attachments.some((attachment) => attachment.id);
  const headers = ["File", "Content Type", "Size (bytes)"];
  if (includeId) headers.unshift("ID");
  if (includeSection) headers.unshift("Section");
  if (leading) headers.unshift(leading.heading);
  if (withLinks) headers.push("Download", "Link Expires");
  lines.push(title, "", `| ${headers.join(" | ")} |`, `|${headers.map(() => "---").join("|")}|`);
  const definitions = [];
  attachments.forEach((attachment, index) => {
    const cells = [attachment.fileName, attachment.contentType, attachment.fileSize];
    if (includeId) cells.unshift(attachment.id);
    if (includeSection) cells.unshift(attachment.section);
    const escaped = cells.map(escapeTableCell);
    if (leading) escaped.unshift(leading.value(attachment));
    if (withLinks) {
      // Reference-style links keep the 2 KB presigned URLs out of the table.
      const label = `${prefix}${index + 1}`;
      if (attachment.url) {
        const url = plainUrl(attachment.url).replace(/\(/g, "%28").replace(/\)/g, "%29");
        definitions.push(`[${label}]: ${url}`);
        escaped.push(`[download][${label}]`);
      } else {
        escaped.push("");
      }
      escaped.push(escapeTableCell(attachment.urlExpiresAt));
    }
    lines.push(`| ${escaped.join(" | ")} |`);
  });
  lines.push("");
  if (withLinks) {
    lines.push(
      "Download links are temporary presigned URLs that work without signing in. They expire at the time shown" +
        " (typically one hour after retrieval) and grant access to this program's files to anyone holding them," +
        " so do not share this export publicly. Re-export for fresh links.",
      "",
      ...definitions,
      "",
    );
  }
}

function addAttachments(lines, attachments = []) {
  if (attachments.length === 0) return;
  addAttachmentTable(lines, "## Policy Attachments", attachments, { prefix: "p" });
}

function addAssetAttachments(lines, scope) {
  const rows = [];
  for (const entry of [...(scope.inScope || []), ...(scope.outOfScope || [])]) {
    for (const attachment of entry.attachments || []) rows.push({ ...attachment, asset: entry.asset });
  }
  if (rows.length === 0) return;
  addAttachmentTable(lines, "## Scope Asset Attachments", rows, {
    leading: { heading: "Asset", value: (row) => inlineCode(row.asset) },
    prefix: "a",
  });
}

function plainUrl(value) {
  return text(value)
    .replace(/\r?\n/g, "")
    .replace(/</g, "%3C")
    .replace(/>/g, "%3E");
}

const sectionLabels = [
  ["assets", "Assets fingerprint"],
  ["policy", "Policy fingerprint"],
  ["rewards", "Rewards fingerprint"],
  ["program", "Program state fingerprint"],
];

const sectionNames = {
  assets: "the scope assets",
  policy: "the policy text and attachments",
  rewards: "the rewards",
  program: "the program state",
};

const updateLabels = {
  latest: "Latest platform change",
  policy: "Policy updated",
  scope: "Scope updated",
  assets: "Assets updated",
  rewards: "Rewards updated",
  declarations: "Declarations updated",
  program: "Program updated",
  inScope: "In-scope guidance updated",
  outOfScope: "Out-of-scope guidance updated",
  faq: "FAQ updated",
  severityAssessment: "Severity assessment updated",
  rulesOfEngagement: "Rules of engagement updated",
};

function listPhrase(values) {
  if (values.length <= 1) return values[0] || "";
  return `${values.slice(0, -1).join(", ")} and ${values[values.length - 1]}`;
}

function addCapture(lines, capture) {
  if (!capture || typeof capture !== "object") return;

  const rows = [];
  if (capture.retrievedAt) rows.push(["Retrieved at", capture.retrievedAt]);
  if (capture.retrievedFrom) rows.push(["Retrieved from", plainUrl(capture.retrievedFrom)]);
  if (capture.source?.description || capture.source?.method) {
    const method = [capture.source.description, capture.source.method ? `(${capture.source.method})` : ""]
      .filter(Boolean)
      .join(" ");
    rows.push(["Retrieved via", method]);
  }
  if (capture.source?.endpoint) rows.push(["Retrieval endpoint", plainUrl(capture.source.endpoint)]);
  if (capture.exporterVersion) rows.push(["Exporter version", capture.exporterVersion]);
  if (capture.source?.complete === false) rows.push(["Coverage", "Partial — see notes"]);

  const updates = capture.platformUpdatedAt && typeof capture.platformUpdatedAt === "object"
    ? capture.platformUpdatedAt
    : {};
  const { latest, ...sections } = updates;
  if (latest) rows.push([updateLabels.latest, latest]);
  for (const [key, value] of Object.entries(sections)) {
    if (value) rows.push([updateLabels[key] || `${humanizeKey(key)} updated`, value]);
  }

  const fingerprint = capture.fingerprint;
  if (fingerprint?.overall) {
    const algorithm = fingerprint.algorithm || "sha-256";
    rows.push([`Content fingerprint (${algorithm})`, fingerprint.overall]);
    for (const [key, label] of sectionLabels) {
      const sectionDigest = fingerprint.sections?.[key];
      if (sectionDigest === undefined) continue;
      rows.push([label, sectionDigest || "Not captured"]);
    }
  }
  if (fingerprint?.counts) {
    rows.push(["In-scope assets", fingerprint.counts.inScope]);
    rows.push(["Out-of-scope assets", fingerprint.counts.outOfScope]);
  }

  if (rows.length === 0) return;

  lines.push("## Snapshot", "", "| Field | Value |", "|---|---|");
  for (const [label, value] of rows) {
    lines.push(`| ${escapeTableCell(label)} | ${escapeTableCell(value)} |`);
  }
  lines.push("");

  if (!fingerprint?.overall) return;

  const missing = Array.isArray(fingerprint.coverage?.missing) ? fingerprint.coverage.missing : [];
  lines.push(
    "Scope and policy can change at any time. Re-export and compare the fingerprints above to detect a change." +
    " They cover the scope assets, the policy text and its attachments, the rewards, and the program state," +
    " and ignore counters, identifiers, ordering, whitespace, and platform timestamps.",
    "",
  );

  if (fingerprint.coverage?.complete === false) {
    const uncaptured = missing.map((section) => sectionNames[section] || section);
    lines.push(
      `**This snapshot is incomplete.** ${uncaptured.length > 0
        ? `It does not contain ${listPhrase(uncaptured)}.`
        : "Part of the program could not be retrieved."}` +
      " The fingerprints above therefore cover only what was retrieved, and an unchanged fingerprint does not rule" +
      " out a change to content this export could not read. Re-export from the live program page before relying on it.",
      "",
    );
    return;
  }

  if (missing.length > 0) {
    lines.push(
      `This program declares no ${listPhrase(missing.map((section) => sectionNames[section] || section))},` +
      " so those fingerprints are empty.",
      "",
    );
    return;
  }

  lines.push(
    "An unchanged overall fingerprint means the content covered above is unchanged.",
    "",
  );
}

function scopeColumns(entries, inScope) {
  const columns = [
    { heading: "Asset", value: (entry) => inlineCode(entry.asset), escaped: true },
    { heading: "Type", value: (entry) => entry.type },
  ];
  const optional = [
    { heading: "Group", key: "group", value: (entry) => entry.group },
    { heading: "Tier", key: "bountyTier", value: (entry) => entry.bountyTier },
    { heading: "Reward Grid", key: "rewardGrid", value: (entry) => entry.rewardGrid },
  ];
  for (const column of optional) {
    if (entries.some((entry) => entry[column.key])) columns.push(column);
  }
  if (inScope) {
    columns.push(
      { heading: "Bounty", value: (entry) => bountyLabel(entry.eligibleForBounty), escaped: true },
      { heading: "Max Severity", value: (entry) => entry.maxSeverity },
    );
  }
  if (entries.some((entry) => Array.isArray(entry.requiredSkills) && entry.requiredSkills.length > 0)) {
    columns.push({ heading: "Required Skills", value: (entry) => entry.requiredSkills?.join(", ") || "" });
  }
  if (entries.some((entry) => entry.source)) {
    columns.push({ heading: "Source", value: (entry) => entry.source });
  }
  if (entries.some((entry) => entry.reportCount !== null && entry.reportCount !== undefined)) {
    columns.push({ heading: "Reports", value: (entry) => entry.reportCount });
  }
  columns.push({ heading: "Notes", value: (entry) => entry.instruction });
  return columns;
}

function addScopeTable(lines, title, entries, inScope) {
  const columns = scopeColumns(entries, inScope);
  lines.push(
    `## ${title}`,
    "",
    `| ${columns.map((column) => column.heading).join(" | ")} |`,
    `|${columns.map(() => "---").join("|")}|`,
  );
  for (const entry of entries) {
    const cells = columns.map((column) => {
      const value = column.value(entry);
      return column.escaped ? value : escapeTableCell(value);
    });
    lines.push(`| ${cells.join(" | ")} |`);
  }
  if (entries.length === 0) {
    lines.push(`| ${columns.map(() => "").join(" | ")} |`);
  }
}

function addInScope(lines, entries) {
  addScopeTable(lines, "In Scope", entries, true);
}

function addOutOfScope(lines, entries) {
  addScopeTable(lines, "Out of Scope", entries, false);
}

export function toMarkdown(scope, { platformLabel = scope.platform, snapshot = true } = {}) {
  const title = scope.program.name || scope.program.handle || "Program Scope";
  const lines = [
    `# ${escapeMarkdown(title)}`,
    "",
    `Platform: ${escapeMarkdown(platformLabel)}`,
    `Program: ${plainUrl(scope.program.url)}`,
  ];
  if (scope.capture?.retrievedAt) {
    const from = scope.capture.retrievedFrom && scope.capture.retrievedFrom !== scope.program.url
      ? ` from ${inlineCode(plainUrl(scope.capture.retrievedFrom))}`
      : "";
    lines.push(`Retrieved: ${escapeMarkdown(scope.capture.retrievedAt)}${from}`);
  }
  lines.push("");

  if (snapshot) addCapture(lines, scope.capture);

  const { updatedAt, lastPolicyChangeAt, lastScopeChangeAt, lastUpdatedAt, ...metadata } = scope.metadata || {};
  // Platform timestamps are only redundant here while the Snapshot section carries them.
  const hasCapturedUpdates = snapshot && Object.keys(scope.capture?.platformUpdatedAt || {}).length > 0;
  addMetadataSection(lines, "Program Metadata", {
    website: scope.program.website,
    // The Snapshot section above is the single source of freshness.
    ...(hasCapturedUpdates ? metadata : scope.metadata),
  });
  addTextSection(lines, "About", scope.program.about, 2);
  addGuidelines(lines, scope.guidelines);

  addInScope(lines, scope.inScope);
  lines.push("");
  addOutOfScope(lines, scope.outOfScope);
  lines.push("");
  addRewards(lines, scope.rewards, scope.inScope);
  addAttachments(lines, scope.attachments);
  addAssetAttachments(lines, scope);

  if (scope.notes.length > 0) {
    lines.push("", "## Notes", "");
    for (const note of scope.notes) {
      lines.push(`- ${escapeMarkdown(note)}`);
    }
  }

  return `${lines.join("\n")}\n`;
}

export function toJSON(scope) {
  return JSON.stringify(scope, null, 2);
}

export function exportScope(scope, format, options) {
  return format === "json" ? toJSON(scope) : toMarkdown(scope, options);
}
