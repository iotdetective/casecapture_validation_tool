"use strict";

const VERSION = "0.1.0";
const SUPPORTED_MANIFEST_VERSIONS = new Set([3]);
const MAX_ENTRIES = 10000;
const MAX_UNCOMPRESSED_BYTES = 2 * 1024 * 1024 * 1024;
const td = new TextDecoder("utf-8", { fatal: false });
let currentReport = null;

const $ = id => document.getElementById(id);
const zipFileInput = $("zipFile");
const hashFileInput = $("hashFile");
const validateButton = $("validateButton");
const resetButton = $("resetButton");
const saveHtmlButton = $("saveHtmlButton");
const saveJsonButton = $("saveJsonButton");

function supportsNativeZip() {
  try {
    return typeof DecompressionStream === "function" &&
      !!new DecompressionStream("deflate-raw") &&
      !!crypto?.subtle?.digest;
  } catch {
    return false;
  }
}

$("compatibility").textContent = supportsNativeZip()
  ? "Browser compatibility check passed: native ZIP decompression and SHA-256 are available."
  : "This browser does not provide the required native ZIP decompression support. Use a current Chrome, Edge, or Firefox release.";
validateButton.disabled = !supportsNativeZip();

zipFileInput.addEventListener("change", () => {
  const zip = zipFileInput.files[0];
  if (!zip || hashFileInput.files.length) return;
  const siblingName = `${zip.name}.sha256.txt`;
  $("compatibility").textContent = `Selected ${zip.name}. If available, also select ${siblingName}.`;
});

resetButton.addEventListener("click", resetUi);
validateButton.addEventListener("click", runValidation);
saveHtmlButton.addEventListener("click", () => saveReport("html"));
saveJsonButton.addEventListener("click", () => saveReport("json"));

function resetUi() {
  zipFileInput.value = "";
  hashFileInput.value = "";
  currentReport = null;
  $("progressPanel").classList.add("hidden");
  $("resultsPanel").classList.add("hidden");
  saveHtmlButton.disabled = true;
  saveJsonButton.disabled = true;
  $("compatibility").textContent = supportsNativeZip()
    ? "Browser compatibility check passed: native ZIP decompression and SHA-256 are available."
    : "Required browser features are unavailable.";
}

function setProgress(value, text) {
  $("progressPanel").classList.remove("hidden");
  $("progress").value = value;
  $("progressText").textContent = text;
}

async function runValidation() {
  const zipFile = zipFileInput.files[0];
  if (!zipFile) {
    alert("Select a CaseCapture evidence ZIP first.");
    return;
  }
  validateButton.disabled = true;
  saveHtmlButton.disabled = true;
  saveJsonButton.disabled = true;
  $("resultsPanel").classList.add("hidden");
  try {
    setProgress(5, "Reading evidence ZIP…");
    currentReport = await validatePackage(zipFile, hashFileInput.files[0] || null);
  } catch (error) {
    currentReport = baseReport(zipFile);
    currentReport.overall_status = "unable_to_validate";
    currentReport.errors.push(error instanceof Error ? error.message : String(error));
    currentReport.completed_utc = new Date().toISOString();
  } finally {
    setProgress(100, "Validation complete.");
    renderReport(currentReport);
    validateButton.disabled = false;
    saveHtmlButton.disabled = false;
    saveJsonButton.disabled = false;
  }
}

function baseReport(zipFile) {
  return {
    validator: { name: "CaseCapture Package Validator", version: VERSION },
    started_utc: new Date().toISOString(), completed_utc: null,
    overall_status: "unable_to_validate",
    package: { filename: zipFile.name, size_bytes: zipFile.size, sha256: null },
    companion_checksum: { supplied: false, filename: null, expected_sha256: null, filename_in_file: null, status: "not_supplied" },
    manifest: { present: false, parse_status: "not_checked", integrity_status: "not_checked", expected_sha256: null, calculated_sha256: null },
    case: {}, capture: {}, tool: {},
    counts: { listed: 0, passed: 0, modified: 0, missing: 0, invalid: 0, unexpected: 0 },
    artifacts: [], unexpected_files: [], warnings: [], errors: []
  };
}

