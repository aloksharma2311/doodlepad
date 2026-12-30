#!/usr/bin/env node

const fs = require("fs");
const path = require("path");
const versionFile = path.join("build", "version.json");
const indexFile = path.join("build", "index.html");

const versionDate = (date) => date.toISOString().replace(".000", "");

const commitHash = () => {
  try {
    return require("child_process")
      .execSync("git rev-parse --short HEAD")
      .toString()
      .trim();
  } catch {
    return "none";
  }
};

const commitDate = (hash) => {
  try {
    const unix = require("child_process")
      .execSync(`git show -s --format=%ct ${hash}`)
      .toString()
      .trim();
    const date = new Date(parseInt(unix) * 1000);
    return versionDate(date);
  } catch {
    return versionDate(new Date());
  }
};

const getFullVersion = () => {
  const hash = commitHash();
  return `${commitDate(hash)}-${hash}`;
};

/**
 * Computes safe, non-secret build diagnostics for cloud boards.
 * Never writes or prints any URL or key value.
 */
const getCloudDiagnostics = () => {
  const rawUrl = (process.env.VITE_SUPABASE_URL || "")
    .trim()
    .replace(/\/+$/, "");
  const rawKey = (process.env.VITE_SUPABASE_ANON_KEY || "").trim();

  const urlPresent = Boolean(rawUrl);
  const keyPresent = Boolean(rawKey);

  let urlLooksValid = false;
  if (urlPresent) {
    try {
      const parsed = new URL(rawUrl);
      urlLooksValid =
        parsed.protocol === "https:" || parsed.protocol === "http:";
    } catch {
      urlLooksValid = false;
    }
  }

  let keyKind = "missing";
  if (keyPresent) {
    if (rawKey.startsWith("sb_publishable_")) {
      keyKind = "publishable";
    } else if (rawKey.startsWith("eyJ") && rawKey.split(".").length === 3) {
      keyKind = "legacy-jwt";
    } else {
      keyKind = "unknown";
    }
  }

  return {
    urlPresent,
    keyPresent,
    keyKind,
    urlLooksValid,
  };
};

const data = JSON.stringify(
  {
    version: getFullVersion(),
    cloud: getCloudDiagnostics(),
  },
  undefined,
  2,
);

fs.writeFileSync(versionFile, data);

// https://stackoverflow.com/a/14181136/8418
fs.readFile(indexFile, "utf8", (error, data) => {
  if (error) {
    return console.error(error);
  }
  const result = data.replace(/{version}/g, getFullVersion());

  fs.writeFile(indexFile, result, "utf8", (error) => {
    if (error) {
      return console.error(error);
    }
  });
});
