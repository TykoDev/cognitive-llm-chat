import { z } from "zod";

export async function validateRequest<T>(
  req: Request,
  schema: z.ZodSchema<T>
): Promise<T> {
  try {
    // Clone the request to avoid consuming the body if we need it later (though usually we don't)
    // But here we are consuming it.
    const body = await req.json();
    return schema.parse(body);
  } catch (error) {
    if (error instanceof z.ZodError) {
      throw new Error(`Validation Error: ${JSON.stringify(error.errors)}`);
    }
    throw error;
  }
}
