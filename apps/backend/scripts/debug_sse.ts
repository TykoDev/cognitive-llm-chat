async function debugSSE() {
  const url = "http://localhost:8000/api/chat";
  console.log(`[Debug] Connecting to ${url}...`);

  const body = {
    model: "gpt-4o-mini", // Use a model that supports tools
    messages: [
      { role: "user", content: "Search for 'Deno 2.0 release date'" }
    ],
    tools: ["web_search"]
  };

  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body)
    });

    if (!res.ok) {
      console.error(`❌ Error: ${res.status} ${res.statusText}`);
      const text = await res.text();
      console.error(text);
      return;
    }

    if (!res.body) {
        console.error("❌ No response body");
        return;
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      const chunk = decoder.decode(value, { stream: true });
      buffer += chunk;
      
      const lines = buffer.split('\n\n');
      buffer = lines.pop() || "";

      for (const line of lines) {
        if (line.startsWith("data: ")) {
          const dataStr = line.slice(6);
          if (dataStr === "[DONE]") {
              console.log("[Debug] Stream DONE");
              continue;
          }
          
          try {
            JSON.parse(dataStr);
            console.log(`✅ Valid JSON: ${dataStr.substring(0, 50)}...`);
          } catch (e) {
            console.error(`❌ INVALID JSON: ${(e as Error).message}`);
            console.error(`   Payload: ${dataStr}`);
            // Print hex dump of the payload around the error
            // "at position 74"
            if (dataStr.length > 70) {
                const sub = dataStr.substring(60, 90);
                console.error(`   Context (60-90): ${sub}`);
                console.error(`   Hex: ${Array.from(sub).map(c => c.charCodeAt(0).toString(16)).join(' ')}`);
            }
          }
        }
      }
    }
  } catch (error) {
    console.error("❌ Connection failed:", error);
  }
}

debugSSE();
