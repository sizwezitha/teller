import { NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth0-auth";
import {
  Auth0ManagementError,
  getAuth0ManagementAccessToken,
  getAuth0ManagementBaseUrl,
} from "@/lib/auth0-management";
import { getAllUserAccountData, updateUserAccountPlan } from "@/lib/postgres";
import { plans } from "@/lib/plans";
import {
  getVoicePromptManagerPlanKey,
  isVoicePromptManager,
} from "@/lib/voice-prompt-access";

type Auth0DirectoryUser = {
  user_id: string;
  email?: string;
  email_verified?: boolean;
  name?: string;
  given_name?: string;
  family_name?: string;
};

function isAuth0DirectoryUser(value: unknown): value is Auth0DirectoryUser {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.user_id === "string" &&
    (record.email === undefined || typeof record.email === "string") &&
    (record.email_verified === undefined || typeof record.email_verified === "boolean") &&
    (record.name === undefined || typeof record.name === "string") &&
    (record.given_name === undefined || typeof record.given_name === "string") &&
    (record.family_name === undefined || typeof record.family_name === "string")
  );
}

export async function GET(request: Request) {
  const identity = await getAuthenticatedUser(request);
  if (!identity) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  if (!isVoicePromptManager(identity.email, identity.email_verified)) {
    return NextResponse.json({ error: "Forbidden." }, { status: 403 });
  }

  let baseUrl: string;
  let accessToken: string;
  try {
    baseUrl = getAuth0ManagementBaseUrl();
    accessToken = await getAuth0ManagementAccessToken("read:users");
  } catch (error) {
    console.error("Could not authorize the Auth0 account export:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Could not authorize the account export." },
      { status: error instanceof Auth0ManagementError ? error.status : 502 },
    );
  }

  const users: Auth0DirectoryUser[] = [];
  for (let page = 0; ; page += 1) {
    let response: Response;
    try {
      const url = new URL(`${baseUrl}/api/v2/users`);
      url.searchParams.set("per_page", "100");
      url.searchParams.set("page", String(page));
      url.searchParams.set("include_totals", "false");
      url.searchParams.set("fields", "user_id,email,email_verified,name,given_name,family_name");
      url.searchParams.set("include_fields", "true");
      response = await fetch(url, {
        headers: { Authorization: `Bearer ${accessToken}` },
        cache: "no-store",
      });
    } catch (error) {
      console.error("Could not fetch Auth0 users for account export:", error);
      return NextResponse.json({ error: "Could not fetch the registered account list." }, { status: 502 });
    }

    if (!response.ok) {
      console.error("Auth0 user list request failed:", response.status);
      return NextResponse.json({ error: "Auth0 could not provide the registered account list." }, { status: 502 });
    }
    let pageResult: unknown;
    try {
      pageResult = await response.json();
    } catch (error) {
      console.error("Could not parse Auth0 users response for account export:", error);
      return NextResponse.json({ error: "Auth0 returned an invalid registered account list." }, { status: 502 });
    }
    if (!Array.isArray(pageResult) || !pageResult.every(isAuth0DirectoryUser)) {
      console.error("Auth0 returned an invalid user list response.");
      return NextResponse.json({ error: "Auth0 returned an invalid registered account list." }, { status: 502 });
    }
    users.push(...pageResult);
    if (pageResult.length < 100) break;
  }

  try {
    const accountRows = await getAllUserAccountData();
    const accountsByUserId = new Map(accountRows.map((account) => [account.userId, account]));
    const accounts = users.map((user) => {
      const account = accountsByUserId.get(user.user_id);
      const planKey = getVoicePromptManagerPlanKey(
        account?.planKey,
        user.email,
        user.email_verified,
      );
      const name =
        [account?.firstName, account?.surname].filter(Boolean).join(" ") ||
        user.name ||
        [user.given_name, user.family_name].filter(Boolean).join(" ");

      return {
        email: user.email || "",
        name,
        plan: plans[planKey].name,
        country: account?.country || "",
        phone: account?.phoneNumber || "",
        accountUpdatedAt: account?.updatedAt.toISOString() || null,
      };
    });

    return NextResponse.json(
      { exportedAt: new Date().toISOString(), accountCount: accounts.length, accounts },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (error) {
    console.error("Could not load account data for export:", error);
    return NextResponse.json({ error: "Could not load account details for export." }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  const identity = await getAuthenticatedUser(request);
  if (!identity) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  if (!isVoicePromptManager(identity.email, identity.email_verified)) {
    return NextResponse.json({ error: "Forbidden." }, { status: 403 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Provide a valid JSON request." }, { status: 400 });
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return NextResponse.json({ error: "Provide an email and plan." }, { status: 400 });
  }

  const email = (body as Record<string, unknown>).email;
  const requestedPlanKey = (body as Record<string, unknown>).planKey;
  if (typeof email !== "string" || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
    return NextResponse.json({ error: "Enter a valid account email." }, { status: 400 });
  }
  if (
    requestedPlanKey !== "free" &&
    requestedPlanKey !== "pro-monthly" &&
    requestedPlanKey !== "business-monthly"
  ) {
    return NextResponse.json({ error: "Choose Free, Pro, or Business." }, { status: 400 });
  }
  const planKey = requestedPlanKey;
  const targetEmail = email.trim();

  let baseUrl: string;
  let accessToken: string;
  try {
    baseUrl = getAuth0ManagementBaseUrl();
    accessToken = await getAuth0ManagementAccessToken("read:users");
  } catch (error) {
    console.error("Could not authorize the account tier update:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Could not authorize the account tier update." },
      { status: error instanceof Auth0ManagementError ? error.status : 502 },
    );
  }

  let response: Response;
  try {
    const url = new URL(`${baseUrl}/api/v2/users-by-email`);
    url.searchParams.set("email", targetEmail);
    response = await fetch(url, {
      headers: { Authorization: `Bearer ${accessToken}` },
      cache: "no-store",
    });
  } catch (error) {
    console.error("Could not look up the account for a tier update:", error);
    return NextResponse.json({ error: "Could not look up the registered account." }, { status: 502 });
  }
  if (!response.ok) {
    console.error("Auth0 user lookup failed during account tier update:", response.status);
    return NextResponse.json({ error: "Auth0 could not look up the registered account." }, { status: 502 });
  }

  let matches: unknown;
  try {
    matches = await response.json();
  } catch (error) {
    console.error("Could not parse Auth0 user lookup for account tier update:", error);
    return NextResponse.json({ error: "Auth0 returned an invalid account lookup." }, { status: 502 });
  }
  if (!Array.isArray(matches) || !matches.every(isAuth0DirectoryUser)) {
    console.error("Auth0 returned an invalid user lookup response during account tier update.");
    return NextResponse.json({ error: "Auth0 returned an invalid account lookup." }, { status: 502 });
  }

  const matchingUsers = matches.filter(
    (user) => user.email?.trim().toLowerCase() === targetEmail.toLowerCase(),
  );
  if (matchingUsers.length === 0) {
    return NextResponse.json({ error: "No registered account matches that email." }, { status: 404 });
  }
  if (matchingUsers.length > 1) {
    return NextResponse.json({ error: "More than one registered account matches that email." }, { status: 409 });
  }

  const targetUser = matchingUsers[0];
  if (targetUser.user_id === identity.sub) {
    return NextResponse.json({ error: "You can only change another user's tier." }, { status: 400 });
  }

  try {
    await updateUserAccountPlan(targetUser.user_id, planKey);
    return NextResponse.json({
      email: targetUser.email,
      plan: plans[planKey].name,
    });
  } catch (error) {
    console.error("Could not update the registered account tier:", error);
    return NextResponse.json({ error: "Could not update the account tier." }, { status: 500 });
  }
}
