import { afterAll, afterEach } from "vitest";
import { installUnitNetworkGuard } from "./unit-network-guard";

// Install before test modules (and therefore application imports) are evaluated.
const network = installUnitNetworkGuard();
afterEach(() => network.assertNoUnexpectedTransport());
afterAll(() => network.assertNoUnexpectedTransport());
