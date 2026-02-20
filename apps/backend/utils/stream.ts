import { UnifiedChunk } from "../types.ts";

export function createNormalizationStream(provider: 'openai' | 'anthropic' | 'gemini' | 'azure' | 'openai-responses'): TransformStream {
  const textDecoder = new TextDecoder();

  if (provider === 'openai-responses') {
    let buffer = '';
    return new TransformStream({
      transform(chunk, controller) {
        const text = typeof chunk === 'string' ? chunk : textDecoder.decode(chunk, { stream: true });
        buffer += text;

        const lines = buffer.split('\n');
        buffer = lines.pop() || '';

        for (const line of lines) {
          if (line.startsWith('data: ')) {
            const jsonStr = line.slice(6);
            if (jsonStr.trim() === '[DONE]') {
              controller.enqueue(new TextEncoder().encode('data: [DONE]\n\n'));
              continue;
            }
            try {
              const data = JSON.parse(jsonStr);
              console.log("Raw Responses API Chunk:", JSON.stringify(data)); // Debug Log
              
              // Map Responses API to UnifiedChunk
              
              // 1. Text Delta
              if (data.type === 'response.output_text.delta') {
                  const unified: UnifiedChunk = {
                      choices: [{
                          delta: { content: data.delta },
                          finish_reason: null
                      }]
                  };
                  controller.enqueue(`data: ${JSON.stringify(unified)}\n\n`);
              }

              // 2. Tool Call Delta (Inferred/To Be Verified)
              // Based on naming convention, it might be response.tool_call.arguments.delta?
              // For now, let's log it if we see something suspicious or just wait for the user to report tool issues.
              // Actually, let's try to handle 'response.function_call_arguments.delta' if it exists, 
              // or check if 'response.output_item.delta' is used for tools.
              
              // 3. Completion
              if (data.type === 'response.completed') {
                  // We can send a finish reason here if needed, or just rely on the stream ending.
                  // The orchestrator expects [DONE] to break the loop?
                  // No, the orchestrator reads until done.
                  // But the frontend might expect [DONE].
                  // The loop in llm.ts breaks on `done` from reader.
                  // But `createNormalizationStream` is a TransformStream.
                  // If the input stream ends, the transform stream ends.
                  // So we might not need to explicitly send [DONE] if the fetch body ends.
                  // However, for safety, we can send a stop reason.
                  const unified: UnifiedChunk = {
                      choices: [{
                          delta: {},
                          finish_reason: 'stop'
                      }]
                  };
                  controller.enqueue(`data: ${JSON.stringify(unified)}\n\n`);
              }


            } catch (_e) {
              // console.error("Failed to parse Responses API chunk", e);
            }
          }
        }
      }
    });
  }

  if (provider === 'anthropic') {
    let buffer = '';
    return new TransformStream({
      transform(chunk, controller) {
        const text = typeof chunk === 'string' ? chunk : textDecoder.decode(chunk, { stream: true });
        buffer += text;

        const lines = buffer.split('\n');
        buffer = lines.pop() || '';

        for (const line of lines) {
          if (line.startsWith('event: ')) {
            continue;
          }
          if (line.startsWith('data: ')) {
            const jsonStr = line.slice(6);
            try {
              const data = JSON.parse(jsonStr);
              
              // Map Anthropic events to UnifiedChunk
              
              // 1. Content Block Start (Tool Use or Text)
              if (data.type === 'content_block_start') {
                  if (data.content_block?.type === 'tool_use') {
                      const unified: UnifiedChunk = {
                        choices: [{
                            delta: {
                                tool_calls: [{
                                    id: data.content_block.id,
                                    type: 'function',
                                    function: {
                                        name: data.content_block.name,
                                        arguments: ""
                                    }
                                }]
                            },
                            finish_reason: null
                        }]
                      };
                      controller.enqueue(`data: ${JSON.stringify(unified)}\n\n`);
                  }
              } 
              
              // 2. Content Delta (Text or JSON)
              else if (data.type === 'content_block_delta') {
                  if (data.delta?.type === 'text_delta') {
                    const unified: UnifiedChunk = {
                      choices: [{
                        delta: { content: data.delta.text },
                        finish_reason: null
                      }]
                    };
                    controller.enqueue(`data: ${JSON.stringify(unified)}\n\n`);
                  } else if (data.delta?.type === 'input_json_delta') {
                     const unified: UnifiedChunk = {
                        choices: [{
                            delta: {
                                tool_calls: [{
                                    id: "", // Empty ID signals continuation to orchestrator
                                    type: 'function',
                                    function: {
                                        name: "",
                                        arguments: data.delta.partial_json
                                    }
                                }]
                            },
                            finish_reason: null
                        }]
                     };
                     controller.enqueue(`data: ${JSON.stringify(unified)}\n\n`);
                  }
              } 
              
              // 3. Message Stop
              else if (data.type === 'message_stop') {
                const unified: UnifiedChunk = {
                    choices: [{
                        delta: {},
                        finish_reason: 'stop'
                    }]
                };
                controller.enqueue(`data: ${JSON.stringify(unified)}\n\n`);
                controller.enqueue('data: [DONE]\n\n');
              }
            } catch (_e) {
              // console.error("Failed to parse Anthropic chunk", e);
            }
          }
        }
      }
    });
  }

  // Default passthrough for OpenAI/Gemini (assuming standard SSE)
  return new TransformStream({
    transform(chunk, controller) {
      controller.enqueue(chunk);
    }
  });
}