async function validatePackage(zipFile, checksumFile) {
  const report = baseReport(zipFile);
  const zipBytes = new Uint8Array(await zipFile.arrayBuffer());
  report.package.sha256 = await sha256(zipBytes);
  setProgress(15, "Inspecting ZIP structure…");

  const archive = parseZip(zipBytes);
  if (archive.entries.length > MAX_ENTRIES) throw new Error(`ZIP contains ${archive.entries.length} entries; maximum allowed is ${MAX_ENTRIES}.`);
  const totalUncompressed = archive.entries.reduce((n, e) => n + e.uncompressedSize, 0);
  if (totalUncompressed > MAX_UNCOMPRESSED_BYTES) throw new Error("ZIP declares more than 2 GiB of uncompressed data.");

  const duplicateNames = archive.duplicateNames;
  if (duplicateNames.length) report.errors.push(`Duplicate ZIP entry name(s): ${duplicateNames.join(", ")}`);
  for (const entry of archive.entries) {
    if (entry.encrypted) report.errors.push(`Encrypted ZIP entry is unsupported: ${entry.name}`);
    if (!isSafePath(entry.name)) report.errors.push(`Unsafe ZIP path: ${entry.name}`);
  }

  if (checksumFile) {
    report.companion_checksum.supplied = true;
    report.companion_checksum.filename = checksumFile.name;
    try {
      const parsed = parseChecksumFile(await checksumFile.text());
      report.companion_checksum.expected_sha256 = parsed.hash;
      report.companion_checksum.filename_in_file = parsed.filename;
      report.companion_checksum.status = parsed.hash === report.package.sha256 ? "pass" : "fail";
      if (parsed.filename && parsed.filename !== zipFile.name) report.warnings.push(`Checksum file names “${parsed.filename}”, but selected ZIP is “${zipFile.name}”.`);
      if (report.companion_checksum.status === "fail") report.errors.push("Complete ZIP SHA-256 does not match the selected companion checksum file.");
    } catch (error) {
      report.companion_checksum.status = "invalid";
      report.errors.push(`Companion checksum file could not be parsed: ${error.message}`);
    }
  }

  const byName = new Map(archive.entries.map(e => [e.name, e]));
  const manifestEntry = byName.get("manifest.json");
  if (!manifestEntry) throw new Error("manifest.json was not found at the ZIP root.");
  report.manifest.present = true;
  setProgress(25, "Reading manifest.json…");

  const manifestBytes = await extractEntry(zipBytes, manifestEntry);
  let manifest;
  try {
    manifest = JSON.parse(td.decode(manifestBytes));
    report.manifest.parse_status = "pass";
  } catch (error) {
    report.manifest.parse_status = "fail";
    throw new Error(`manifest.json is not valid JSON: ${error.message}`);
  }

  validateManifestShape(manifest, report);
  report.case = manifest.case || {};
  report.capture = manifest.capture || {};
  report.tool = manifest.tool || {};

  if (!SUPPORTED_MANIFEST_VERSIONS.has(manifest.tool?.manifest_version)) {
    report.warnings.push(`Manifest version ${manifest.tool?.manifest_version ?? "unknown"} is not formally supported by validator ${VERSION}. Validation was attempted.`);
  }

  const expectedManifestHash = manifest.integrity?.manifest_sha256_before_integrity_field;
  report.manifest.expected_sha256 = expectedManifestHash || null;
  if (isSha256(expectedManifestHash)) {
    const clone = JSON.parse(JSON.stringify(manifest));
    delete clone.integrity;
    const reconstructed = JSON.stringify(clone, null, 2);
    const calculated = await sha256(new TextEncoder().encode(reconstructed));
    report.manifest.calculated_sha256 = calculated;
    report.manifest.integrity_status = calculated === expectedManifestHash.toLowerCase() ? "pass" : "fail";
    if (report.manifest.integrity_status === "fail") report.errors.push("Manifest integrity SHA-256 does not match.");
  } else {
    report.manifest.integrity_status = "invalid";
    report.errors.push("Manifest integrity SHA-256 is missing or invalid.");
  }

  const artifacts = Array.isArray(manifest.artifacts) ? manifest.artifacts : [];
  report.counts.listed = artifacts.length;
  const listedPaths = new Set(["manifest.json"]);

  for (let i = 0; i < artifacts.length; i++) {
    const artifact = artifacts[i] || {};
    const path = normalizePath(artifact.path);
    const result = { path: path || String(artifact.path || ""), description: artifact.description || "", expected_sha256: artifact.sha256 || null, calculated_sha256: null, status: "invalid" };
    if (!path || !isSafePath(path) || !isSha256(artifact.sha256)) {
      report.counts.invalid++;
      report.errors.push(`Invalid artifact entry at manifest index ${i}.`);
      report.artifacts.push(result);
      continue;
    }
    if (listedPaths.has(path)) {
      report.counts.invalid++;
      report.errors.push(`Duplicate artifact path in manifest: ${path}`);
      report.artifacts.push(result);
      continue;
    }
    listedPaths.add(path);
    const entry = byName.get(path);
    if (!entry) {
      result.status = "missing";
      report.counts.missing++;
      report.artifacts.push(result);
      continue;
    }
    setProgress(30 + Math.round(((i + 1) / Math.max(artifacts.length, 1)) * 58), `Hashing artifact ${i + 1} of ${artifacts.length}: ${path}`);
    try {
      const bytes = await extractEntry(zipBytes, entry);
      result.calculated_sha256 = await sha256(bytes);
      result.status = result.calculated_sha256 === artifact.sha256.toLowerCase() ? "pass" : "modified";
      report.counts[result.status === "pass" ? "passed" : "modified"]++;
    } catch (error) {
      result.status = "invalid";
      report.counts.invalid++;
      report.errors.push(`Could not extract ${path}: ${error.message}`);
    }
    report.artifacts.push(result);
  }

  report.unexpected_files = archive.entries
    .filter(e => !e.directory && !listedPaths.has(e.name))
    .map(e => e.name);
  report.counts.unexpected = report.unexpected_files.length;
  if (report.unexpected_files.length) report.warnings.push(`${report.unexpected_files.length} file(s) are present in the ZIP but not listed in manifest.json.`);

  if (report.errors.length || report.counts.modified || report.counts.missing || report.counts.invalid) report.overall_status = "failed";
  else if (report.warnings.length) report.overall_status = "passed_with_warnings";
  else report.overall_status = "passed";
  report.completed_utc = new Date().toISOString();
  return report;
}

