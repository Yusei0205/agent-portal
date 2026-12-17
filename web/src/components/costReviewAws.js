/**
 * Whether the cost review form may offer "Use the project's AWS account" for the sign-in picked in the form.
 *
 * Only Claude and Kiro running in the cloud get the project's AWS keys (server/agent/cloud-engine.ts forwardsProjectAwsKeys);
 * the list endpoint names those engines in `awsEngines`. With no sign-in chosen (the person has none of their own) the server
 * uses its default AI, which `cloudAvailable` describes.
 */

/** Why the checkbox cannot be ticked for this engine, or null when it can. */
export function awsAccountBlocker(meta, engine) {
  if (!meta?.hasAwsAccount) return 'This project has no default AWS account.';
  if (!engine) {
    return meta.cloudAvailable ? null : 'Reading the AWS account needs Claude or Kiro running in the cloud, and the default sign-in does not.';
  }
  if ((meta.awsEngines || []).includes(engine)) return null;
  return 'Reading the AWS account needs a Claude or Kiro sign-in that runs in the cloud; the chosen sign-in does not get the account’s keys.';
}
