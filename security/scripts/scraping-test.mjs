// Controlled scraping test against THIS LOCAL DEMO APPLICATION ONLY.
// Refuses to target any host other than localhost / 127.0.0.1.
// Usage:
//   node security/scripts/scraping-test.mjs --url http://127.0.0.1:8080 --count 40

const args = process.argv.slice(2);
const urlIdx = args.indexOf("--url");
const countIdx = args.indexOf("--count");
const targetBase = urlIdx >= 0 ? args[urlIdx + 1] : "http://127.0.0.1:8080";
const totalRequests = countIdx >= 0 ? Number(args[countIdx + 1]) : 40;

const parsed = new URL(targetBase);
if (parsed.hostname !== "127.0.0.1" && parsed.hostname !== "localhost") {
  console.error("SAFETY REFUSAL: This script may only target localhost or 127.0.0.1.");
  process.exit(1);
}

async function main() {
  const counts = {};
  const started = Date.now();
  const requests = Array.from({ length: totalRequests }, (_, i) =>
    fetch(`${targetBase}/api/auth/me`, {
      headers: { "user-agent": `edxso-local-scraper-test/${i}` }
    })
      .then((res) => {
        counts[res.status] = (counts[res.status] || 0) + 1;
      })
      .catch((err) => {
        const key = `ERR:${err.message}`;
        counts[key] = (counts[key] || 0) + 1;
      })
  );
  await Promise.all(requests);
  console.log(
    JSON.stringify(
      {
        target: `${targetBase}/api/auth/me`,
        totalRequests,
        durationMs: Date.now() - started,
        statusCounts: counts
      },
      null,
      2
    )
  );
}

main();
