export type AssistantErrorIntent = "NO_RESPONSE" | "AUTH_REQUIRED" | "NONE";

export function classifyAssistantErrorIntent(
  response: string,
  isAuthenticated: boolean,
): AssistantErrorIntent {
  const normalizedResponse = response.replace(/\s+/g, " ").trim();
  if (
    /\b(?:could not|couldn't|can't|cannot|was unable to|wasn't able to|failed to)\s+(?:generate|provide|produce)\s+(?:(?:a|any|the)\s+)?(?:response|reply)\b/i
      .test(normalizedResponse)
    || /^(?:sorry[,! ]*)?(?:error:\s*)?(?:something went wrong|an error occurred|a temporary error occurred|the request failed)\b/i
      .test(normalizedResponse)
  ) {
    return "NO_RESPONSE";
  }

  if (
    isAuthenticated &&
    /\b(?:log\s*in|login|logged\s+in|sign\s*in|signed\s+in|sign-in|authenticate|account required)\b/i.test(normalizedResponse) &&
    (
      (
        /\b(?:generat(?:e|ing|ion)|creat(?:e|ing|ion)|mak(?:e|ing)|sav(?:e|ing)|stor(?:e|ing))\b[\s\S]{0,80}\b(?:images?|pictures?|photos?)\b/i.test(normalizedResponse) ||
        /\b(?:images?|pictures?|photos?)\b[\s\S]{0,80}\b(?:generat(?:e|ing|ion)|creat(?:e|ing|ion)|mak(?:e|ing)|sav(?:e|ing)|stor(?:e|ing))\b/i.test(normalizedResponse)
      ) ||
      /\b(?:sav(?:e|ing)|stor(?:e|ing))\b[\s\S]{0,60}\b(?:chat|conversation|history)\b/i.test(normalizedResponse)
    )
  ) {
    return "AUTH_REQUIRED";
  }

  return "NONE";
}