function validateManifestShape(manifest, report) {
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) throw new Error("Manifest root must be a JSON object.");
  const required = [
    ["tool", manifest.tool], ["case", manifest.case], ["capture", manifest.capture],
    ["artifacts", manifest.artifacts], ["integrity", manifest.integrity]
  ];
  for (const [name, value] of required) if (value == null) report.errors.push(`Required manifest section is missing: ${name}`);
  if (!Array.isArray(manifest.artifacts)) throw new Error("manifest.artifacts must be an array.");
  if (!manifest.tool?.name) report.errors.push("Manifest tool.name is missing.");
  if (!manifest.tool?.version) report.errors.push("Manifest tool.version is missing.");
  if (!Number.isInteger(manifest.tool?.manifest_version)) report.errors.push("Manifest tool.manifest_version is missing or invalid.");
  if (!manifest.capture?.capture_id) report.errors.push("Manifest capture.capture_id is missing.");
}

function parseChecksumFile(text) {
  const line = text.trim().split(/\r?\n/).find(Boolean) || "";
  const match = line.match(/^([a-fA-F0-9]{64})(?:\s+\*?(.+))?$/);
  if (!match) throw new Error("Expected a 64-character SHA-256 followed optionally by a filename.");
  return { hash: match[1].toLowerCase(), filename: match[2]?.trim() || null };
}

