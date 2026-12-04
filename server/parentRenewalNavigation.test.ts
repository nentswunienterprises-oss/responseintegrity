import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const dashboard = readFileSync("client/src/pages/client/parent/dashboard.tsx", "utf8");
const gateway = readFileSync("client/src/pages/client/parent/gateway.tsx", "utf8");

test("Parent Dashboard renewal preserves explicit renewal intent through Gateway", () => {
  assert.match(
    dashboard,
    /sessionsRemaining <= 0 \? "\/client\/parent\/gateway\?renew=1" : "\/client\/parent\/progress\?tab=analytics"/,
  );
  assert.match(gateway, /const renewalFlowRequested = new URLSearchParams\(window\.location\.search\)\.get\("renew"\) === "1"/);
  assert.match(gateway, /if \(params\.get\("payfast"\) \|\| params\.get\("renew"\) === "1"\) return/);
  assert.match(gateway, /!renewalFlowRequested/);
});
