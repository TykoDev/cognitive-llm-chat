// This script simulates a client request to the running backend.
// Instructions:
// 1. Ensure the backend is running: deno task start
// 2. Run this script in another terminal: deno run --allow-net Backend/scripts/verify_backend.ts

async function verifyBackend() {
  const url = "http://localhost:8000/api/docs";
  console.log(`[Test] Checking connectivity to ${url}...`);

  try {
    const res = await fetch(url);
    if (res.status === 200) {
      console.log("✅ SUCCESS: Backend is reachable and serving documentation.");
    } else {
      console.error(`❌ FAILURE: Backend returned status ${res.status}`);
      Deno.exit(1);
    }
  } catch (error) {
    console.error("❌ FAILURE: Could not connect to backend. Is it running?");
    console.error(error);
    Deno.exit(1);
  }
}

await verifyBackend();
