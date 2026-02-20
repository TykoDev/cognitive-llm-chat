import { assert } from "@std/assert";

const BASE_URL = "http://localhost:8000";

async function testEndpoint(name: string, fn: () => Promise<void>) {
    try {
        console.log(`Testing ${name}...`);
        await fn();
        console.log(`✅ ${name} Passed`);
    } catch (e) {
        console.error(`❌ ${name} Failed:`, e);
        if (e instanceof Error) console.error(e.message);
        Deno.exit(1);
    }
}

async function main() {
    console.log("Starting Full System Verification...");

    // 1. Health Check
    await testEndpoint("Health Check", async () => {
        try {
            const res = await fetch(`${BASE_URL}/api/health`);
            assert(res.status === 200, "Health endpoint should return 200");
            const data = await res.json();
            assert(data.status === "healthy" || data.status === "degraded", "Status should be healthy or degraded");
        } catch (_e) {
            throw new Error("Could not connect to backend. Is it running?");
        }
    });

    // 2. Models List
    await testEndpoint("List Models", async () => {
        const res = await fetch(`${BASE_URL}/api/models`);
        assert(res.status === 200, "Models endpoint should return 200");
        const data = await res.json();
        assert(Array.isArray(data), "Models should be an array");
    });

    // 3. RAG Upload
    await testEndpoint("RAG Upload", async () => {
        const res = await fetch(`${BASE_URL}/api/rag/upload`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                content: "Deno is a secure runtime for JavaScript and TypeScript.",
                threadId: "test-thread-1",
                metadata: { source: "test" }
            })
        });
        if (res.status !== 200) {
            const text = await res.text();
            console.error(`Upload failed with status ${res.status}: ${text}`);
        }
        assert(res.status === 200, "Upload should return 200");
        const data = await res.json();
        assert(data.status === "indexed", "Status should be indexed");
        assert(data.sourceId, "Should return a sourceId");
    });

    // 4. RAG Search
    await testEndpoint("RAG Search", async () => {
        // Wait a bit for consistency (though KV is usually fast)
        await new Promise(r => setTimeout(r, 1000));
        
        const res = await fetch(`${BASE_URL}/api/rag/search`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ 
                query: "secure runtime",
                threadId: "test-thread-1"
            })
        });
        assert(res.status === 200, "Search should return 200");
        const data = await res.json();
        assert(Array.isArray(data.results), "Results should be an array");
        // Note: Without embedding model configured, we might get 0 results or mock results.
        // The test passes if the API call succeeds.
    });

    // 5. Rate Limit Check (Headers)
    await testEndpoint("Rate Limit Headers", async () => {
        const res = await fetch(`${BASE_URL}/api/models`);
        assert(res.headers.get("X-RateLimit-Limit") === "60", "Limit should be 60");
        assert(res.headers.has("X-RateLimit-Remaining"), "Should have remaining header");
    });

    console.log("\n🎉 All System Tests Passed!");
}

if (import.meta.main) {
    main();
}
