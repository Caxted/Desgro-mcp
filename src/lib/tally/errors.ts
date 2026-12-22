/**
 * Everything that can go wrong between this app and Tally, in plain English. The message is what the owner
 * (and the assistant) is told, so it says what to check, never a stack trace or a raw network error.
 */

export type TallyErrorCode =
  | "not_connected" // nobody has connected Tally yet
  | "bad_input" // a question the tools can't answer (unknown company, bad date)
  | "bad_address" // the address typed into Setup can't be used
  | "unreachable" // nothing answered at that address
  | "timeout" // something answered, too slowly
  | "refused" // the gateway in front of Tally said the key is wrong
  | "gateway" // the address answered with an error page instead of Tally
  | "not_tally" // it answered, but not in Tally's format
  | "tally_error" // Tally itself reported a problem
  | "company_missing" // the company isn't open in TallyPrime
  | "too_big"; // the answer was larger than this app will read

export class TallyError extends Error {
  code: TallyErrorCode;
  constructor(code: TallyErrorCode, message: string) {
    super(message);
    this.name = "TallyError";
    this.code = code;
  }
}
