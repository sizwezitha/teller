export const DEFAULT_ANOMALY_REVIEWER_EMAIL = "zithaworkflow@gmail.com";

export function getAnomalyReviewerEmail() {
  return process.env.ANOMALY_REVIEWER_EMAIL?.trim().toLowerCase() ||
    DEFAULT_ANOMALY_REVIEWER_EMAIL;
}

export function isAnomalyReviewer(
  email: string | null | undefined,
  emailVerified = false,
) {
  return emailVerified &&
    email?.trim().toLowerCase() === getAnomalyReviewerEmail();
}