function normalizePath(path) {
  if (typeof path !== "string") return null;
  return path.replaceAll("\\", "/").replace(/^\.\/+/, "");
}
function isSafePath(path) {
  if (typeof path !== "string" || !path || path.includes("\0")) return false;
  const p = path.replaceAll("\\", "/");
  return !p.startsWith("/") && !/^[A-Za-z]:\//.test(p) && !p.split("/").includes("..");
}
function isSha256(value) { return typeof value === "string" && /^[a-fA-F0-9]{64}$/.test(value); }

async function sha256(bytes) {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, "0")).join("");
}

function parseZip(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const eocd = findEocd(bytes);
  if (eocd < 0) throw new Error("ZIP end-of-central-directory record was not found.");
  const diskNo = view.getUint16(eocd + 4, true);
  const centralDisk = view.getUint16(eocd + 6, true);
  if (diskNo !== 0 || centralDisk !== 0) throw new Error("Multi-disk ZIP archives are unsupported.");
  const entryCount = view.getUint16(eocd + 10, true);
  const centralOffset = view.getUint32(eocd + 16, true);
  if (entryCount === 0xffff || centralOffset === 0xffffffff) throw new Error("ZIP64 archives are not supported in this validator version.");
  let offset = centralOffset;
  const entries = [];
  const seen = new Set();
  const duplicates = new Set();
  for (let i = 0; i < entryCount; i++) {
    if (offset + 46 > bytes.length || view.getUint32(offset, true) !== 0x02014b50) throw new Error("Invalid ZIP central directory.");
    const flags = view.getUint16(offset + 8, true);
    const method = view.getUint16(offset + 10, true);
    const crc32 = view.getUint32(offset + 16, true);
    const compressedSize = view.getUint32(offset + 20, true);
    const uncompressedSize = view.getUint32(offset + 24, true);
    const nameLen = view.getUint16(offset + 28, true);
    const extraLen = view.getUint16(offset + 30, true);
    const commentLen = view.getUint16(offset + 32, true);
    const localOffset = view.getUint32(offset + 42, true);
    const nameBytes = bytes.subarray(offset + 46, offset + 46 + nameLen);
    const name = decodeZipName(nameBytes, !!(flags & 0x800));
    if (seen.has(name)) duplicates.add(name); else seen.add(name);
    entries.push({ name, flags, method, crc32, compressedSize, uncompressedSize, localOffset, encrypted: !!(flags & 1), directory: name.endsWith("/") });
    offset += 46 + nameLen + extraLen + commentLen;
  }
  return { entries, duplicateNames: [...duplicates] };
}

function findEocd(bytes) {
  const min = Math.max(0, bytes.length - 65557);
  for (let i = bytes.length - 22; i >= min; i--) {
    if (bytes[i] === 0x50 && bytes[i+1] === 0x4b && bytes[i+2] === 0x05 && bytes[i+3] === 0x06) return i;
  }
  return -1;
}

function decodeZipName(bytes, utf8) {
  if (utf8) return new TextDecoder("utf-8").decode(bytes);
  // CaseCapture-generated paths are ASCII. Latin-1 preserves byte values for safe inspection.
  return new TextDecoder("iso-8859-1").decode(bytes);
}

