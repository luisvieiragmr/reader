import { defineApp } from "convex/server";
import { v } from "convex/values";

const app = defineApp({
  env: {
    ALLOW_DEV_CONTROLS: v.optional(v.string()),
    CLERK_JWT_ISSUER_DOMAIN: v.string(),
    EXA_API_KEY: v.string(),
    GEMINI_API_KEY: v.optional(v.string()),
    GEMINI_IMAGE_MODEL: v.optional(v.string()),
    MCP_RESOURCE_URL: v.optional(v.string()),
    OPENAI_API_KEY: v.optional(v.string()),
    SAFARI_EXTENSION_SECRET: v.optional(v.string()),
    X_CLIENT_ID: v.optional(v.string()),
    X_CLIENT_SECRET: v.optional(v.string()),
    X_TOKEN_ENCRYPTION_KEY: v.optional(v.string()),
  },
});

export default app;
