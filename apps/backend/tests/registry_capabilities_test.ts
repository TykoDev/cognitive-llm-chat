import { assert, assertEquals } from "@std/assert";
import { getModelCapabilities } from "../services/registry.ts";

Deno.test("registry capability overrides - requested models", () => {
  const cases: Array<{
    model: string;
    features: string[];
    inputModalities?: string[];
  }> = [
    {
      model: "glm-4.7-flash-reap-23b-a3b",
      features: ["tool_use"],
    },
    {
      model: "meta-llama-3.1-8b-instruct",
      features: ["tool_use"],
    },
    {
      model: "zai-org/glm-4.7-flash",
      features: ["tool_use", "reasoning"],
    },
    {
      model: "mistralai/devstral-small-2-2512",
      features: ["tool_use"],
      inputModalities: ["image"],
    },
    {
      model: "text-embedding-qwen3-embedding-4b@q4_k_m",
      features: ["embedding", "tool_use"],
    },
    {
      model: "mistralai/ministral-3-14b-reasoning",
      features: ["tool_use", "reasoning"],
      inputModalities: ["image"],
    },
    {
      model: "openai-gpt-oss-20b-abliterated-uncensored-neo-imatrix",
      features: ["tool_use"],
    },
  ];

  for (const testCase of cases) {
    const caps = getModelCapabilities(testCase.model);

    for (const feature of testCase.features) {
      assert(
        caps.features.includes(feature as never),
        `${testCase.model} missing feature ${feature}`,
      );
    }

    if (testCase.inputModalities) {
      for (const modality of testCase.inputModalities) {
        assert(
          caps.inputModalities.includes(modality as never),
          `${testCase.model} missing input modality ${modality}`,
        );
      }
    }

    assertEquals(new Set(caps.features).size, caps.features.length);
    assertEquals(new Set(caps.inputModalities).size, caps.inputModalities.length);
    assertEquals(new Set(caps.outputModalities).size, caps.outputModalities.length);
  }
});