async function extractEntry(zipBytes, entry) {
  if (entry.encrypted) throw new Error("Entry is encrypted.");
  const view = new DataView(zipBytes.buffer, zipBytes.byteOffset, zipBytes.byteLength);
  const o = entry.localOffset;
  if (o + 30 > zipBytes.length || view.getUint32(o, true) !== 0x04034b50) throw new Error("Invalid local ZIP header.");
  const nameLen = view.getUint16(o + 26, true);
  const extraLen = view.getUint16(o + 28, true);
  const start = o + 30 + nameLen + extraLen;
  const end = start + entry.compressedSize;
  if (end > zipBytes.length) throw new Error("Compressed data extends beyond the ZIP file.");
  const compressed = zipBytes.subarray(start, end);
  let output;
  if (entry.method === 0) output = compressed.slice();
  else if (entry.method === 8) output = await inflateRaw(compressed);
  else throw new Error(`Unsupported ZIP compression method ${entry.method}.`);
  if (output.length !== entry.uncompressedSize) throw new Error(`Uncompressed size mismatch: expected ${entry.uncompressedSize}, received ${output.length}.`);
  const calculatedCrc = crc32(output);
  if (calculatedCrc !== entry.crc32) throw new Error("CRC-32 mismatch.");
  return output;
}

async function inflateRaw(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    table[n] = c >>> 0;
  }
  return table;
})();
function crc32(bytes) {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function renderReport(report) {
  $("resultsPanel").classList.remove("hidden");
  const map = {
    passed: ["VALIDATION PASSED", "pass", "All required integrity checks passed."],
    passed_with_warnings: ["PASSED WITH WARNINGS", "warning", "Hashes matched, but review the warnings below."],
    failed: ["VALIDATION FAILED", "fail", "One or more integrity checks failed."],
    unable_to_validate: ["UNABLE TO VALIDATE", "unable", "The package could not be fully evaluated."]
  };
  const [label, cls, summary] = map[report.overall_status] || map.unable_to_validate;
  $("resultHeading").textContent = label;
  $("resultSummary").textContent = summary;
  $("resultBadge").textContent = label;
  $("resultBadge").className = `badge ${cls}`;

  const metrics = [
    [report.counts.listed, "Listed"], [report.counts.passed, "Passed"], [report.counts.modified, "Modified"],
    [report.counts.missing, "Missing"], [report.counts.unexpected, "Unexpected"]
  ];
  $("metrics").innerHTML = metrics.map(([v, l]) => `<div class="metric"><strong>${escapeHtml(String(v))}</strong><span>${escapeHtml(l)}</span></div>`).join("");

  const details = [
    ["ZIP filename", report.package.filename], ["ZIP size", formatBytes(report.package.size_bytes)], ["ZIP SHA-256", report.package.sha256 || "Not calculated"],
    ["Companion checksum", report.companion_checksum.status], ["Manifest integrity", report.manifest.integrity_status],
    ["Case number", report.case.case_number || "Not provided"], ["Item number", report.case.item_number || "Not provided"],
    ["Investigator", report.case.investigator || "Not provided"], ["Agency", report.case.agency || "Not provided"],
    ["Capture ID", report.capture.capture_id || "Not provided"], ["CaseCapture version", report.tool.version || "Unknown"],
    ["Manifest version", report.tool.manifest_version ?? "Unknown"], ["Validated UTC", report.completed_utc || "Not completed"]
  ];
  $("packageDetails").innerHTML = details.map(([k,v]) => `<dt>${escapeHtml(String(k))}</dt><dd class="${String(k).includes("SHA") ? "hash" : ""}">${escapeHtml(String(v))}</dd>`).join("");

  $("artifactRows").innerHTML = report.artifacts.map(a => `<tr><td class="status ${escapeHtml(a.status)}">${escapeHtml(a.status.toUpperCase())}</td><td><strong>${escapeHtml(a.path)}</strong><br><small>${escapeHtml(a.description || "")}</small></td><td class="hash">${escapeHtml(a.expected_sha256 || "—")}</td><td class="hash">${escapeHtml(a.calculated_sha256 || "—")}</td></tr>`).join("") || `<tr><td colspan="4">No artifact results available.</td></tr>`;
  fillList("warnings", report.warnings);
  fillList("errors", report.errors);
}
function fillList(id, values) { $(id).innerHTML = values.map(v => `<li>${escapeHtml(v)}</li>`).join(""); }
function formatBytes(n) { if (!Number.isFinite(n)) return "Unknown"; const u=["B","KiB","MiB","GiB"]; let i=0,v=n; while(v>=1024&&i<u.length-1){v/=1024;i++;} return `${v.toFixed(i?2:0)} ${u[i]} (${n.toLocaleString()} bytes)`; }
function escapeHtml(value) { return String(value).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;","\"":"&quot;","'":"&#39;"}[c])); }

