import { api } from "../../../../../convex/_generated/api";
import { HttpError } from "@/lib/convex-request";
import {
  bridgeKey, connectionCredential, createConnectionRequest, hashProof,
  parseConnectionRequest, proofPattern, readSafariJson, safariConvex, safariError, safariResponse,
} from "@/lib/safari-connection";

export async function POST(request: Request) {
  try {
    const body = await readSafariJson(request);
    if (typeof body.challenge === "string" && proofPattern.test(body.challenge)) {
      return safariResponse({ connection: createConnectionRequest(body.challenge) }, 201);
    }
    if (typeof body.connection !== "string" || typeof body.verifier !== "string" ||
      !proofPattern.test(body.verifier)) {
      throw new HttpError("Invalid connection request.", 400);
    }
    const connection = parseConnectionRequest(body.connection);
    if (!connection || hashProof(body.verifier) !== connection.challenge) {
      throw new HttpError("Connection expired. Start again in Safari.", 410);
    }
    const token = connectionCredential(connection.requestId, body.verifier);
    const status = await safariConvex().mutation(api.safari.claim, {
      bridgeKey: bridgeKey(),
      requestId: connection.requestId,
      challenge: connection.challenge,
      credentialHash: hashProof(token),
    });
    if (status === "pending") return safariResponse({ status }, 202);
    if (status === "expired") throw new HttpError("Connection expired. Start again in Safari.", 410);
    return safariResponse({ token });
  } catch (error) {
    return safariError(error);
  }
}
