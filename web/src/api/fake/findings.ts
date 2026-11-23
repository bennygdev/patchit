import type { FindingView } from "@patchit/core/api/findings";
import { closedCheckoutFindings } from "./findings-closed.ts";
import { openCheckoutFindings } from "./findings-open.ts";

// The checkout repository's latest scan: every tab and tier has something in it
export const checkoutFindings: FindingView[] = [...openCheckoutFindings, ...closedCheckoutFindings];