function saveReport(type) {
  if (!currentReport) return;
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
  if (type === "json") {
    downloadBlob(new Blob([JSON.stringify(currentReport, null, 2)], { type: "application/json" }), `CaseCapture_Validation_Report_${stamp}.json`);
  } else {
    downloadBlob(new Blob([buildHtmlReport(currentReport)], { type: "text/html" }), `CaseCapture_Validation_Report_${stamp}.html`);
  }
}
function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob); const a = document.createElement("a"); a.href = url; a.download = filename; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function buildHtmlReport(r) {
  const rows = r.artifacts.map(a => `<tr><td>${escapeHtml(a.status.toUpperCase())}</td><td>${escapeHtml(a.path)}</td><td class="hash">${escapeHtml(a.expected_sha256||"—")}</td><td class="hash">${escapeHtml(a.calculated_sha256||"—")}</td></tr>`).join("");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>CaseCapture Validation Report</title><style>body{font-family:Arial,sans-serif;max-width:1100px;margin:32px auto;padding:0 20px;color:#172033}h1{border-bottom:4px solid #174d7c;padding-bottom:10px}.status{font-size:1.25rem;font-weight:bold}.hash{font-family:monospace;font-size:.78rem;overflow-wrap:anywhere}table{border-collapse:collapse;width:100%}th,td{border:1px solid #bbb;padding:8px;text-align:left;vertical-align:top}th{background:#eee}dt{font-weight:bold}dd{margin:0 0 8px}footer{margin-top:30px;border-top:1px solid #bbb;padding-top:12px;color:#555}</style></head><body><h1>CaseCapture Validation Report</h1><p class="status">${escapeHtml(r.overall_status.replaceAll("_"," ").toUpperCase())}</p><dl><dt>Validator</dt><dd>${escapeHtml(r.validator.name)} ${escapeHtml(r.validator.version)}</dd><dt>Validated UTC</dt><dd>${escapeHtml(r.completed_utc||"")}</dd><dt>ZIP filename</dt><dd>${escapeHtml(r.package.filename)}</dd><dt>ZIP SHA-256</dt><dd class="hash">${escapeHtml(r.package.sha256||"")}</dd><dt>Companion checksum</dt><dd>${escapeHtml(r.companion_checksum.status)}</dd><dt>Manifest integrity</dt><dd>${escapeHtml(r.manifest.integrity_status)}</dd><dt>Case number</dt><dd>${escapeHtml(r.case.case_number||"Not provided")}</dd><dt>Capture ID</dt><dd>${escapeHtml(r.capture.capture_id||"Not provided")}</dd><dt>CaseCapture version</dt><dd>${escapeHtml(r.tool.version||"Unknown")}</dd></dl><h2>Artifact results</h2><table><thead><tr><th>Status</th><th>Artifact</th><th>Expected SHA-256</th><th>Calculated SHA-256</th></tr></thead><tbody>${rows}</tbody></table><h2>Warnings</h2><ul>${r.warnings.map(x=>`<li>${escapeHtml(x)}</li>`).join("")||"<li>None</li>"}</ul><h2>Errors</h2><ul>${r.errors.map(x=>`<li>${escapeHtml(x)}</li>`).join("")||"<li>None</li>"}</ul><p><strong>Notice:</strong> This report confirms whether the selected package was internally consistent with the hashes contained in its manifest at validation time. It does not independently authenticate the original online content, account owner, author, website operator, investigator, or system time.</p><footer>Generated by CaseCapture Package Validator ${escapeHtml(VERSION)}.</footer></body></html>`;
}
