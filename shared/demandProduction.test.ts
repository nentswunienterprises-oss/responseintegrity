import assert from "node:assert/strict";
import test from "node:test";
import { resolveParentBillingEntryType } from "./demandProduction";

test("Demand review holds real new-flow parents while Sandbox retains its service route", () => {
  assert.equal(resolveParentBillingEntryType({ onboarding_type: "pending" }, {
    demand_flow_version: 1,
    is_sandbox_account: false,
  }), "pending");
  assert.equal(resolveParentBillingEntryType({ onboarding_type: "pending" }, {
    demand_flow_version: 1,
    is_sandbox_account: true,
  }), "commercial");
  assert.equal(resolveParentBillingEntryType({ onboarding_type: "commercial" }, {
    demand_flow_version: 1,
    is_sandbox_account: false,
  }), "commercial");
});

test("Sandbox keeps an explicit service type and legacy compatibility requires explicit version zero", () => {
  assert.equal(resolveParentBillingEntryType({ onboarding_type: "pilot" }, {
    demand_flow_version: 1,
    is_sandbox_account: true,
  }), "pilot");
  assert.equal(resolveParentBillingEntryType({ onboarding_type: "pending" }, {
    demand_flow_version: 0,
    is_sandbox_account: false,
  }), "commercial");
  assert.equal(resolveParentBillingEntryType({ onboarding_type: "pending" }, {
    demand_flow_version: null,
    is_sandbox_account: false,
  }), "pending");
});
