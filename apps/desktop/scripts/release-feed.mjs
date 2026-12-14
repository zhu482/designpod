import { readFileSync, writeFileSync } from "node:fs";
import { parse } from "yaml";

const verify = process.argv[2] === "--verify";
const file = process.argv[verify ? 3 : 2];
if (!file) throw new Error("A desktop configuration file is required.");

function resolveExpectedFeed() {
  const genericRaw = process.env.DESIGNPOD_UPDATE_FEED_URL?.trim();
  if (genericRaw) {
    let parsed;
    try {
      parsed = new URL(genericRaw);
    } catch {
      throw new Error("DESIGNPOD_UPDATE_FEED_URL must be a valid https:// URL.");
    }
    if (parsed.protocol !== "https:" || parsed.search || parsed.hash) {
      throw new Error("DESIGNPOD_UPDATE_FEED_URL must be a clean https:// URL without query or hash.");
    }
    const url = parsed.toString().replace(/\/+$/, "");
    return { provider: "generic", url };
  }

  // The release runner's repository is the authority for the packaged update feed.
  const repository = process.env.GITHUB_REPOSITORY ?? "";
  if (!/^[A-Za-z0-9][A-Za-z0-9-]*\/[A-Za-z0-9_.-]+$/.test(repository)) {
    throw new Error("A valid release repository is required.");
  }
  const [owner, repo] = repository.split("/");
  if (repo === "." || repo === "..") throw new Error("A valid release repository is required.");
  return { provider: "github", owner, repo };
}

const expected = resolveExpectedFeed();

if (verify) {
  const feed = parse(readFileSync(file, "utf8"));
  if (expected.provider === "generic") {
    const actualUrl = typeof feed?.url === "string" ? feed.url.replace(/\/+$/, "") : "";
    if (feed?.provider !== "generic" || actualUrl !== expected.url) {
      throw new Error("The packaged update feed does not match DESIGNPOD_UPDATE_FEED_URL.");
    }
  } else if (
    feed?.provider !== "github" ||
    feed.owner !== expected.owner ||
    feed.repo !== expected.repo
  ) {
    throw new Error("The packaged update feed does not match the release repository.");
  }
} else {
  const config = JSON.parse(readFileSync(file, "utf8"));
  if (!config.build?.mac) throw new Error("Expected a desktop build configuration.");
  config.build.publish = [expected];
  writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`);
}
