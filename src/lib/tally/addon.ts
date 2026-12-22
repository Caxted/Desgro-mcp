/**
 * The settings half of the Tally add-on (tally-addon/): this site's address and the sending key. Made for the owner in
 * Setup, so nobody has to edit code, and kept out of the repository because it holds the key.
 */
export function addonSettings(pushUrl: string, key: string): string {
  // Both end up inside TDL quotes. Neither can contain one, but a settings file that breaks out of its quotes would be code.
  if (/["\r\n]/.test(pushUrl + key)) throw new Error("That address or key can't be written into a settings file.");
  return [
    ";; DesGro add-on settings. SECRET: this file holds a key. Don't email it or put it in a repository.",
    ";; The key can only deliver figures to the site. It can't read anything.",
    "",
    "[System: Formula]",
    "",
    `    DG Push URL    : "${pushUrl}"`,
    `    DG Auth Header : "Authorization: Bearer ${key}"`,
    "",
  ].join("\r\n");
}
