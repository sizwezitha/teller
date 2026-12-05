import { NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth0-auth";
import { isAnomalyReviewer } from "@/lib/anomaly-reviewer-access";
import { executeComposioChatTool } from "@/lib/composio";
import {
  DocumenteroError,
  executeDocumenteroTool,
  extractDocumenteroDownloadUrl,
} from "@/lib/documentero";
import {
  consumeComposioPendingAction,
  getComposioPendingAction,
  getOpenAnomalyEvent,
} from "@/lib/postgres";

export const runtime = "nodejs";

export async function POST(req: Request) {
  try {
    const identity = await getAuthenticatedUser(req);
    const userId = identity?.sub ?? null;
    if (!userId) {
      return NextResponse.json({ error: "Sign in to confirm connected-app actions." }, { status: 401 });
    }

    const body = await req.json();
    if (typeof body.actionId !== "string" || !/^[0-9a-f-]{36}$/i.test(body.actionId)) {
      return NextResponse.json({ error: "A valid action ID is required." }, { status: 400 });
    }

    const pendingPreview = await getComposioPendingAction(userId, body.actionId);
    if (
      pendingPreview &&
      "codeAgentAnomalyId" in pendingPreview &&
      typeof pendingPreview.codeAgentAnomalyId === "string"
    ) {
      if (!isAnomalyReviewer(identity?.email, identity?.email_verified)) {
        return NextResponse.json({ error: "Only the verified anomaly reviewer can confirm Code Fixer changes." }, { status: 403 });
      }
      if (!await getOpenAnomalyEvent(pendingPreview.codeAgentAnomalyId)) {
        return NextResponse.json({ error: "The anomaly report is no longer open. The change was not applied." }, { status: 409 });
      }
    }

    const pendingAction = await consumeComposioPendingAction(userId, body.actionId);
    if (!pendingAction) {
      return NextResponse.json(
        { error: "This action has expired or has already been handled. Ask again to create a new confirmation." },
        { status: 404 },
      );
    }

    if (pendingAction.provider === "documentero") {
      if (
        pendingAction.toolName !== "generate_document" ||
        !pendingAction.arguments ||
        typeof pendingAction.arguments !== "object" ||
        Array.isArray(pendingAction.arguments)
      ) {
        return NextResponse.json({ error: "The pending document action is invalid." }, { status: 400 });
      }

      const result = await executeDocumenteroTool(
        "DOCUMENTERO_GENERATE_DOCUMENT",
        pendingAction.arguments,
      );
      const downloadUrl = extractDocumenteroDownloadUrl(result);
      const serializedResult = JSON.stringify(result);
      const resultText = serializedResult.length > 16_000
        ? `${serializedResult.slice(0, 16_000)}\n[Result truncated]`
        : serializedResult;

      return NextResponse.json({
        message: downloadUrl
          ? "The document was generated."
          : "Document generation completed, but no download link was returned.",
        ...(downloadUrl ? { downloadUrl } : {}),
        result: resultText,
      });
    }

    if (
      pendingAction.toolSlug !== "COMPOSIO_MULTI_EXECUTE_TOOL" ||
      typeof pendingAction.sessionId !== "string" ||
      !pendingAction.arguments ||
      !Array.isArray(pendingAction.actions) ||
      pendingAction.actions.length === 0 ||
      pendingAction.actions.length > 10
    ) {
      return NextResponse.json({ error: "The pending action is invalid." }, { status: 400 });
    }

    const result = await executeComposioChatTool(
      pendingAction.sessionId,
      pendingAction.toolSlug,
      pendingAction.arguments,
    );
    const serializedResult = JSON.stringify(result);
    const resultText = serializedResult.length > 16_000
      ? `${serializedResult.slice(0, 16_000)}\n[Result truncated]`
      : serializedResult;
    const partialFailure = result.successful === false ||
      (typeof result.error_count === "number" && result.error_count > 0);

    return NextResponse.json({
      message: partialFailure
        ? "The connected-app batch finished with one or more errors."
        : "The connected-app actions were executed.",
      result: resultText,
    });
  } catch (error) {
    console.error("Composio confirmation error:", error);
    return NextResponse.json(
      {
        error: error instanceof DocumenteroError
          ? "Documentero could not confirm document generation. Ask to retry or request the connected-app fallback."
          : "The connected-app action could not be completed. Ask again to create a new confirmation.",
      },
      { status: 502 },
    );
  }
}
