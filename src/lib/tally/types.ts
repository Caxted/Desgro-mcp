import type { CategoryWords } from "./categories";

/** How this app reaches Tally. Saved from Setup (sealed), or read from the TALLY_* variables as a fallback. */
export type TallyConnection = {
  /** Where Tally answers: TallyPrime's own port (http://host:9000), or a tunnel/gateway address in front of it. */
  url: string;
  /** The key the gateway in front of Tally asks for. Tally itself has no keys, so this is optional. */
  key: string | null;
  /** The header the key is sent in. "Authorization" sends "Bearer <key>"; any other name sends the key as it is. */
  keyHeader: string;
  /**
   * Tally's XML doesn't say which sign means debit, so it is a setting. True (the default) means a debit balance
   * arrives as a negative number and a credit balance as a positive one. Setup shows a sample reading to check it.
   */
  debitIsNegative: boolean;
  /** The companies this app reads, by their exact names in Tally. */
  companies: string[];
  /** The words that sort stock, sales and purchases into vehicles, spare parts and service. Missing means the defaults. */
  categories?: CategoryWords;
};
